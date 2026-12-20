import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {AuthError} from './errors.mjs';

const unavailable=()=>new AuthError(503,'FEEDBACK_UNAVAILABLE','反馈功能暂未启用');
export class AuxiliaryStorage {
 #db;
 constructor(file,{readOnly=false}={}){
  if(!fs.existsSync(file)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw Error('Existing auth database required');
  this.readOnly=readOnly;
  this.#db=new DatabaseSync(file,{readOnly,allowExtension:false,enableForeignKeyConstraints:true});
  try{
   this.#db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;');
   // Require the existing auth database; never bootstrap accounts here.
   this.#db.prepare('SELECT id FROM accounts LIMIT 1').get();
   if(!readOnly){this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');this.transaction(()=>{
    this.#db.exec('CREATE TABLE IF NOT EXISTS auxiliary_schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT');
    const versions=this.#db.prepare('SELECT version FROM auxiliary_schema_migrations ORDER BY version').all();
    if(versions.length&&JSON.stringify(versions.map(x=>x.version))!=='[1]')throw Error('Unsupported auxiliary schema');
    if(!versions.length){this.#db.exec(`
     CREATE TABLE announcements(id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL,pinned INTEGER NOT NULL CHECK(pinned IN(0,1)),active INTEGER NOT NULL CHECK(active IN(0,1)),published_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,created_by_account TEXT NOT NULL REFERENCES accounts(id)) STRICT;
     CREATE TABLE feedback(id TEXT PRIMARY KEY,category TEXT NOT NULL CHECK(category IN('bug','suggestion','question','other')),body TEXT NOT NULL,contact TEXT NOT NULL,account_id TEXT REFERENCES accounts(id),school_id TEXT,status TEXT NOT NULL CHECK(status IN('new','read','resolved')),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL) STRICT;
     CREATE TABLE auxiliary_control(id INTEGER PRIMARY KEY CHECK(id=1),feedback_owner_account_id TEXT REFERENCES accounts(id)) STRICT;
     INSERT INTO auxiliary_control VALUES(1,NULL);
     CREATE TABLE auxiliary_audit(id TEXT PRIMARY KEY,action TEXT NOT NULL,target TEXT NOT NULL,actor_account_id TEXT REFERENCES accounts(id),actor_kind TEXT NOT NULL CHECK(actor_kind IN('session','offline_operator')),occurred_at INTEGER NOT NULL,detail TEXT NOT NULL) STRICT;
     CREATE INDEX feedback_time ON feedback(created_at,id);
     CREATE TRIGGER auxiliary_audit_no_update BEFORE UPDATE ON auxiliary_audit BEGIN SELECT RAISE(ABORT,'Audit immutable'); END;
     CREATE TRIGGER auxiliary_audit_no_delete BEFORE DELETE ON auxiliary_audit BEGIN SELECT RAISE(ABORT,'Audit retained'); END;
     CREATE TRIGGER feedback_no_delete BEFORE DELETE ON feedback BEGIN SELECT RAISE(ABORT,'Feedback retained'); END;
    `);this.#db.prepare('INSERT INTO auxiliary_schema_migrations VALUES(1,?)').run(Date.now());}
   });}
   if(JSON.stringify(this.#db.prepare('SELECT version FROM auxiliary_schema_migrations ORDER BY version').all().map(x=>x.version))!=='[1]')throw Error('Unsupported auxiliary schema');
  }catch(e){this.#db.close();throw e;}
 }
 close(){this.#db.close();}
 transaction(fn){if(this.readOnly)throw new AuthError(503,'READ_ONLY','当前为只读模式');this.#db.exec('BEGIN IMMEDIATE');try{const r=fn();this.#db.exec('COMMIT');return r;}catch(e){this.#db.exec('ROLLBACK');throw e;}}
 audit(action,target,actor,detail={},kind='session'){this.#db.prepare('INSERT INTO auxiliary_audit VALUES(?,?,?,?,?,?,?)').run(randomUUID(),action,target,actor,kind,Date.now(),JSON.stringify(detail));}
 owner(){return this.#db.prepare("SELECT a.id FROM auxiliary_control c JOIN accounts a ON a.id=c.feedback_owner_account_id WHERE c.id=1 AND a.role='organizer_admin' AND a.enabled=1").get()?.id||null;}
 requireOwner(account){if(!account||account.role!=='organizer_admin'||account.id!==this.owner())throw new AuthError(403,'FEEDBACK_FORBIDDEN','无权查看开发者反馈');}
 setOwner(username){return this.transaction(()=>{const a=this.#db.prepare("SELECT id FROM accounts WHERE username=? AND role='organizer_admin' AND enabled=1").get(username);if(!a)throw Error('ENABLED_ORGANIZER_ADMIN_REQUIRED');const previous=this.#db.prepare('SELECT feedback_owner_account_id FROM auxiliary_control WHERE id=1').get().feedback_owner_account_id;this.#db.prepare('UPDATE auxiliary_control SET feedback_owner_account_id=? WHERE id=1').run(a.id);this.audit('feedback_owner_set',a.id,null,{previous,next:a.id},'offline_operator');return {configured:true,account_id:a.id};});}
 announcements({publicOnly=false,offset=0,limit=50}={}){
  const rows=this.#db.prepare(`SELECT * FROM announcements ${publicOnly?'WHERE active=1':''} ORDER BY pinned DESC,published_at DESC,id ASC LIMIT ? OFFSET ?`).all(limit,offset);
  return rows.map(r=>publicOnly?{id:r.id,title:r.title,body:r.body,published_at:r.published_at,pinned:!!r.pinned}:{...r,pinned:!!r.pinned,active:!!r.active});
 }
 saveAnnouncement(account,id,value){return this.transaction(()=>{const now=Date.now(),old=id?this.#db.prepare('SELECT * FROM announcements WHERE id=?').get(id):null;if(id&&!old)throw new AuthError(404,'NOT_FOUND','公告不存在');
  const key=id||randomUUID(),published=value.active?(old?.active?old.published_at:now):(old?.published_at??null);
  if(old)this.#db.prepare('UPDATE announcements SET title=?,body=?,pinned=?,active=?,published_at=?,updated_at=? WHERE id=?').run(value.title,value.body,+value.pinned,+value.active,published,now,key);
  else this.#db.prepare('INSERT INTO announcements VALUES(?,?,?,?,?,?,?,?,?)').run(key,value.title,value.body,+value.pinned,+value.active,published,now,now,account.id);
  this.audit(old?'announcement_update':'announcement_create',key,account.id,{active:value.active,pinned:value.pinned});return {id:key};
 });}
 submitFeedback(account,value){return this.transaction(()=>{if(!this.owner())throw unavailable();const id=randomUUID(),now=Date.now();this.#db.prepare('INSERT INTO feedback VALUES(?,?,?,?,?,?,?,?,?)').run(id,value.category,value.body,value.contact,account?.id||null,account?.school_id||null,'new',now,now);return {id,received:true};});}
 feedbackList(account,offset=0,limit=50){this.requireOwner(account);return this.#db.prepare('SELECT id,category,status,created_at,updated_at FROM feedback ORDER BY created_at DESC,id ASC LIMIT ? OFFSET ?').all(limit,offset);}
 feedbackDetail(account,id){this.requireOwner(account);const row=this.#db.prepare('SELECT * FROM feedback WHERE id=?').get(id);if(!row)throw new AuthError(404,'NOT_FOUND','反馈不存在');return row;}
 feedbackStatus(account,id,status){return this.transaction(()=>{this.requireOwner(account);const old=this.feedbackDetail(account,id);this.#db.prepare('UPDATE feedback SET status=?,updated_at=? WHERE id=?').run(status,Date.now(),id);this.audit('feedback_status',id,account.id,{previous:old.status,next:status});return {id,status};});}
 auditRecords(){return this.#db.prepare('SELECT * FROM auxiliary_audit ORDER BY occurred_at,id').all();}
}
