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

async function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b3-recovery-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite'),id=randomUUID();
 const s=seed();s.schools.forEach((x,i)=>x.name='Synthetic '+i);fs.writeFileSync(file,JSON.stringify(s));
 const a=new AuthStorage(database);a.createAccount({id,username:id,role:'organizer_admin',school_id:null,password_hash:'unusable',created_at:0});a.close();
 const c=new Coordinator({file,database}),account={id,role:'organizer_admin'},plan={reason:'Synthetic baseline',evidence:'Synthetic reviewed manifest',items:[{type:'override',command:{action:'create',scope:'batch',cycle:'2026',targets:[{route:'R1',batch:'首批',stage:-1}]}}]};
 await c.commit({...c.preview(plan,account,'test'),plan,confirmed:true},()=>account,'test');await c.close();
 t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});return {dir,file,database,id};
}
for(const kind of ['logistics','display'])for(const stage of kind==='display'?['display_prepared','display_before_commit','display_after_commit']:['after_prepare','after_rename','before_finalize','after_finalize'])test(`B3 real process crash: ${kind} / ${stage}, paired publication and offline recovery`,async t=>{
 const f=await fixture(t),result=spawnSync(process.execPath,[fileURLToPath(new URL('./helpers/b3-crash-worker.mjs',import.meta.url)),f.file,f.database,f.id,stage,kind],{encoding:'utf8',windowsHide:true});assert.equal(result.status,87,result.stderr);
 const bytes=fs.readFileSync(f.file),request=JSON.parse(result.stdout.trim()),ro=new Coordinator({...f,readOnly:true});assert.equal(ro.displaySnapshot().verified,false);await ro.close();
 recoverOffline({...f,operator:'synthetic recovery',reason:'Exact bytes verified',confirmStopped:true});assert.deepEqual(fs.readFileSync(f.file),bytes);
 const c=new Coordinator(f);assert.equal(c.displaySnapshot().verified,true);const row=c.journal.overrides()[0];
 if(kind==='display'){assert.equal(c.health().sequence,0);assert.equal(row.stage,stage==='display_after_commit'?4:-1);assert.equal(!!c.journal.find(f.id,request.requestId),stage==='display_after_commit');}
 else {const applied=stage!=='after_prepare';assert.equal(c.health().sequence,applied?1:0);assert.equal(row.status,applied?'needs_review':'active');}
 await c.close();
});
test('B3 paired SQLite backup preserves targets, declarations, history, receipts and display watermark',async t=>{
 const f=await fixture(t),backup=path.join(f.dir,'backup.sqlite'),auth=new AuthStorage(f.database);await auth.backupTo(backup);auth.close();
 const a=new OperationStorage(f.database,{readOnly:true}),b=new OperationStorage(backup,{readOnly:true});
 for(const method of ['overrides','overrideRecords','overrideHistory','displayControl','control'])assert.deepEqual(b[method](),a[method]());
 assert.deepEqual(b.bytes(b.control().head),fs.readFileSync(f.file));a.close();b.close();
});
