// Local browser QA only: fresh synthetic data, loopback HTTP, disposable users.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
import {seed} from '../lib/engine.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b2-browser-')),database=path.join(dir,'auth.sqlite'),file=path.join(dir,'state.json');
const s=seed();s.schools.forEach((x,i)=>x.name=`合成测试学校 ${i+1}`);fs.writeFileSync(file,JSON.stringify(s));
const storage=new AuthStorage(database),passwords=await createPasswordHasher(),encoded=await passwords.hash('Browser-fixture-only-2026');
for(const [username,role,school_id] of [['qa-admin','organizer_admin',null],['qa-school','school','yg']]){const id=randomUUID();storage.createAccount({id,username,role,school_id,password_hash:encoded,created_at:Date.now()});storage.setPassword(id,encoded,false,Date.now());}storage.close();
Object.assign(process.env,{NODE_ENV:'test',PUBLIC_ORIGIN:'http://127.0.0.1:5186',PORT:'5186',AUTH_ALLOW_HTTP:'true',DEV_SIMULATION:'false',TRUSTED_PROXY_IPS:'',LOGISTICS_READ_ONLY:'false',LOGISTICS_STATE_PATH:file,AUTH_DB_PATH:database});
process.on('exit',()=>{assertTemporary();fs.rmSync(dir,{recursive:true,force:true});});
function assertTemporary(){if(path.dirname(dir)!==path.resolve(os.tmpdir())||!path.basename(dir).startsWith('shhs-b2-browser-'))throw Error('Unsafe cleanup target');}
console.log('Synthetic browser QA only; temp directory: '+dir);
await import('../server.mjs');
