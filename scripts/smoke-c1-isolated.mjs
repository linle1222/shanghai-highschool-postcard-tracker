// Actual entrypoint QA, including authenticated offline recovery. Only fresh
// OS temporary fixtures; no production data or inherited database paths.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
import {seed} from '../lib/engine.mjs';
import {OperationStorage} from '../lib/auth/operation-storage.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-c1-smoke-'));
let child,storage;
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await new Promise(r=>child.once('exit',r));}child=null;}
try{
  const file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite'),state=seed();state.schools.forEach((s,i)=>s.name=`Synthetic ${i}`);fs.writeFileSync(file,JSON.stringify(state));
  storage=new AuthStorage(database);const passwords=await createPasswordHasher(),password='Synthetic B2 smoke only!',encoded=await passwords.hash(password),adminId=randomUUID(),schoolId=randomUUID();
  for(const [id,username,role] of [[adminId,'qa-admin','organizer_admin'],[schoolId,'qa-school','school']]){storage.createAccount({id,username,role,school_id:role==='school'?'yg':null,password_hash:encoded,created_at:Date.now()});storage.setPassword(id,encoded,false,Date.now());}storage.close();storage=null;
  const probe=http.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));const origin=`http://127.0.0.1:${port}`;
  const env={...process.env,NODE_ENV:'test',CONCURRENCY_POLICY:'full',PUBLIC_ORIGIN:origin,AUTH_ALLOW_HTTP:'true',DEV_SIMULATION:'false',TRUSTED_PROXY_IPS:'',LOGISTICS_READ_ONLY:'false',PORT:String(port),AUTH_DB_PATH:database,LOGISTICS_STATE_PATH:file};
  child=spawn(process.execPath,['server.mjs'],{cwd:root,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('B2 startup timeout')),15000);child.once('error',reject);child.once('exit',code=>{clearTimeout(timer);reject(Error('Early exit '+code));});child.stdout.on('data',chunk=>{if(String(chunk).includes('SHHS Post B2:')){clearTimeout(timer);resolve();}});});
  let cookie='';async function request(url,body){return fetch(origin+url,{headers:{Cookie:cookie,...(body?{Origin:origin,'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});}
  const login=await request('/api/auth/login',{username:'qa-admin',password});assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/admin')).status,200);assert.equal((await request('/api/admin/workbench')).status,200);
  const plan={reason:'Synthetic verified manifest',evidence:'Synthetic source document',items:[{type:'fact',businessSchool:'yg',command:{action:'fact',cycle:'2026',batch:'首批',occurred_at:'2026-09-18',fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'}}]};
  const proof=await(await request('/api/admin/operations/preview',{plan})).json(),body={plan,previewToken:proof.previewToken,requestId:proof.requestId,confirmed:true};
  const commit=await request('/api/admin/operations/commit',body);assert.equal(commit.status,200);const receipt=await commit.json();assert.equal((await request('/api/admin/operations/commit',body)).status,200);
  const audit=await(await request('/api/admin/operations/'+receipt.operationId)).json();assert.equal(audit.account_id,adminId);assert.equal(audit.items[0].businessSchool,'yg');
  const disk=JSON.parse(fs.readFileSync(file));assert.equal(disk.events.length,1);assert.equal(disk.events[0].actor_account,adminId);
  assert.equal((await request('/api/admin/artifacts')).status,404);assert.equal((await request('/api/admin/recovery/unlock',{})).status,404);
  const second=spawnSync(process.execPath,['server.mjs'],{cwd:root,env:{...env,PORT:String(port+1)},encoding:'utf8',windowsHide:true});assert.notEqual(second.status,0);
  const publicData=await(await request('/api/state')).json();assert.equal(publicData.events,undefined);assert.equal(publicData.projections.R1[0].steps[0].done,true);

  const override={reason:'Synthetic private override reason',evidence:'Synthetic private basis',items:[{type:'override',command:{action:'create',scope:'batch',cycle:'2026',targets:[{route:'R1',batch:'首批',stage:-1}]}}]};
  async function submitDisplay(p){const preview=await request('/api/admin/operations/preview',{plan:p});assert.equal(preview.status,200);const proof=await preview.json();const b={plan:p,previewToken:proof.previewToken,requestId:proof.requestId,confirmed:true};assert.equal((await request('/api/admin/operations/commit',b)).status,200);assert.equal((await request('/api/admin/operations/commit',b)).status,200);}
  const beforeDisplay=fs.readFileSync(file);await submitDisplay(override);assert.deepEqual(fs.readFileSync(file),beforeDisplay);
  const visible=await(await request('/api/state')).json();assert.equal(visible.effectiveDisplay[0].state,'active');assert.equal(JSON.stringify(visible).includes('Synthetic private'),false);
  const downstream={reason:'Synthetic downstream',evidence:'Synthetic actual receipt',items:[{...plan.items[0],businessSchool:'kj'}]};
  const nextProof=await(await request('/api/admin/operations/preview',{plan:downstream})).json();
  assert.equal((await request('/api/admin/operations/commit',{plan:downstream,previewToken:nextProof.previewToken,requestId:nextProof.requestId,confirmed:true})).status,200);
  assert.equal((await(await request('/api/state')).json()).effectiveDisplay[0].label,'进度待核实');
  for(const action of ['reconfirm','replace','revoke']){override.items[0].command.action=action;override.items[0].command.targets[0].stage=2;await submitDisplay(override);}
  assert.equal((await(await request('/api/state')).json()).effectiveDisplay[0].state,'revoked');


  const register={reason:'Synthetic registration',items:[{type:'route',businessSchool:'yg',command:{action:'create',cycle:'2026',to:'jp',declaredCount:1}}]};
  const reservationId=randomUUID(),ra=await(await request('/api/admin/operations/preview',{plan:register,requestId:reservationId})).json();
  const rb=await(await request('/api/admin/operations/preview',{plan:register,requestId:reservationId})).json();assert.equal(ra.items[0].route.id,rb.items[0].route.id);
  const quantity={reason:'Synthetic unrelated count',items:[{type:'route',command:{action:'updateCount',cycle:'2026',route:'R5',declaredCount:77}}]};
  const qp=await(await request('/api/admin/operations/preview',{plan:quantity})).json();
  assert.equal((await request('/api/admin/operations/commit',{plan:quantity,previewToken:qp.previewToken,requestId:qp.requestId,confirmed:true})).status,200);
  assert.equal((await request('/api/admin/operations/commit',{plan:register,previewToken:ra.previewToken,requestId:reservationId,confirmed:true})).status,200);
  assert.ok(fs.existsSync(file+'.number-ledger'));

  await stop();
  // Windows termination is abrupt; on graceful POSIX shutdown create a fresh
  // deliberately interrupted synthetic writer so both platforms test recovery.
  if(!fs.existsSync(file+'.writer-lock')){
    const crash=spawnSync(process.execPath,['tests/helpers/b2-crash-worker.mjs',file,database,schoolId,'after_prepare'],{cwd:root,encoding:'utf8',windowsHide:true});assert.equal(crash.status,87,crash.stderr);
  }
  const beforeRecovery=fs.readFileSync(file),args=['scripts/recover-b2.mjs',file,database,'--confirm-stopped','Synthetic reviewed recovery'];
  const denied=spawnSync(process.execPath,args,{cwd:root,input:JSON.stringify({username:'qa-school',password}),encoding:'utf8',windowsHide:true});assert.notEqual(denied.status,0);assert.equal(fs.existsSync(file+'.writer-lock'),true);
  const recovered=spawnSync(process.execPath,args,{cwd:root,input:JSON.stringify({username:'qa-admin',password}),encoding:'utf8',windowsHide:true});assert.equal(recovered.status,0,recovered.stderr);assert.deepEqual(fs.readFileSync(file),beforeRecovery);assert.equal(fs.existsSync(file+'.writer-lock'),false);
  const journal=new OperationStorage(database,{c1:true});assert.equal(journal.control().pending,null);journal.close();
  console.log('C1 ISOLATED SMOKE PASS: dependency policy enabled, override create/review/reconfirm/replace/revoke, real server, admin assistance/audit/idempotency, second instance refusal, public whitelist, authenticated offline recovery. HTTP test only; B4 HTTPS/Node22 still required.');
}finally{await stop();storage?.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('shhs-c1-smoke-'));fs.rmSync(dir,{recursive:true,force:true});console.log('C1 temporary fixtures cleaned');}
