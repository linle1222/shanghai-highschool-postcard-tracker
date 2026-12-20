import {randomUUID} from 'node:crypto';
import {hash} from '../operations/plan.mjs';
import {COMPOUND_2026,COMPOUND_OCCUPIED,compoundTransitionAllowed} from '../operations/compound-policy.mjs';
import {AuthError} from './errors.mjs';

// All callers use the owning OperationStorage transaction and writer boundary.
export function migrateCompound(db){
  if(db.prepare('SELECT pending FROM operation_control WHERE id=1').get()?.pending||db.prepare("SELECT 1 FROM operation_audit WHERE status='prepared'").get())throw Error('Resolve pending operations before compound migration');
  const versions=db.prepare('SELECT version FROM operation_schema_migrations ORDER BY version').all().map(r=>r.version);
  if(JSON.stringify(versions)==='[1,2,3,4]'){verifyCompound(db);return;}
  if(JSON.stringify(versions)!=='[1,2,3]')throw Error('Compound migration requires schema 3');
  db.exec(`ALTER TABLE operation_schema_migrations RENAME TO operation_schema_migrations_v3;
    CREATE TABLE operation_schema_migrations(version INTEGER PRIMARY KEY CHECK(version IN (1,2,3,4))) STRICT;
    INSERT INTO operation_schema_migrations SELECT version FROM operation_schema_migrations_v3;
    INSERT INTO operation_schema_migrations VALUES(4);
    DROP TABLE operation_schema_migrations_v3;
    CREATE TABLE compound_previews(
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), request_id TEXT NOT NULL,
      session_hash TEXT NOT NULL, plan_hash TEXT NOT NULL, token_hash TEXT NOT NULL,
      document TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      reserved_count INTEGER NOT NULL CHECK(reserved_count>=0 AND reserved_count<=${COMPOUND_2026.maxNewRoutes}),
      budget_key TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('ACTIVE','PREPARED','PENDING','UNCERTAIN','COMMITTED','RETIRED','EXPIRED','ABORTED')),
      operation_id TEXT REFERENCES operation_audit(id), transition_sequence INTEGER NOT NULL,
      lifecycle_head TEXT NOT NULL, UNIQUE(account_id,request_id)) STRICT;
    CREATE UNIQUE INDEX compound_one_occupied ON compound_previews(account_id) WHERE state IN ('ACTIVE','PREPARED','PENDING','UNCERTAIN');
    CREATE TABLE compound_transitions(
      preview_id TEXT NOT NULL REFERENCES compound_previews(id), sequence INTEGER NOT NULL,
      document TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, PRIMARY KEY(preview_id,sequence)) STRICT;
    CREATE TRIGGER compound_request_immutable BEFORE UPDATE OF id,account_id,request_id,session_hash,plan_hash,token_hash,document,created_at,expires_at,reserved_count,budget_key ON compound_previews BEGIN SELECT RAISE(ABORT,'Immutable compound preview'); END;
    CREATE TRIGGER compound_preview_retained BEFORE DELETE ON compound_previews BEGIN SELECT RAISE(ABORT,'Compound evidence retained'); END;
    CREATE TRIGGER compound_transition_immutable BEFORE UPDATE ON compound_transitions BEGIN SELECT RAISE(ABORT,'Immutable compound transition'); END;
    CREATE TRIGGER compound_transition_retained BEFORE DELETE ON compound_transitions BEGIN SELECT RAISE(ABORT,'Compound evidence retained'); END;`);
}

export function compoundByRequest(db,account,request){return db.prepare('SELECT * FROM compound_previews WHERE account_id=? AND request_id=?').get(account,request)||null;}
export function compoundByOperation(db,id){return db.prepare('SELECT * FROM compound_previews WHERE operation_id=?').get(id)||null;}

export function checkCompoundQuota(db,account,budgetKey,newCount,union,now){
  if(!Number.isSafeInteger(newCount)||newCount<0||newCount>COMPOUND_2026.maxNewRoutes||!Number.isSafeInteger(union)||union<1)throw Error('Invalid compound budget');
  if(db.prepare("SELECT 1 FROM compound_previews WHERE account_id=? AND state IN ('ACTIVE','PREPARED','PENDING','UNCERTAIN')").get(account))throw new AuthError(409,'COMPOUND_ACTIVE','当前已有待确认的大型交接预览');
  const burn=db.prepare('SELECT COALESCE(SUM(reserved_count),0) AS n FROM compound_previews WHERE account_id=? AND budget_key=? AND created_at>?').get(account,budgetKey,now-COMPOUND_2026.previewMs).n;
  if(burn+newCount>COMPOUND_2026.burnMultiplier*union)throw new AuthError(429,'COMPOUND_BURN_LIMIT','当前十分钟内预留号码已达业务范围预算，请稍后重新预览');
  return burn;
}

export function createCompound(db,input){
  const {id=randomUUID(),accountId,requestId,sessionHash,planHash,tokenHash,document,now,budgetKey,reservedCount}=input;
  const entry={previewId:id,sequence:0,from:null,to:'ACTIVE',actor:accountId,reason:'preview-created',timestamp:now,observed:document.baseVersion,operationId:null,previous:null};
  const digest=hash(entry);
  db.prepare('INSERT INTO compound_previews VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,accountId,requestId,sessionHash,planHash,tokenHash,JSON.stringify(document),now,now+COMPOUND_2026.previewMs,reservedCount,budgetKey,'ACTIVE',null,0,digest);
  db.prepare('INSERT INTO compound_transitions VALUES(?,?,?,?)').run(id,0,JSON.stringify(entry),digest);
  return compoundByRequest(db,accountId,requestId);
}

function appendTransition(db,row,to,{actor,reason,now,observed,operationId=row.operation_id,evidence=null,recovery=false}){
  if(!compoundTransitionAllowed(row.state,to,{recovery}))throw new AuthError(409,'COMPOUND_TERMINAL',`交接预览状态 ${row.state} 不允许 ${to}`);
  const sequence=row.transition_sequence+1,entry={previewId:row.id,sequence,from:row.state,to,actor,reason,timestamp:now,observed,operationId,previous:row.lifecycle_head,...(evidence?{evidence}:{})},digest=hash(entry);
  db.prepare('INSERT INTO compound_transitions VALUES(?,?,?,?)').run(row.id,sequence,JSON.stringify(entry),digest);
  const changed=db.prepare('UPDATE compound_previews SET state=?,operation_id=?,transition_sequence=?,lifecycle_head=? WHERE id=? AND state=? AND lifecycle_head=?').run(to,operationId,sequence,digest,row.id,row.state,row.lifecycle_head);
  if(changed.changes!==1)throw Error('Compound lifecycle race');
  return compoundByRequest(db,row.account_id,row.request_id);
}

// Public storage transition entrypoint cannot set ABORTED or resolve UNCERTAIN.
export function transitionCompound(db,row,to,details){
  if(to==='ABORTED'||row.state==='UNCERTAIN')throw Error('Offline recovery verdict required');
  if(['PREPARED','PENDING'].includes(to)){
    const op=db.prepare('SELECT * FROM operation_audit WHERE id=?').get(details.operationId||row.operation_id),control=db.prepare('SELECT * FROM operation_control WHERE id=1').get();
    if(!op||op.status!=='prepared'||control.pending!==op.id||op.account_id!==row.account_id||op.request_id!==row.request_id||op.request_hash!==row.plan_hash)throw Error('Prepared audit evidence missing');
  }
  if(to==='COMMITTED'){
    const op=db.prepare('SELECT * FROM operation_audit WHERE id=?').get(row.operation_id);
    if(!op||op.status!=='committed'||op.account_id!==row.account_id||op.request_id!==row.request_id)throw Error('Committed audit evidence missing');
  }
  return appendTransition(db,row,to,{...details,recovery:false});
}

export function expireCompounds(db,now,observed){
  for(const row of db.prepare("SELECT * FROM compound_previews WHERE state='ACTIVE' AND expires_at<=?").all(now))transitionCompound(db,row,'EXPIRED',{actor:'server',reason:'preview-expired',now,observed});
}

// Called only AFTER original recovery has adjudicated JSON and allocator evidence.
// currentDigest is the actual on-disk JSON hash, not a caller's desired outcome.
export function recoverCompoundVerdicts(db,currentDigest,{operator,reason,now}){
  const control=db.prepare('SELECT * FROM operation_control WHERE id=1').get();
  if(control.pending||control.head!==currentDigest)throw Error('Unresolved logistics publication');
  for(const row of db.prepare("SELECT * FROM compound_previews WHERE state IN ('PREPARED','PENDING','UNCERTAIN')").all()){
    const op=db.prepare('SELECT * FROM operation_audit WHERE id=?').get(row.operation_id);
    if(!op||op.account_id!==row.account_id||op.request_id!==row.request_id||op.request_hash!==row.plan_hash)throw Error('Compound recovery audit binding mismatch');
    const committed=op.status==='committed'&&currentDigest===op.after_hash&&control.sequence===op.base_sequence+Number(op.changed);
    const aborted=op.status==='cancelled'&&currentDigest===op.before_hash&&control.sequence===op.base_sequence;
    if(!committed&&!aborted)throw Error('Compound outcome not proven; retain occupied slot');
    const auditTransitions=db.prepare('SELECT * FROM operation_transitions WHERE operation_id=? ORDER BY id').all(op.id);
    if(auditTransitions.at(-1)?.status!==(committed?'committed':'cancelled'))throw Error('Recovery audit cancellation/finalize evidence missing');
    appendTransition(db,row,committed?'COMMITTED':'ABORTED',{actor:operator,reason,now,recovery:true,observed:{head:control.head,sequence:control.sequence},evidence:{operationId:op.id,auditDigest:hash(op),transitionDigest:hash(auditTransitions),observedHash:currentDigest,beforeHash:op.before_hash,afterHash:op.after_hash}});
  }
}

export function verifyCompound(db){
  const summary={states:{},reservedCount:0,heads:[]};
  for(const row of db.prepare('SELECT * FROM compound_previews ORDER BY id').all()){
    let previous=null,state=null,index=0;
    for(const item of db.prepare('SELECT * FROM compound_transitions WHERE preview_id=? ORDER BY sequence').all(row.id)){
      const entry=JSON.parse(item.document);
      if(item.sequence!==index||entry.sequence!==index||entry.previewId!==row.id||entry.previous!==previous||entry.from!==state||hash(entry)!==item.digest)throw Error('Compound lifecycle evidence gap');
      if(index===0?entry.to!=='ACTIVE':!compoundTransitionAllowed(state,entry.to,{recovery:!!entry.evidence}))throw Error('Invalid persisted compound transition');
      previous=item.digest;state=entry.to;index++;
    }
    if(row.lifecycle_head!==previous||row.state!==state||row.transition_sequence!==index-1)throw Error('Compound lifecycle head mismatch');
    const document=JSON.parse(row.document);
    if(hash(document.plan)!==row.plan_hash||document.newCount!==row.reserved_count)throw Error('Compound request evidence mismatch');
    if(row.reserved_count){
      const reservation=db.prepare('SELECT * FROM route_number_reservations WHERE account_id=? AND request_id=?').get(row.account_id,row.request_id);
      if(!reservation||reservation.plan_hash!==row.plan_hash||reservation.session_hash!==row.session_hash||hash(JSON.parse(reservation.document))!==document.reservationBinding||Object.keys(JSON.parse(reservation.document)).length!==row.reserved_count)throw Error('Compound reservation evidence mismatch');
    }
    summary.states[state]=(summary.states[state]||0)+1;summary.reservedCount+=row.reserved_count;summary.heads.push([row.id,previous]);
  }
  return {...summary,head:hash(summary.heads),occupied:Object.entries(summary.states).filter(([s])=>COMPOUND_OCCUPIED.includes(s)).reduce((sum,[,n])=>sum+n,0)};
}
