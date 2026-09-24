import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {OperationStorage} from '../lib/auth/operation-storage.mjs';
import {OperationStorage as B2} from './helpers/legacy-b2-storage.mjs';
test('B3 migration process interruption rolls back atomically; v1 audit and account retained; actual B2 rejects upgrade',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b3-migration-')),database=path.join(dir,'auth.sqlite');t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const auth=new AuthStorage(database);auth.createAccount({id:'synthetic',username:'synthetic',password_hash:'unusable',role:'organizer_admin',school_id:null,created_at:0});auth.close();
 const old=new B2(database);old.initialize('synthetic-path',Buffer.from('{}'));old.recoveryRecord('synthetic','prior audit','synthetic',old.control().head);old.close();
 const script=`import {OperationStorage} from ${JSON.stringify(new URL('../lib/auth/operation-storage.mjs',import.meta.url).href)};new OperationStorage(${JSON.stringify(database)},{migrationFault:()=>process.exit(87)});`;
 const run=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',windowsHide:true});assert.equal(run.status,87,run.stderr);
 const before=new DatabaseSync(database);assert.deepEqual(before.prepare('SELECT version FROM operation_schema_migrations').all().map(x=>x.version),[1]);assert.equal(before.prepare("SELECT count(*) n FROM sqlite_master WHERE name='override_current'").get().n,0);before.close();
 for(let i=0;i<2;i++){const s=new OperationStorage(database);assert.equal(s.control().sequence,0);s.close();}
 assert.throws(()=>new B2(database),/Unknown operation schema/);
 const after=new DatabaseSync(database);assert.deepEqual(after.prepare('SELECT version FROM operation_schema_migrations ORDER BY version').all().map(x=>x.version),[1,2]);assert.equal(after.prepare('SELECT COUNT(*) n FROM operation_recovery_log').get().n,1);assert.equal(after.prepare('SELECT COUNT(*) n FROM accounts').get().n,1);after.close();
});
