import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {OperationStorage} from '../lib/auth/operation-storage.mjs';
import {Coordinator} from '../lib/operations/coordinator.mjs';
import {recoverOffline} from '../lib/operations/recovery.mjs';
import {seed} from '../lib/engine.mjs';

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b2-recovery-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite'),id=randomUUID();
  const s=seed();s.schools.forEach((x,i)=>x.name=`Synthetic ${i}`);fs.writeFileSync(file,JSON.stringify(s));
  const auth=new AuthStorage(database);auth.createAccount({id,username:id,password_hash:'unusable synthetic hash',school_id:'yg',role:'school',created_at:0});auth.close();
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});return {dir,file,database,id};
}
function crash(f,stage){const result=spawnSync(process.execPath,[fileURLToPath(new URL('./helpers/b2-crash-worker.mjs',import.meta.url)),f.file,f.database,f.id,stage],{encoding:'utf8',windowsHide:true});assert.equal(result.status,87,result.stderr);return JSON.parse(result.stdout.trim());}
for(const stage of ['before_prepare','after_prepare','after_temp','before_rename','after_rename','before_finalize','after_finalize'])test(`B2 actual process termination at ${stage}, offline recovery never replays JSON`,async t=>{
  const f=fixture(t),before=fs.readFileSync(f.file),receipt=crash(f,stage),onDisk=fs.readFileSync(f.file);
  assert.throws(()=>new Coordinator({file:f.file,database:f.database}),/EEXIST/);
  const readOnly=new Coordinator({file:f.file,database:f.database,readOnly:true});assert.equal(readOnly.health().writable,false);assert.ok(readOnly.get().routes.length);await readOnly.close();
  const outcome=recoverOffline({...f,operator:'synthetic-operator',reason:'Synthetic verified recovery',confirmStopped:true});
  assert.deepEqual(fs.readFileSync(f.file),onDisk,'Recovery must not rewrite logistics bytes');assert.equal(fs.existsSync(f.file+'.writer-lock'),false);
  const applied=['after_rename','before_finalize','after_finalize'].includes(stage);
  assert.equal(JSON.parse(onDisk).routes[0].declaredCount,applied?87:undefined);
  if(!applied)assert.deepEqual(onDisk,before);
  const c=new Coordinator({file:f.file,database:f.database});assert.equal(c.health().writable,true);assert.equal(c.health().sequence,applied?1:0);
  const op=c.journal.find(f.id,receipt.requestId);if(stage==='before_prepare')assert.equal(op,null);else assert.equal(op.status,applied?'committed':'cancelled');
  if(stage==='after_finalize')assert.equal(outcome.outcome,'verified-head');await c.close();
});
test('B2 live PID cannot be recovered and unknown disk bytes preserve locks/evidence',async t=>{
  const f=fixture(t),c=new Coordinator({file:f.file,database:f.database});assert.throws(()=>recoverOffline({...f,operator:'test',reason:'test',confirmStopped:true}),/still alive/);await c.close();
  crash(f,'after_prepare');fs.writeFileSync(f.file,'{"unexpected":"synthetic tamper"}');const bytes=fs.readFileSync(f.file);
  assert.throws(()=>recoverOffline({...f,operator:'test',reason:'test',confirmStopped:true}),/Unknown JSON/);assert.deepEqual(fs.readFileSync(f.file),bytes);assert.equal(fs.existsSync(f.file+'.writer-lock'),true);
  const journal=new OperationStorage(f.database);assert.ok(journal.control().pending);assert.ok(journal.bytes(journal.control().head));journal.close();
});
test('B2 migration repeats without touching auth accounts, audit/artifacts are retained',async t=>{
  const f=fixture(t),c=new Coordinator({file:f.file,database:f.database});await c.close();
  for(let i=0;i<2;i++){const journal=new OperationStorage(f.database);assert.equal(journal.control().sequence,0);assert.equal(journal.stats().artifacts,1);journal.close();}
  const auth=new AuthStorage(f.database,{existingOnly:true});assert.equal(auth.accountById(f.id).id,f.id);assert.deepEqual(auth.diagnostics().versions,[1]);auth.close();
});

test('B2 SQLite backup retains operation history, compressed evidence and durable receipts',async t=>{
  const f=fixture(t),c=new Coordinator({file:f.file,database:f.database}),account={id:f.id,role:'school',school_id:'yg'};
  const plan={reason:'Synthetic backup verification',items:[{type:'route',command:{action:'updateCount',cycle:'2026',route:'R1',declaredCount:31}}]},proof=c.preview(plan,account,'session');
  const result=await c.commit({...proof,plan,confirmed:true},()=>account,'session');await c.close();
  const backup=path.join(f.dir,'verified-backup.sqlite'),auth=new AuthStorage(f.database);await auth.backupTo(backup);auth.close();
  const journal=new OperationStorage(backup,{readOnly:true});assert.equal(journal.control().sequence,1);assert.deepEqual(journal.bytes(journal.control().head),fs.readFileSync(f.file));assert.equal(journal.find(f.id,proof.requestId).status,'committed');assert.equal(journal.detail(result.operationId).items.length,1);journal.close();
  const restored=new Coordinator({file:f.file,database:backup});assert.deepEqual(await restored.commit({...proof,plan,confirmed:true},()=>account,'session'),result);assert.equal(restored.get().routes[0].declaredCount,31);await restored.close();
});
