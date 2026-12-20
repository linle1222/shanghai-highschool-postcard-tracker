import {hash} from '../operations/plan.mjs';
import {POLICY_VERSION,RULE_VERSION} from '../operations/dependency-policy.mjs';
import {AuthError} from './errors.mjs';
import {randomUUID} from 'node:crypto';
import {initializeNumberLedger,appendNumberReservation,readNumberLedger} from './number-ledger.mjs';
import {createCompound} from './compound-storage.mjs';

export function migrateConcurrency(db){
  if(db.prepare('SELECT pending FROM operation_control WHERE id=1').get()?.pending)throw Error('Recover B3 operation before C1 migration');
  db.exec(`ALTER TABLE operation_schema_migrations RENAME TO operation_schema_migrations_old;
    CREATE TABLE operation_schema_migrations(version INTEGER PRIMARY KEY CHECK(version IN (1,2,3))) STRICT;
    INSERT INTO operation_schema_migrations SELECT version FROM operation_schema_migrations_old;
    INSERT INTO operation_schema_migrations VALUES(3);
    DROP TABLE operation_schema_migrations_old;
    CREATE TABLE operation_dependency_changes(operation_id TEXT PRIMARY KEY REFERENCES operation_audit(id), policy_version TEXT NOT NULL, rule_version TEXT NOT NULL, evidence_hash TEXT NOT NULL) STRICT;
    CREATE TABLE operation_preview_evidence(operation_id TEXT PRIMARY KEY REFERENCES operation_audit(id), document TEXT NOT NULL) STRICT;
    CREATE TABLE concurrency_shadow(id INTEGER PRIMARY KEY, occurred_at INTEGER NOT NULL, document TEXT NOT NULL) STRICT;
    CREATE TABLE route_number_control(id INTEGER PRIMARY KEY CHECK(id=1), high_water INTEGER NOT NULL CHECK(high_water>=0), realm TEXT NOT NULL) STRICT;
    CREATE TABLE route_number_reservations(account_id TEXT NOT NULL REFERENCES accounts(id), request_id TEXT NOT NULL, session_hash TEXT NOT NULL, plan_hash TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, document TEXT NOT NULL, PRIMARY KEY(account_id,request_id)) STRICT;
    CREATE TABLE reserved_route_numbers(number INTEGER PRIMARY KEY CHECK(number>0), route_id TEXT UNIQUE NOT NULL, code TEXT UNIQUE NOT NULL, account_id TEXT NOT NULL, request_id TEXT NOT NULL, position INTEGER NOT NULL, UNIQUE(account_id,request_id,position), FOREIGN KEY(account_id,request_id) REFERENCES route_number_reservations(account_id,request_id)) STRICT;`);
  for(const table of ['operation_dependency_changes','operation_preview_evidence','concurrency_shadow','route_number_reservations','reserved_route_numbers'])db.exec(`CREATE TRIGGER ${table}_immutable BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'Immutable C1 evidence'); END; CREATE TRIGGER ${table}_retained BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'C1 evidence retained'); END;`);
}
export function prepareDependencies(db,op,before,after){
  const evidence={before:hash(before),after:hash(after),policy:POLICY_VERSION,rule:RULE_VERSION};
  if(op.changed)db.prepare('INSERT INTO operation_dependency_changes VALUES(?,?,?,?)').run(op.id,POLICY_VERSION,RULE_VERSION,hash(evidence));
  db.prepare('INSERT INTO operation_preview_evidence VALUES(?,?)').run(op.id,JSON.stringify(op.previewEvidence||{strategy:'strict',commitBase:op.base_sequence}));
}
export function dependencyChain(db,base,current,readBytes){
  const rows=db.prepare("SELECT d.*,a.base_sequence,a.before_hash,a.after_hash FROM operation_dependency_changes d JOIN operation_audit a ON a.id=d.operation_id WHERE a.status='committed' AND a.changed=1 AND a.base_sequence>=? AND a.base_sequence<? ORDER BY a.base_sequence").all(base.sequence,current.sequence);
  if(rows.length!==current.sequence-base.sequence)throw Error('Dependency chain gap');
  // Invocation-local only: the next proof must read durable evidence again.
  // readBytes verifies decompression, raw size and digest before returning.
  const memo=new Map();
  const readState=digest=>{
    if(memo.has(digest))return memo.get(digest);
    const state=JSON.parse(readBytes(digest));
    const freeze=value=>{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}};
    freeze(state); // Publish only a fully parsed immutable result; failures never enter memo.
    memo.set(digest,state);return state;
  };
  let head=base.head,sequence=base.sequence;const states=[];
  for(const r of rows){
    if(r.base_sequence!==sequence++||r.before_hash!==head||r.policy_version!==POLICY_VERSION||r.rule_version!==RULE_VERSION||r.evidence_hash!==hash({before:r.before_hash,after:r.after_hash,policy:POLICY_VERSION,rule:RULE_VERSION}))throw Error('Dependency chain mismatch');
    readState(r.before_hash);states.push(readState(r.after_hash));head=r.after_hash;
  }
  if(head!==current.head)throw Error('Dependency head mismatch');return states;
}
export function initializeNumbers(db,state,file){
  let maximum=0;const ids=new Set(),codes=new Set();
  for(const r of state.routes){
    const match=/^R([1-9][0-9]*)$/.exec(r.id);if(!match||!Number.isSafeInteger(Number(match[1]))||ids.has(r.id)||codes.has(r.code))throw Error('Invalid existing Route numbering');
    ids.add(r.id);codes.add(r.code);maximum=Math.max(maximum,Number(match[1]));
  }
  const old=db.prepare('SELECT high_water FROM route_number_control WHERE id=1').get();
  if(!old)db.prepare('INSERT INTO route_number_control VALUES(1,?,?)').run(maximum,randomUUID());
  else if(old.high_water<maximum)throw Error('Route allocator pairing mismatch');
  initializeNumberLedger(file,db.prepare('SELECT * FROM route_number_control WHERE id=1').get(),!old);
}
export function reserveNumbers(db,state,plan,account,session,requestId,now,validate,file,compound=null){
  const requestHash=hash(plan),sessionHash=hash(session),existing=db.prepare('SELECT * FROM route_number_reservations WHERE account_id=? AND request_id=?').get(account.id,requestId);
  if(existing){if(existing.plan_hash!==requestHash||existing.session_hash!==sessionHash)throw new AuthError(409,'REQUEST_REUSED','预览编号已绑定其他计划或会话');if(existing.expires_at<=now)throw new AuthError(409,'PREVIEW_EXPIRED','原预览已过期，号码保留但不能刷新原请求');const reserved=JSON.parse(existing.document);validate(reserved);return reserved;}
  const items=compound?Array.from({length:compound.reservedCount},(_,index)=>({index})):plan.items.map((item,index)=>({item,index})).filter(({item})=>item.type==='first_fact'||item.type==='route'&&item.command.action==='create');
  if(!items.length){if(compound){validate({});createCompound(db,{...compound,document:{...compound.document,reservationBinding:hash({})}});}return {};}
  const isolated=db.prepare("SELECT 1 FROM sqlite_master WHERE name='compound_previews'").get()?" AND NOT EXISTS(SELECT 1 FROM compound_previews p WHERE p.account_id=r.account_id AND p.request_id=r.request_id)":"";
  if(!compound){
    const active=db.prepare("SELECT r.document FROM route_number_reservations r WHERE r.account_id=? AND r.expires_at>? AND NOT EXISTS(SELECT 1 FROM operation_audit a WHERE a.account_id=r.account_id AND a.request_id=r.request_id AND a.status IN ('committed','cancelled'))"+isolated).all(account.id,now).reduce((sum,r)=>sum+Object.keys(JSON.parse(r.document)).length,0);
    const recent=db.prepare('SELECT COUNT(*) AS n FROM route_number_reservations r WHERE account_id=? AND created_at>?'+isolated).get(account.id,now-60000).n;
    if(active+items.length>200||recent>=20)throw new AuthError(429,'RESERVATION_LIMIT','未完成预留最多 200 个号码，每分钟最多 20 次分配计划');
  }
  const row=db.prepare('SELECT high_water FROM route_number_control WHERE id=1').get();if(!row)throw Error('Allocator uninitialized');
  if(!/^\d{4}$/.test(state.cycle)||row.high_water+items.length>999999999)throw new AuthError(409,'NUMBER_EXHAUSTED','编号或届次格式已达边界，请由运维核查');
  const allocations={};let number=row.high_water;
  for(const {index} of items){number++;const id=`R${number}`,code=`SH${state.cycle.slice(-2)}-${String(number).padStart(3,'0')}`;if(state.routes.some(r=>r.id===id||r.code===code))throw Error('Reserved Route number collision');allocations[index]={id,code};}
  validate(allocations);
  const record={account:account.id,requestId,sessionHash,requestHash,createdAt:now,expiresAt:now+600000,allocations};
  if(compound)record.compound={...compound,document:{...compound.document,reservationBinding:hash(allocations)}};
  db.prepare('INSERT INTO route_number_reservations VALUES(?,?,?,?,?,?,?)').run(account.id,requestId,sessionHash,requestHash,now,record.expiresAt,JSON.stringify(allocations));
  for(const [position,a] of Object.entries(allocations))db.prepare('INSERT INTO reserved_route_numbers VALUES(?,?,?,?,?,?)').run(Number(a.id.slice(1)),a.id,a.code,account.id,requestId,Number(position));
  db.prepare('UPDATE route_number_control SET high_water=? WHERE id=1').run(number);
  if(compound)createCompound(db,record.compound);
  appendNumberReservation(file,db.prepare('SELECT * FROM route_number_control WHERE id=1').get(),record,row.high_water);return allocations;
}

export function assertNumbers(db,file){
  const control=db.prepare('SELECT * FROM route_number_control WHERE id=1').get();if(!control)throw Error('Allocator uninitialized');
  const witness=readNumberLedger(file);if(witness.realm!==control.realm||witness.high!==control.high_water)throw Error('Number evidence requires offline verification');
}
export function recoverNumbers(db,file){
  const control=db.prepare('SELECT * FROM route_number_control WHERE id=1').get();if(!control)return;
  const witness=readNumberLedger(file);if(witness.realm!==control.realm||witness.high<control.high_water)throw Error('Number ledger rollback or pairing mismatch');
  let previous=witness.entries[0].high;
  for(const row of witness.entries.slice(1)){
    if(row.kind==='compound-lifecycle')continue;
    const r=row.record,allocations=Object.entries(r.allocations),numbers=allocations.map(([,a])=>Number(a.id.slice(1)));
    if(numbers.length!==row.high-previous||numbers.some((n,i)=>n!==previous+i+1))throw Error('Invalid reserved number range');
    const existing=db.prepare('SELECT * FROM route_number_reservations WHERE account_id=? AND request_id=?').get(r.account,r.requestId);
    if(existing){if(existing.document!==JSON.stringify(r.allocations)||existing.plan_hash!==r.requestHash||existing.session_hash!==r.sessionHash)throw Error('Reservation evidence mismatch');}
    else{
      if(row.high<=control.high_water)throw Error('Reservation history missing below committed high water');
      db.prepare('INSERT INTO route_number_reservations VALUES(?,?,?,?,?,?,?)').run(r.account,r.requestId,r.sessionHash,r.requestHash,r.createdAt,r.expiresAt,JSON.stringify(r.allocations));
      for(const [position,a] of allocations)db.prepare('INSERT INTO reserved_route_numbers VALUES(?,?,?,?,?,?)').run(Number(a.id.slice(1)),a.id,a.code,r.account,r.requestId,Number(position));
    }
    if(r.compound){
      const p=db.prepare('SELECT id,document FROM compound_previews WHERE account_id=? AND request_id=?').get(r.account,r.requestId);
      if(p){if(p.id!==r.compound.id||hash(JSON.parse(p.document))!==hash(r.compound.document))throw Error('Compound reservation recovery mismatch');}
      else createCompound(db,r.compound);
    }
    previous=row.high;
  }
  db.prepare('UPDATE route_number_control SET high_water=? WHERE id=1').run(witness.high);
}
export function verifyPreparedDependencies(db,op){
  if(!db.prepare('SELECT 1 FROM operation_preview_evidence WHERE operation_id=?').get(op.id))throw Error('Preview evidence missing');
  if(!op.changed)return;
  const row=db.prepare('SELECT * FROM operation_dependency_changes WHERE operation_id=?').get(op.id);
  if(!row||row.policy_version!==POLICY_VERSION||row.rule_version!==RULE_VERSION||row.evidence_hash!==hash({before:op.before_hash,after:op.after_hash,policy:POLICY_VERSION,rule:RULE_VERSION}))throw Error('Prepared dependency evidence missing/corrupt');
}
