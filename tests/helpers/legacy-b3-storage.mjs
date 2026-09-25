// Pinned B3 storage from 978b6a8517216da877f64dca48b92c6730510c6a; relative imports only adapted.
// SQLite access remains inside the independent auth/storage layer.
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {hash} from '../../lib/operations/plan.mjs';
import {migrateOverrides,readOverrides,saveDisplayPlan,finishDisplay} from '../../lib/auth/override-storage.mjs';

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
  constructor(file,{readOnly=false,migrationFault=()=>{}}={}){
    if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink())throw Error('Existing auth DB required');
    this.#db=new DatabaseSync(file,{readOnly,allowExtension:false,enableForeignKeyConstraints:true});
    try{
      if(readOnly){const versions=this.#db.prepare('SELECT version FROM operation_schema_migrations ORDER BY version').all();if(JSON.stringify(versions.map(v=>v.version))!=='[1,2]')throw Error('Unknown operation schema');return;}
      this.#db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;');
      this.#db.prepare('SELECT id FROM accounts LIMIT 1').get();
      this.transaction(()=>{
        if(!this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name='operation_schema_migrations'").get())this.#db.exec(schema);
        const versions=this.#db.prepare('SELECT version FROM operation_schema_migrations ORDER BY version').all().map(v=>v.version);
        if(JSON.stringify(versions)==='[1]'){migrateOverrides(this.#db);migrationFault('before_migration_commit');}
        else if(JSON.stringify(versions)!=='[1,2]')throw Error('Unknown operation schema');
      });
    }catch(e){this.#db.close();throw e;}
  }
  transaction(fn){if(this.#depth)return fn();this.#db.exec('BEGIN IMMEDIATE');this.#depth++;try{const r=fn();this.#db.exec('COMMIT');return r;}catch(e){this.#db.exec('ROLLBACK');throw e;}finally{this.#depth--;}}
  close(){this.#db.close();}
  artifact(bytes){
    const digest=hash(bytes);this.#db.prepare('INSERT OR IGNORE INTO operation_artifacts VALUES(?,?,?)').run(digest,bytes.length,gzipSync(bytes));return digest;
  }
  bytes(digest){const row=this.#db.prepare('SELECT * FROM operation_artifacts WHERE digest=?').get(digest);if(!row)throw Error('Missing recovery evidence');const bytes=gunzipSync(row.compressed);if(bytes.length!==row.raw_size||hash(bytes)!==digest)throw Error('Corrupt recovery evidence');return bytes;}
  initialize(statePath,bytes){this.transaction(()=>{const c=this.control();if(c){if(c.state_path!==statePath)throw Error('Journal belongs to another logistics path');return;}const head=this.artifact(bytes);this.#db.prepare('INSERT INTO operation_control VALUES(1,?,0,?,NULL)').run(statePath,head);this.#db.prepare('UPDATE display_control SET checked_head=? WHERE id=1').run(head);});}
  control(){return this.#db.prepare('SELECT * FROM operation_control WHERE id=1').get()||null;}
  find(account,request){return this.#db.prepare('SELECT * FROM operation_audit WHERE account_id=? AND request_id=?').get(account,request)||null;}
  get(id){return this.#db.prepare('SELECT * FROM operation_audit WHERE id=?').get(id)||null;}
  transition(id,status,operator,observed,reason){this.#db.prepare('INSERT INTO operation_transitions(operation_id,status,occurred_at,operator,observed_hash,reason) VALUES(?,?,?,?,?,?)').run(id,status,new Date().toISOString(),operator,observed,reason);}
  prepare(op,before,after,results,display={rows:this.overrides(),records:[],history:[]}){this.transaction(()=>{
    const c=this.control();if(c.pending||c.sequence!==op.base_sequence||c.head!==hash(before))throw Error('Commit head changed');
    const bh=this.artifact(before),ah=this.artifact(after);
    this.#db.prepare('INSERT INTO operation_audit VALUES(?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,?)').run(op.id,op.account.id,op.requestId,op.requestHash,op.account.role,op.cycle,op.plan.reason,JSON.stringify(op.plan),new Date().toISOString(),'prepared',c.sequence,bh,ah,Number(op.changed),JSON.stringify(op.result));
    for(const [i,item] of results.entries())this.#db.prepare('INSERT INTO operation_items VALUES(?,?,?)').run(op.id,i,JSON.stringify(item));
    saveDisplayPlan(this.#db,op.id,display);
    this.#db.prepare('UPDATE operation_control SET pending=? WHERE id=1').run(op.id);this.transition(op.id,'prepared',op.account.id,bh,'Full plan validated');
  });}
  finish(id,{cancel=false,operator='coordinator',reason='Verified exact commit bytes'}={}){this.transaction(()=>{
    const op=this.get(id),c=this.control();if(!op||op.status!=='prepared'||c.pending!==id||c.sequence!==op.base_sequence||c.head!==op.before_hash)throw Error('Invalid finalize chain');
    this.bytes(op.before_hash);this.bytes(op.after_hash);
    finishDisplay(this.#db,op,cancel);
    this.#db.prepare('UPDATE operation_audit SET status=?,finalized_at=? WHERE id=?').run(cancel?'cancelled':'committed',new Date().toISOString(),id);
    this.#db.prepare('UPDATE operation_control SET sequence=?,head=?,pending=NULL WHERE id=1').run(c.sequence+(!cancel&&op.changed?1:0),cancel?op.before_hash:op.after_hash);
    this.transition(id,cancel?'cancelled':'committed',operator,cancel?op.before_hash:op.after_hash,reason);
  });}
  list(limit=50,offset=0){return this.#db.prepare("SELECT o.id,o.account_id,a.username AS account_username,o.role,o.cycle,o.reason,o.created_at,o.finalized_at,o.status,o.changed,CASE WHEN json_extract(o.plan,'$.items[0].type')='override' THEN 'display' ELSE 'logistics' END AS category FROM operation_audit o LEFT JOIN accounts a ON a.id=o.account_id ORDER BY o.rowid DESC LIMIT ? OFFSET ?").all(limit,offset);}
  count(){return this.#db.prepare('SELECT COUNT(*) AS n FROM operation_audit').get().n;}
  recoveryRecord(operator,outcome,reason,digest){this.#db.prepare('INSERT INTO operation_recovery_log(occurred_at,operator,outcome,reason,observed_hash) VALUES(?,?,?,?,?)').run(new Date().toISOString(),operator,outcome,reason,digest);}
  detail(id){const op=this.get(id);if(!op)return null;return {id:op.id,account_id:op.account_id,role:op.role,cycle:op.cycle,reason:op.reason,evidence:JSON.parse(op.plan).evidence||null,created_at:op.created_at,finalized_at:op.finalized_at,status:op.status,items:this.#db.prepare('SELECT details FROM operation_items WHERE operation_id=? ORDER BY position').all(id).map(r=>JSON.parse(r.details)),transitions:this.#db.prepare('SELECT status,occurred_at,operator,reason FROM operation_transitions WHERE operation_id=? ORDER BY id').all(id)};}
  stats(){return this.#db.prepare('SELECT COUNT(*) AS artifacts,COALESCE(SUM(raw_size),0) AS rawBytes,COALESCE(SUM(length(compressed)),0) AS compressedBytes FROM operation_artifacts').get();}
  overrides(){return readOverrides(this.#db);}
  displayControl(){return this.#db.prepare('SELECT * FROM display_control WHERE id=1').get();}
  overrideRecords(){return this.#db.prepare('SELECT document FROM override_records ORDER BY rowid DESC').all().map(r=>JSON.parse(r.document));}
  overrideHistory(){return this.#db.prepare('SELECT document FROM override_history ORDER BY rowid').all().map(r=>JSON.parse(r.document));}
  commitDisplay(op,bytes,results,display,fault=()=>{}){return this.transaction(()=>{this.prepare({...op,changed:false},bytes,bytes,results,display);fault('display_prepared');this.finish(op.id);fault('display_before_commit');});}
}
