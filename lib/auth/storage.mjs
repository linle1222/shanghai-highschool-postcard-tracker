// The only application module that imports SQLite or executes SQL.
import {DatabaseSync,backup} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {AuthError} from './errors.mjs';

const migration=`
CREATE TABLE accounts (
 id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
 password_hash TEXT NOT NULL, school_id TEXT,
 role TEXT NOT NULL CHECK(role IN ('school','organizer_admin')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 must_change_password INTEGER NOT NULL CHECK(must_change_password IN (0,1)),
 credential_version INTEGER NOT NULL DEFAULT 1 CHECK(credential_version>0),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 password_changed_at INTEGER, last_login_at INTEGER,
 CHECK((role='school' AND school_id IS NOT NULL AND length(school_id)>0) OR (role='organizer_admin' AND school_id IS NULL))
) STRICT;
CREATE INDEX accounts_school ON accounts(school_id);
CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
 account_id TEXT NOT NULL REFERENCES accounts(id), credential_version INTEGER NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at>created_at), revoked_at INTEGER
) STRICT;
CREATE INDEX sessions_account ON sessions(account_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE auth_audit (
 id TEXT PRIMARY KEY, occurred_at INTEGER NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('bootstrap_admin','login_success','login_failure','logout','first_password_change','password_change','account_create','account_enable','account_disable','password_reset','all_sessions_revoked')),
 account_id TEXT REFERENCES accounts(id), performed_by TEXT REFERENCES accounts(id),
 outcome TEXT NOT NULL CHECK(outcome IN ('success','denied'))
) STRICT;
CREATE INDEX auth_audit_time ON auth_audit(occurred_at);
`;

function privateFile(file){
  const parent=path.dirname(file);
  if(!fs.existsSync(parent))fs.mkdirSync(parent,{recursive:true,mode:0o700});
  if(process.platform!=='win32'&&(fs.statSync(parent).mode&0o077))throw Error('认证目录须为私有目录（0700），请先配置权限');
  if(fs.existsSync(file)&&fs.lstatSync(file).isSymbolicLink())throw Error('认证数据库不能是符号链接');
  if(!fs.existsSync(file))fs.closeSync(fs.openSync(file,'wx',0o600));
  if(process.platform!=='win32')fs.chmodSync(file,0o600);
}
const account=row=>row?{...row,enabled:!!row.enabled,must_change_password:!!row.must_change_password}:null;

export class AuthStorage {
  #db;
  constructor(file,{existingOnly=false}={}){
    this.file=file===':memory:'?file:path.resolve(file);
    // Unified B1 startup must never initialize an empty or missing auth store.
    // Keep all SQLite inspection here, not in the HTTP server.
    if(existingOnly){
      if(this.file===':memory:'||!fs.existsSync(this.file)||fs.lstatSync(this.file).isSymbolicLink())throw Error('认证库必须已存在');
      const check=new DatabaseSync(this.file,{readOnly:true,allowExtension:false});
      try{const versions=check.prepare('SELECT version FROM schema_migrations ORDER BY version').all();if(versions.length!==1||versions[0].version!==1)throw Error('认证库未初始化或版本不支持');check.prepare('SELECT id FROM accounts LIMIT 1').get();check.prepare('SELECT token_hash FROM sessions LIMIT 1').get();check.prepare('SELECT id FROM auth_audit LIMIT 1').get();}
      finally{check.close();}
    }
    if(this.file!==':memory:')privateFile(this.file);
    this.#db=new DatabaseSync(this.file,{allowExtension:false,enableForeignKeyConstraints:true});
    try{
      this.#db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
      this.transaction(()=>{
        this.#db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT;');
        const versions=this.#db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(x=>x.version);
        if(versions.length>1||(versions.length===1&&versions[0]!==1))throw Error('不支持的认证数据库版本');
        if(!versions.length){this.#db.exec(migration);this.#db.prepare('INSERT INTO schema_migrations VALUES (1,?)').run(Date.now());}
      });
    }catch(error){this.#db.close();throw error;}
  }
  close(){this.#db.close();}
  transaction(fn){
    this.#db.exec('BEGIN IMMEDIATE');
    try{const result=fn();if(result&&typeof result.then==='function')throw Error('认证事务不能包含异步工作');this.#db.exec('COMMIT');return result;}
    catch(error){this.#db.exec('ROLLBACK');throw error;}
  }
  accountByUsername(username){return account(this.#db.prepare('SELECT * FROM accounts WHERE username=?').get(username));}
  accountById(id){return account(this.#db.prepare('SELECT * FROM accounts WHERE id=?').get(id));}
  hasAdmin(){return !!this.#db.prepare("SELECT 1 FROM accounts WHERE role='organizer_admin' LIMIT 1").get();}
  createAccount({id,username,password_hash,school_id,role,created_at}){
    this.#db.prepare(`INSERT INTO accounts (id,username,password_hash,school_id,role,enabled,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,1,1,?,?)`).run(id,username,password_hash,school_id,role,created_at,created_at);
    return this.accountById(id);
  }
  listSchoolsAccounts(schoolId,offset,limit){
    return this.#db.prepare("SELECT * FROM accounts WHERE role='school' AND (? IS NULL OR school_id=?) ORDER BY username LIMIT ? OFFSET ?").all(schoolId,schoolId,limit,offset).map(account);
  }
  schoolAccountsCount(schoolId){return this.#db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE role='school' AND (? IS NULL OR school_id=?)").get(schoolId,schoolId).n;}
  setPassword(id,passwordHash,mustChange,now){
    this.#db.prepare('UPDATE accounts SET password_hash=?,must_change_password=?,credential_version=credential_version+1,updated_at=?,password_changed_at=? WHERE id=?').run(passwordHash,Number(mustChange),now,now,id);
  }
  setEnabled(id,enabled,now){this.#db.prepare('UPDATE accounts SET enabled=?,credential_version=credential_version+1,updated_at=? WHERE id=?').run(Number(enabled),now,id);}
  recordLogin(id,now){this.#db.prepare('UPDATE accounts SET last_login_at=? WHERE id=?').run(now,id);}
  addSession(hash,id,version,now,expiry){this.#db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,NULL)').run(hash,id,version,now,expiry);}
  session(hash,now){
    return this.#db.prepare(`SELECT s.* FROM sessions s JOIN accounts a ON a.id=s.account_id
      WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.enabled=1 AND s.credential_version=a.credential_version`).get(hash,now)||null;
  }
  revokeSession(hash,now){this.#db.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL').run(now,hash);}
  revokeAccountSessions(id,now){this.#db.prepare('UPDATE sessions SET revoked_at=? WHERE account_id=? AND revoked_at IS NULL').run(now,id);}
  revokeAllSessions(now){
    return this.transaction(()=>{
      const result=this.#db.prepare('UPDATE sessions SET revoked_at=? WHERE revoked_at IS NULL').run(now);
      this.audit('all_sessions_revoked',null,null,now);return Number(result.changes);
    });
  }
  audit(action,id,performedBy,now,outcome='success'){
    this.#db.prepare('INSERT INTO auth_audit VALUES (?,?,?,?,?,?)').run(randomUUID(),now,action,id,performedBy,outcome);
  }
  // Offline diagnostics/tests only. Never expose this via a public endpoint.
  auditRecords(){return this.#db.prepare('SELECT * FROM auth_audit ORDER BY rowid').all().map(x=>({...x}));}
  diagnostics(){
    return {versions:this.#db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(x=>x.version),
      foreignKeys:this.#db.prepare('PRAGMA foreign_keys').get().foreign_keys,
      journalMode:this.#db.prepare('PRAGMA journal_mode').get().journal_mode,
      integrity:this.#db.prepare('PRAGMA integrity_check').get().integrity_check,
      sessionColumns:this.#db.prepare('PRAGMA table_info(sessions)').all().map(x=>x.name),
      sessions:this.#db.prepare('SELECT * FROM sessions').all().map(x=>({...x}))};
  }
  async backupTo(destination){
    const target=path.resolve(destination);
    if(target===this.file||fs.existsSync(target))throw new AuthError(409,'BACKUP_EXISTS','备份目标已存在，不会覆盖');
    privateFile(target); // Reserve a private destination; never overwrite someone else's backup.
    try{await backup(this.#db,target);return target;}
    catch(error){fs.rmSync(target,{force:true});throw error;}
  }
}
