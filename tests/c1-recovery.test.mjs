import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {OperationStorage} from '../lib/auth/operation-storage.mjs';
import {Coordinator} from '../lib/operations/coordinator.mjs';
import {recoverOffline} from '../lib/operations/recovery.mjs';
import {fixture,plan} from './helpers/c1-fixture.mjs';
for(const stage of ['allocator_before_commit','allocator_after_commit','after_prepare','after_rename','before_finalize','after_finalize'])test(`C1 process crash ${stage}: reservation burn / dependency evidence retained`,async t=>{
 const f=fixture(t);await f.c.close();const child=spawnSync(process.execPath,[fileURLToPath(new URL('./helpers/c1-crash-worker.mjs',import.meta.url)),f.file,f.database,f.account.id,stage],{encoding:'utf8',windowsHide:true});assert.equal(child.status,87,child.stderr);
 const bytes=fs.readFileSync(f.file);recoverOffline({...f,operator:'synthetic admin',reason:'Verified synthetic crash evidence',confirmStopped:true});assert.deepEqual(fs.readFileSync(f.file),bytes);
 const c=new Coordinator({...f,concurrency:'full'});const p=plan({action:'create',to:'jp',declaredCount:2}),proof=c.preview(p,f.account,'session');assert.equal(proof.items[0].route.id,stage.startsWith('allocator')?'R8':'R7');await c.close();
});
test('C1 older SQLite backup cannot reissue numbers; retained independent ledger reconciles only reservations',async t=>{
 const f=fixture(t),backup=path.join(f.dir,'backup.sqlite'),auth=new AuthStorage(f.database);await auth.backupTo(backup);auth.close();
 const p=plan({action:'create',to:'jp',declaredCount:1});assert.equal(f.c.preview(p,f.account,'session').items[0].route.id,'R7');await f.c.close();
 assert.throws(()=>new Coordinator({file:f.file,database:backup,concurrency:'full'}),/ledger\/database mismatch/);
 // The failed constructor belongs to THIS process: cannot claim it is stopped.
 // Inspect the recovery primitive under a synthetic isolated storage transaction.
 const restored=new OperationStorage(backup,{c1:true});restored.recoverAllocator();restored.assertAllocator();const allocations=restored.reserve(f.c.get(),p,f.account,'new-session','00000000-0000-0000-0000-000000000008',Date.now(),()=>{});assert.equal(allocations[0].id,'R8');restored.close();
});
test('C1 backup includes high water, reservations, dependency evidence and ledger; missing ledger rejects',async t=>{
 const f=fixture(t);f.c.preview(plan({action:'create',to:'jp',declaredCount:1}),f.account,'session');const backup=path.join(f.dir,'pair.sqlite'),auth=new AuthStorage(f.database);await auth.backupTo(backup);auth.close();fs.copyFileSync(f.file+'.number-ledger',path.join(f.dir,'pair.number-ledger'));
 const paired=new OperationStorage(backup,{c1:true,readOnly:true});paired.assertAllocator();paired.close();await f.c.close();fs.renameSync(f.file+'.number-ledger',f.file+'.preserved-ledger');
 assert.throws(()=>new Coordinator({...f,concurrency:'full'}),/ledger missing/);
});
