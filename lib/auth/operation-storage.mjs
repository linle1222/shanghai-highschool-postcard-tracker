// SQLite access remains inside the independent auth/storage layer.
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {hash} from '../operations/plan.mjs';
import {migrateOverrides,readOverrides,saveDisplayPlan,finishDisplay} from './override-storage.mjs';
import {migrateConcurrency,prepareDependencies,dependencyChain,initializeNumbers,reserveNumbers,assertNumbers,recoverNumbers,verifyPreparedDependencies} from './concurrency-storage.mjs';
import {migrateCompound,compoundByRequest,compoundByOperation,checkCompoundQuota,transitionCompound,expireCompounds,recoverCompoundVerdicts,verifyCompound} from './compound-storage.mjs';
import {readNumberLedger,verifyCompoundWitness,appendCompoundLifecycle} from './number-ledger.mjs';
import {AuthError} from './errors.mjs';

const schema=`
CREATE TABLE operation_schema_migrations(version INTEGER PRIMARY KEY CHECK(version=1)) STRICT;
INSERT INTO operation_schema_migrations VALUES(1);
CREATE TABLE operation_artifacts(digest TEXT PRIMARY KEY, raw_size INTEGER NOT NULL, compressed BLOB NOT NULL) STRICT;
CREATE TABLE operation_control(id INTEGER PRIMARY KEY CHECK(id=1), state_path TEXT NOT NULL, sequence INTEGER NOT NULL, head TEXT NOT NULL REFERENCES operation_artifacts(digest), pending TEXT) STRICT;
CREATE TABLE operation_audit(id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), request_id TEXT NOT NULL, request_hash TEXT NOT NULL, role TEXT NOT NULL, cycle TEXT NOT NULL, reason TEXT NOT NULL, plan TEXT NOT NULL, created_at TEXT NOT NULL, finalized_at TEXT, status TEXT NOT NULL CHECK(status IN ('prepared','committed','cancelled')), base_sequence INTEGER NOT NULL, before_hash TEXT NOT NULL REFERENCES operation_artifacts(digest), after_hash TEXT NOT NULL REFERENCES operation_artifacts(digest), changed INTEGER NOT NULL CHECK(changed IN (0,1)), result TEXT NOT NULL, UNIQUE(account_id,request_id)) STRICT;
CREATE TABLE operation_items(operation_id TEXT NOT NULL REFERENCES operation_audit(id), position INTEGER NOT NULL, details TEXT NOT NULL, PRIMARY KEY(operation_id,position)) STRICT;
CREATE TABLE operation_transitions(id INTEGER PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES operation_audit(id), status TEXT NOT NULL, occurred_at TEXT NOT NULL, operator TEXT NOT NULL, observed_hash TEXT, reason TEXT NOT NULL) STRICT;
CREATE TABLE operation_recovery_log(id INTEGER PRIMARY KEY, occurred_at TEXT NOT NULL, operator TEXT NOT NULL, outcome TEXT NOT NULL, reason TEXT NOT NULL, observed_hash TEXT NOT NULL) STRICT;
CREATE TRIGGER operation_request_immutable BEFORE UPDATE OF account_id,request_id,request_hash,role,cycle,reason,plan,created_at,base_sequence,before_hash,after_hash,changed,result ON operation_audit BEGIN SELECT RAISE(ABORT,'Immutable operation request'); END;
CREATE TRIGGER operation_no_delete BEFORE DELETE ON operation_audit BEGIN SELECT RAISE(ABORT,'Audit history cannot be deleted'); END;
CREATE TRIGGER operation_items_no_update BEFORE UPDATE ON operation_items BEGIN SELECT RAISE(ABORT,'Immutable operation items'); END;
CREATE TRIGGER operation_items_no_delete BEFORE DELETE ON operation_items BEGIN SELECT RAISE(ABORT,'Immutable operation items'); END;
CREATE TRIGGER operation_transitions_no_update BEFORE UPDATE ON operation_transitions BEGIN SELECT RAISE(ABORT,'Immutable transitions'); END;
CREATE TRIGGER operation_transitions_no_delete BEFORE DELETE ON operation_transitions BEGIN SELECT RAISE(ABORT,'Immutable transitions'); END;
CREATE TRIGGER operation_recovery_no_update BEFORE UPDATE ON operation_recovery_log BEGIN SELECT RAISE(ABORT,'Immutable recovery history'); END;
CREATE TRIGGER operation_recovery_no_delete BEFORE DELETE ON operation_recovery_log BEGIN SELECT RAISE(ABORT,'Immutable recovery history'); END;
`;
export class OperationStorage {
  #db;
  #depth=0;
  #c1=false;
  #compound=false;
  #writeFailure=null;
  constructor(file,{readOnly=false,migrationFault=()=>{},c1=false,compound=false}={}){
    if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink())throw Error('Existing auth DB required');
    this.#db=new DatabaseSync(file,{readOnly,allowExtension:false,enableForeignKeyConstraints:true});
    try{
      // Verify existing schema-4 evidence BEFORE any initialization, migration,
      // WAL setup or transaction. A crash gap is not permission to reconstruct it.
      if(this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name='operation_schema_migrations'").get()){
        this.#compound=this.#db.prepare('SELECT 1 FROM operation_schema_migrations WHERE version=4').get()!==undefined;
        if(this.#compound)this.#verifiedCompound();
        else{const control=this.control();if(control&&fs.existsSync(control.state_path+'.number-ledger'))verifyCompoundWitness(readNumberLedger(control.state_path),{heads:[],head:hash([])},()=>false);}
      }
      if(readOnly){const versions=JSON.stringify(this.#db.prepare('SELECT version FROM operation_schema_migrations ORDER BY version').all().map(v=>v.version));this.#compound=versions==='[1,2,3,4]';this.#c1=['[1,2,3]','[1,2,3,4]'].includes(versions)&&!!c1;if(versions!=='[1,2]'&&!this.#c1)throw Error('Unknown operation schema');return;}
      this.#db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;');
      this.#db.prepare('SELECT id FROM accounts LIMIT 1').get();
      this.transaction(()=>{
        if(!this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name='operation_schema_migrations'").get())this.#db.exec(schema);
        let versions=this.#db.prepare('SELECT version FROM operation_schema_migrations ORDER BY version').all().map(v=>v.version);
        if(JSON.stringify(versions)==='[1]'){migrateOverrides(this.#db);migrationFault('before_migration_commit');}
        else if(JSON.stringify(versions)!=='[1,2]'&&!(c1&&['[1,2,3]','[1,2,3,4]'].includes(JSON.stringify(versions))))throw Error('Unknown operation schema');
        if((c1===true||compound)&&versions.length<3){migrateConcurrency(this.#db);migrationFault('before_c1_migration_commit');versions=[1,2,3];}
        if(compound&&versions.length===3){migrateCompound(this.#db);migrationFault('before_compound_migration_commit');versions=[1,2,3,4];}
        this.#compound=JSON.stringify(versions)==='[1,2,3,4]';
        this.#c1=c1===true||!!c1&&versions.length>=3||this.#compound;
        if(this.#compound)verifyCompound(this.#db);
      });
    }catch(e){this.#db.close();throw e;}
  }
  #containsTransition=(id,digest)=>!!this.#db.prepare('SELECT 1 FROM compound_transitions WHERE preview_id=? AND digest=?').get(id,digest);
  #verifiedCompound(){
    if(!this.#compound)return null;
    const summary=verifyCompound(this.#db),control=this.control();
    if(control&&fs.existsSync(control.state_path+'.number-ledger')){
      const witness=readNumberLedger(control.state_path),numbers=this.#db.prepare('SELECT * FROM route_number_control WHERE id=1').get();
      if(!numbers||witness.realm!==numbers.realm||witness.high<numbers.high_water)throw Error('Compound lifecycle number ledger/database mismatch; preserve evidence');
      verifyCompoundWitness(witness,summary,this.#containsTransition);
    }
    else if(summary.heads.length||this.#db.prepare('SELECT 1 FROM route_number_control WHERE id=1').get())throw Error('Compound lifecycle number ledger missing; preserve evidence');
    return summary;
  }
  writesBlocked(){return this.#writeFailure!==null;}
  #assertHealthy(){if(this.#writeFailure)throw new AuthError(503,'WRITES_PAUSED','生命周期持久化证据须离线核验，已暂停写入');}
  transaction(fn){
    this.#assertHealthy();if(this.#depth)return fn();
    let before;try{before=this.#verifiedCompound();}catch(e){this.#writeFailure=e;throw e;}
    this.#db.exec('BEGIN IMMEDIATE');this.#depth++;let committed=false;
    try{const r=fn(),after=this.#compound?verifyCompound(this.#db):null;
      // A schema migration is allowed to establish empty tables, never history.
      if(!before&&after?.heads.length)throw Error('Compound lifecycle baseline missing');
      this.#db.exec('COMMIT');committed=true;
      if(before&&after&&after.head!==before.head)appendCompoundLifecycle(this.control().state_path,before,after,this.#containsTransition);
      return r;
    }catch(e){if(!committed)this.#db.exec('ROLLBACK');else{this.#writeFailure=e;const failure=new AuthError(503,'WRITES_PAUSED','SQLite 已提交但生命周期见证未确认，已暂停写入并保留现场');failure.cause=e;throw failure;}throw e;}finally{this.#depth--;}
  }
  close(){this.#db.close();}
  concurrencyEnabled(){return this.#c1;}
  compoundEnabled(){return this.#compound;}
  compoundPreview(account,request){return this.#compound?compoundByRequest(this.#db,account,request):null;}
  compoundSummary(){return this.#compound?verifyCompound(this.#db):null;}
  compoundExpire(now){if(this.#compound)this.transaction(()=>expireCompounds(this.#db,now,this.control()));}
  compoundTransition(row,to,details){return this.transaction(()=>transitionCompound(this.#db,row,to,details));}
  compoundRecover(digest,details){if(this.#compound)this.transaction(()=>{assertNumbers(this.#db,this.control().state_path);recoverCompoundVerdicts(this.#db,digest,details);verifyCompound(this.#db);});}
  compoundUncertain(reason){if(this.#compound)this.transaction(()=>{
    for(const row of this.#db.prepare("SELECT * FROM compound_previews WHERE state IN ('PREPARED','PENDING')").all())transitionCompound(this.#db,row,'UNCERTAIN',{actor:'recovery',reason,now:Date.now(),observed:this.control()});
  });}
  compoundAllocations(account,request){const row=this.#db.prepare('SELECT document FROM route_number_reservations WHERE account_id=? AND request_id=?').get(account,request);return row?JSON.parse(row.document):{};}
  reserveCompound(state,plan,account,session,requestId,now,validate,input,fault=()=>{}){
    if(!this.#compound)throw Error('Compound schema migration required');
    const result=this.transaction(()=>{
      expireCompounds(this.#db,now,this.control());
      checkCompoundQuota(this.#db,account.id,input.budgetKey,input.reservedCount,input.union,now);
      const value=reserveNumbers(this.#db,state,plan,account,session,requestId,now,validate,this.control().state_path,input);fault('allocator_before_commit');return value;
    });fault('allocator_after_commit');return result;
  }
  reservationExpiry(account,requestId){return this.#c1?this.#db.prepare('SELECT expires_at FROM route_number_reservations WHERE account_id=? AND request_id=?').get(account,requestId)?.expires_at:null;}
  artifact(bytes){
    this.#assertHealthy();
    const digest=hash(bytes);this.#db.prepare('INSERT OR IGNORE INTO operation_artifacts VALUES(?,?,?)').run(digest,bytes.length,gzipSync(bytes));return digest;
  }
  bytes(digest){const row=this.#db.prepare('SELECT * FROM operation_artifacts WHERE digest=?').get(digest);if(!row)throw Error('Missing recovery evidence');const bytes=gunzipSync(row.compressed);if(bytes.length!==row.raw_size||hash(bytes)!==digest)throw Error('Corrupt recovery evidence');return bytes;}
  initialize(statePath,bytes){this.transaction(()=>{const c=this.control();if(c){if(c.state_path!==statePath)throw Error('Journal belongs to another logistics path');return;}const head=this.artifact(bytes);this.#db.prepare('INSERT INTO operation_control VALUES(1,?,0,?,NULL)').run(statePath,head);this.#db.prepare('UPDATE display_control SET checked_head=? WHERE id=1').run(head);});}
  control(){return this.#db.prepare('SELECT * FROM operation_control WHERE id=1').get()||null;}
  find(account,request){return this.#db.prepare('SELECT * FROM operation_audit WHERE account_id=? AND request_id=?').get(account,request)||null;}
  get(id){return this.#db.prepare('SELECT * FROM operation_audit WHERE id=?').get(id)||null;}
  transition(id,status,operator,observed,reason){this.#assertHealthy();this.#db.prepare('INSERT INTO operation_transitions(operation_id,status,occurred_at,operator,observed_hash,reason) VALUES(?,?,?,?,?,?)').run(id,status,new Date().toISOString(),operator,observed,reason);}
  prepare(op,before,after,results,display={rows:this.overrides(),records:[],history:[]}){this.transaction(()=>{
    const c=this.control();if(c.pending||c.sequence!==op.base_sequence||c.head!==hash(before))throw Error('Commit head changed');
    const bh=this.artifact(before),ah=this.artifact(after);
    this.#db.prepare('INSERT INTO operation_audit VALUES(?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,?)').run(op.id,op.account.id,op.requestId,op.requestHash,op.account.role,op.cycle,op.plan.reason,JSON.stringify(op.plan),new Date().toISOString(),'prepared',c.sequence,bh,ah,Number(op.changed),JSON.stringify(op.result));
    for(const [i,item] of results.entries())this.#db.prepare('INSERT INTO operation_items VALUES(?,?,?)').run(op.id,i,JSON.stringify(item));
    saveDisplayPlan(this.#db,op.id,display);
    if(this.#c1)prepareDependencies(this.#db,op,before,after);
    this.#db.prepare('UPDATE operation_control SET pending=? WHERE id=1').run(op.id);this.transition(op.id,'prepared',op.account.id,bh,'Full plan validated');
    const compound=this.compoundPreview(op.account.id,op.requestId);
    if(compound)transitionCompound(this.#db,compound,'PREPARED',{actor:op.account.id,reason:'coordinator-prepared',now:Date.now(),observed:c,operationId:op.id});
  });}
  finish(id,{cancel=false,operator='coordinator',reason='Verified exact commit bytes'}={}){this.transaction(()=>{
    const op=this.get(id),c=this.control();if(!op||op.status!=='prepared'||c.pending!==id||c.sequence!==op.base_sequence||c.head!==op.before_hash)throw Error('Invalid finalize chain');
    this.bytes(op.before_hash);this.bytes(op.after_hash);
    if(this.#c1)verifyPreparedDependencies(this.#db,op);
    finishDisplay(this.#db,op,cancel);
    this.#db.prepare('UPDATE operation_audit SET status=?,finalized_at=? WHERE id=?').run(cancel?'cancelled':'committed',new Date().toISOString(),id);
    this.#db.prepare('UPDATE operation_control SET sequence=?,head=?,pending=NULL WHERE id=1').run(c.sequence+(!cancel&&op.changed?1:0),cancel?op.before_hash:op.after_hash);
    this.transition(id,cancel?'cancelled':'committed',operator,cancel?op.before_hash:op.after_hash,reason);
    const compound=this.#compound?compoundByOperation(this.#db,id):null;
    // Recovery verdicts (including ABORTED) are deferred until ledger verification.
    if(compound&&!cancel&&compound.state==='PENDING')transitionCompound(this.#db,compound,'COMMITTED',{actor:operator,reason,now:Date.now(),observed:this.control()});
  });}
  list(limit=50,offset=0){return this.#db.prepare("SELECT o.id,o.account_id,a.username AS account_username,o.role,o.cycle,o.reason,o.created_at,o.finalized_at,o.status,o.changed,CASE WHEN json_extract(o.plan,'$.items[0].type')='override' THEN 'display' ELSE 'logistics' END AS category FROM operation_audit o LEFT JOIN accounts a ON a.id=o.account_id ORDER BY o.rowid DESC LIMIT ? OFFSET ?").all(limit,offset);}
  count(){return this.#db.prepare('SELECT COUNT(*) AS n FROM operation_audit').get().n;}
  recoveryRecord(operator,outcome,reason,digest){this.#assertHealthy();this.#db.prepare('INSERT INTO operation_recovery_log(occurred_at,operator,outcome,reason,observed_hash) VALUES(?,?,?,?,?)').run(new Date().toISOString(),operator,outcome,reason,digest);}
  detail(id){const op=this.get(id);if(!op)return null;return {id:op.id,account_id:op.account_id,role:op.role,cycle:op.cycle,reason:op.reason,evidence:JSON.parse(op.plan).evidence||null,created_at:op.created_at,finalized_at:op.finalized_at,status:op.status,items:this.#db.prepare('SELECT details FROM operation_items WHERE operation_id=? ORDER BY position').all(id).map(r=>JSON.parse(r.details)),transitions:this.#db.prepare('SELECT status,occurred_at,operator,reason FROM operation_transitions WHERE operation_id=? ORDER BY id').all(id)};}
  stats(){return this.#db.prepare('SELECT COUNT(*) AS artifacts,COALESCE(SUM(raw_size),0) AS rawBytes,COALESCE(SUM(length(compressed)),0) AS compressedBytes FROM operation_artifacts').get();}
  overrides(){return readOverrides(this.#db);}
  displayControl(){return this.#db.prepare('SELECT * FROM display_control WHERE id=1').get();}
  overrideRecords(){return this.#db.prepare('SELECT document FROM override_records ORDER BY rowid DESC').all().map(r=>JSON.parse(r.document));}
  overrideHistory(){return this.#db.prepare('SELECT document FROM override_history ORDER BY rowid').all().map(r=>JSON.parse(r.document));}
  initializeAllocator(state){if(this.#c1)this.transaction(()=>initializeNumbers(this.#db,state,this.control().state_path));}
  assertAllocator(){this.#assertHealthy();try{this.#verifiedCompound();if(this.#c1)assertNumbers(this.#db,this.control().state_path);}catch(e){this.#writeFailure=e;throw e;}}
  recoverAllocator(){if(this.#c1)this.transaction(()=>recoverNumbers(this.#db,this.control().state_path));}
  reserve(state,plan,account,session,requestId,now,validate,fault=()=>{}){if(!this.#c1)throw Error('C1 storage not enabled');const result=this.transaction(()=>{const value=reserveNumbers(this.#db,state,plan,account,session,requestId,now,validate,this.control().state_path);fault('allocator_before_commit');return value;});fault('allocator_after_commit');return result;}
  dependencyChain(base,current){if(!this.#c1)throw Error('C1 evidence unavailable');return dependencyChain(this.#db,base,current,digest=>this.bytes(digest));}
  recordShadow(document){this.#assertHealthy();if(this.#c1)this.#db.prepare('INSERT INTO concurrency_shadow(occurred_at,document) VALUES(?,?)').run(Date.now(),JSON.stringify(document));}
  shadowRecords(){return this.#db.prepare('SELECT document FROM concurrency_shadow ORDER BY id').all().map(r=>JSON.parse(r.document));}
  commitDisplay(op,bytes,results,display,fault=()=>{}){return this.transaction(()=>{this.prepare({...op,changed:false},bytes,bytes,results,display);fault('display_prepared');this.finish(op.id);fault('display_before_commit');});}
}
