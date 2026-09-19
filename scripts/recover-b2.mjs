// Explicit offline operator tool. Credentials arrive via stdin, never argv/logs.
import fs from 'node:fs';
import path from 'node:path';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {AuthService} from '../lib/auth/service.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
import {recoverOffline} from '../lib/operations/recovery.mjs';
import {assertStopped} from '../lib/operations/writer-lock.mjs';

let storage,service,token;
try{
  const [file,database,confirmation,...reasonParts]=process.argv.slice(2),reason=reasonParts.join(' ');
  if(!file||!database||confirmation!=='--confirm-stopped'||!reason.trim())throw Error('Usage: node scripts/recover-b2.mjs <state-path> <auth-db-path> --confirm-stopped <reason>; credentials JSON on stdin');
  const actual=fs.realpathSync(file);assertStopped(JSON.parse(fs.readFileSync(path.join(actual+'.writer-lock','owner.json'),'utf8')));
  const credentials=JSON.parse(fs.readFileSync(0,'utf8'));
  storage=new AuthStorage(database,{existingOnly:true});service=new AuthService(storage,await createPasswordHasher());
  const login=await service.login(credentials.username,credentials.password);token=login.token;delete credentials.password;
  const account=service.requireSession(token,{role:'organizer_admin'});
  console.log(JSON.stringify(recoverOffline({file:actual,database,operator:account.id,reason,confirmStopped:true})));
}catch(e){console.error('B2 recovery refused/failed: '+e.message);process.exitCode=1;}
finally{try{if(token)service.logout(token);}finally{storage?.close();}}
