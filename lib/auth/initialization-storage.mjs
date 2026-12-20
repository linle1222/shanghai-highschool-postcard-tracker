// Offline read-only initialization inspection. Never used by HTTP/server startup.
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
export function inspectInitialAuth(file){
 if(!fs.existsSync(file))return {exists:false,accounts:[],fingerprint:null};
 if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw Error('UNSAFE_AUTH_FILE');
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  if(JSON.stringify(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(x=>x.version))!=='[1]')throw Error('AUTH_SCHEMA');
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('AUTH_INTEGRITY');
  const accounts=db.prepare('SELECT id,username,school_id,role,enabled,must_change_password,credential_version FROM accounts ORDER BY id').all().map(x=>({...x}));
  return {exists:true,accounts,fingerprint:createHash('sha256').update(JSON.stringify(accounts)).digest('hex')};
 }finally{db.close();}
}
