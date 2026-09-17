// Isolated browser QA only. Never opens AUTH_DB_PATH or a production database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';

const directory=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-auth-browser-'));
const storage=new AuthStorage(path.join(directory,'auth.sqlite'));
const passwords=await createPasswordHasher();
const hash=await passwords.hash('Browser-fixture-only-2026');
for(const [username,role,restricted] of [['qa-admin','organizer_admin',false],['qa-school','school',false],['qa-first','school',true]]){
  const id=randomUUID();storage.createAccount({id,username,role,school_id:role==='school'?'qa-school':null,password_hash:hash,created_at:Date.now()});
  if(!restricted)storage.setPassword(id,hash,false,Date.now());
}
storage.close();
process.env.AUTH_DB_PATH=path.join(directory,'auth.sqlite');
process.env.PUBLIC_ORIGIN='http://127.0.0.1:5174';process.env.AUTH_PORT='5174';
process.env.AUTH_ALLOW_HTTP='true';process.env.NODE_ENV='development';process.env.TRUSTED_PROXY_IPS='';
process.on('exit',()=>fs.rmSync(directory,{recursive:true,force:true}));
await import('./serve-auth.mjs');
