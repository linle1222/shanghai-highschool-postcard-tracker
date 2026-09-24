import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {AuthService} from '../lib/auth/service.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
import {hashToken,sessionToken} from '../lib/auth/sessions.mjs';
import {authConfig} from '../lib/auth/config.mjs';
import {seed} from '../lib/engine.mjs';
import {Coordinator} from '../lib/operations/coordinator.mjs';
import {createApplication} from '../lib/web/application.mjs';

let passwords,passwordHash;
before(async()=>{passwords=await createPasswordHasher();passwordHash=await passwords.hash('Synthetic B2 fixture only!');});
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b3-http-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite');
  const state=seed();state.schools.forEach((s,i)=>s.name=`Synthetic ${i}`);fs.writeFileSync(file,JSON.stringify(state));
  const storage=new AuthStorage(database),c=new Coordinator({file,database});
  const service=new AuthService(storage,passwords,{schools:()=>c.get().schools});
  const config=authConfig({PUBLIC_ORIGIN:'http://127.0.0.1',AUTH_ALLOW_HTTP:'true'});
  const app=createApplication({service,config,coordinator:c,renderPage:()=>'<main/>',renderAuth:()=>'<main/>',serveAsset:()=>null});
  const server=http.createServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin=`http://127.0.0.1:${server.address().port}`;config.origin=origin;config.host=new URL(origin).host;
  t.after(async()=>{await new Promise(r=>{server.close(r);server.closeAllConnections();});await c.close();storage.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  function account(role='organizer_admin',school_id=null){const id=randomUUID(),token=sessionToken();storage.createAccount({id,username:'u'+id,password_hash:passwordHash,role,school_id,created_at:Date.now()});storage.setPassword(id,passwordHash,false,Date.now());storage.addSession(hashToken(token),id,storage.accountById(id).credential_version,Date.now(),Date.now()+86400000);return {id,token,role,school_id};}
  async function request(url,a,body){const r=await fetch(origin+url,{headers:{...(a?{Cookie:'shhs_dev_session='+a.token}:{}),...(body?{Origin:origin,'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}
  async function submit(a,plan){const p=await request('/api/admin/operations/preview',a,{plan});assert.equal(p.status,200,JSON.stringify(p.data));const body={plan,previewToken:p.data.previewToken,requestId:p.data.requestId,confirmed:true};return {body,result:await request('/api/admin/operations/commit',a,body)};}
  return {c,storage,service,account,request,submit};
}

const plan=(stage=2,route='R1',action='create')=>({reason:'PRIVATE_REASON',evidence:'PRIVATE_EVIDENCE',items:[{type:'override',command:{action,cycle:'2026',scope:'batch',targets:[{route,batch:'首批',stage}]}}]});
test('B3 HTTP public whitelist, school separation, admin history and unchanged projection',async t=>{
 const f=await fixture(t),a=f.account(),school=f.account('school','yg'),other=f.account('school','yj');
 const before=(await f.request('/api/state')).data;const {result}=await f.submit(a,plan());assert.equal(result.status,200);
 const pub=(await f.request('/api/state')).data;assert.deepEqual(pub.projections,before.projections);assert.equal(pub.effectiveDisplay[0].state,'active');
 const serialized=JSON.stringify(pub);for(const secret of ['PRIVATE_REASON','PRIVATE_EVIDENCE',a.id,'baseline','references','logisticsVersion'])assert.equal(serialized.includes(secret),false,secret);
 assert.equal((await f.request('/api/workbench/state',other)).data.effectiveDisplay.length,0);
 assert.equal((await f.request('/api/workbench/state',school)).data.effectiveDisplay.length,1);
 assert.equal((await f.request('/api/admin/overrides',school)).status,403);assert.equal((await f.request('/api/admin/overrides')).status,401);
 const history=(await f.request('/api/admin/overrides',a)).data;assert.equal(history.records[0].account,a.id);assert.equal(history.records[0].reason,'PRIVATE_REASON');
 for(const uri of ['/lib/auth/override-storage.mjs','/data/auth.sqlite','/api/admin/operation_artifacts'])assert.notEqual((await f.request(uri,a)).status,200);
});
test('B3 HTTP authorization rechecked at confirmation, forgery and cross-role overrides denied',async t=>{
 const f=await fixture(t),a=f.account(),school=f.account('school','yg'),p=plan();
 const proof=(await f.request('/api/admin/operations/preview',a,{plan:p})).data;
 f.storage.setPassword(a.id,passwordHash,true,Date.now());
 assert.notEqual((await f.request('/api/admin/operations/commit',a,{plan:p,...proof,confirmed:true})).status,200);
 assert.equal((await f.request('/api/admin/operations/preview',school,{plan:p})).status,403);
 const admin=f.account(),forged=plan();forged.items[0].command.actor_account=admin.id;
 assert.notEqual((await f.request('/api/admin/operations/preview',admin,{plan:forged})).status,200);
 assert.equal(f.c.journal.overrides().length,0);
});
test('B3 HTTP review/reconfirm/revoke and GET have no audit side effects',async t=>{
 const f=await fixture(t),a=f.account();await f.submit(a,plan(-1));
 const fact={reason:'Synthetic',evidence:'Synthetic',items:[{type:'fact',businessSchool:'yg',command:{action:'fact',cycle:'2026',batch:'首批',occurred_at:'2026-09-19',scope:'route',route:'R1',index:0,kind:'send'}}]};
 assert.equal((await f.submit(a,fact)).result.status,200);assert.equal((await f.request('/api/state')).data.effectiveDisplay[0].label,'进度待核实');
 await f.submit(a,plan(2,'R1','reconfirm'));assert.equal((await f.request('/api/state')).data.effectiveDisplay[0].state,'active');
 await f.submit(a,plan(2,'R1','revoke'));assert.equal((await f.request('/api/state')).data.effectiveDisplay[0].source,'system');
 const count=f.c.journal.count(),history=f.c.journal.overrideHistory();
 for(let i=0;i<3;i++){await f.request('/api/state');await f.request('/api/admin/overrides',a);}
 assert.equal(f.c.journal.count(),count);assert.deepEqual(f.c.journal.overrideHistory(),history);
});
test('B3 HTTP finalize failure hides unverified override; SQLite read failure fails closed',async t=>{
 const f=await fixture(t),a=f.account();await f.submit(a,plan(-1));
 f.c.fault=stage=>{if(stage==='before_finalize')throw Error('PRIVATE_FAULT');};
 const fact={reason:'Synthetic',evidence:'Synthetic',items:[{type:'fact',businessSchool:'yg',command:{action:'fact',cycle:'2026',batch:'首批',occurred_at:'2026-09-19',scope:'route',route:'R1',index:0,kind:'send'}}]};
 assert.equal((await f.submit(a,fact)).result.status,500);
 const pub=(await f.request('/api/state')).data;assert.equal(pub.displayVerified,false);assert.equal(pub.effectiveDisplay[0].label,'进度待核实');
 const read=f.c.journal.overrides.bind(f.c.journal);f.c.journal.overrides=()=>{throw Error('PRIVATE_SQLITE_PATH');};
 const failed=await f.request('/api/state');assert.equal(failed.status,503);assert.equal(JSON.stringify(failed).includes('PRIVATE_SQLITE_PATH'),false);f.c.journal.overrides=read;
});
