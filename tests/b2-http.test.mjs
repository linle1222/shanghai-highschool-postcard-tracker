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
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b2-http-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite');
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
const fact=(school='yg',from=`school:2026:${school}`,to='sorting:2026:杨浦')=>({type:'fact',businessSchool:school,command:{action:'fact',cycle:'2026',batch:'首批',occurred_at:'2026-09-18',fromNode:from,toNode:to}});
const plan=(...items)=>({reason:'Verified synthetic correction',evidence:'Synthetic handover manifest',items});
const route=(action='updateCount',id='R1',extra={declaredCount:27})=>({type:'route',command:{action,cycle:'2026',route:id,...extra}});

test('B2 HTTP admin ordered assistance, durable retry, corrections and audit are linked',async t=>{
  const f=await fixture(t),a=f.account();
  const p=plan(fact(),fact('kj','school:2026:yg','sorting:2026:杨浦'),fact('kj','sorting:2026:杨浦','sorting:2026:徐汇'));
  const {body,result}=await f.submit(a,p);assert.equal(result.status,200,JSON.stringify(result.data));
  assert.equal(f.c.get().events.length,3);assert.ok(f.c.get().events.every(e=>e.actor_account===a.id));assert.equal(f.c.get().events[0].actor,'yg');
  assert.deepEqual((await f.request('/api/admin/operations/commit',a,body)).data,result.data);
  const ids=f.c.get().events.map(e=>e.id);
  const correction=await f.submit(a,plan({type:'retract',command:{action:'retract',cycle:'2026',target:ids[2]}},{type:'exclude',command:{action:'exclude',cycle:'2026',target:ids[1],exclude:['R1']}}));
  assert.equal(correction.result.status,200,JSON.stringify(correction.result.data));assert.ok(f.c.get().events.some(e=>e.id===ids[1]));
  const audit=await f.request('/api/admin/operations/'+correction.result.data.operationId,a);
  assert.equal(audit.data.account_id,a.id);assert.equal(audit.data.items.length,2);assert.equal(audit.data.items[0].command.target,ids[2]);assert.equal(audit.data.evidence,p.evidence);
  for(const field of ['before_hash','after_hash','compressed','plan','password_hash'])assert.equal(Object.hasOwn(audit.data,field),false);
});

test('B2 HTTP all school write families require review and produce account audit',async t=>{
  const f=await fixture(t),a=f.account('school','yg');
  async function school(command,url='/api/action'){
    const proof=await f.request('/api/workbench/operations/preview',a,{command});assert.equal(proof.status,200,JSON.stringify(proof.data));
    const r=await f.request(url,a,{command,previewToken:proof.data.previewToken,requestId:proof.data.requestId,confirmed:true});assert.equal(r.status,200,JSON.stringify(r.data));return r;
  }
  await school(fact().command);const original=f.c.get().events[0];
  await school({action:'exclude',cycle:'2026',target:original.id,exclude:['R1']});
  const effective=f.c.get().events.findLast(e=>e.type==='fact');
  await school({action:'retract',cycle:'2026',target:effective.id});
  for(const action of ['deactivate','reactivate'])await school({action,cycle:'2026',route:'R1',confirmed:true},'/api/route-maintenance');
  await school({action:'updateCount',cycle:'2026',route:'R1',declaredCount:88},'/api/route-maintenance');
  assert.equal(f.c.journal.count(),6);assert.ok(f.c.journal.list().every(o=>o.account_id===a.id));
  const missing=await f.request('/api/route-maintenance',a,{command:{action:'updateCount',cycle:'2026',route:'R1',declaredCount:89}});assert.notEqual(missing.status,200);assert.equal(f.c.journal.count(),6);
});

test('B2 HTTP role, identity, expired credentials and dangerous legacy paths remain closed',async t=>{
  const f=await fixture(t),a=f.account(),s=f.account('school','yg');
  for(const endpoint of ['/api/admin/workbench','/api/admin/routes','/api/admin/facts','/api/admin/operations','/api/admin/recovery']){
    assert.equal((await f.request(endpoint)).status,401);assert.equal((await f.request(endpoint,s)).status,403);
  }
  for(const key of ['actor','school_id','actor_account','origin_school']){const i=fact();i.command[key]='kj';assert.notEqual((await f.request('/api/admin/operations/preview',a,{plan:plan(i)})).status,200);}
  const wrong=fact('yg','sorting:2026:杨浦','sorting:2026:徐汇');assert.equal((await f.request('/api/admin/operations/preview',a,{plan:plan(wrong)})).status,409);
  for(const action of ['configure','reset','addRoute'])assert.notEqual((await f.request('/api/action',a,{command:{action,cycle:'2026'}})).status,200);
  for(const url of ['/api/admin/recovery/unlock','/api/admin/artifacts','/data/state.json','/data/auth.sqlite'])assert.equal((await f.request(url,a)).status,404);
  const p=plan(route()),preview=await f.request('/api/admin/operations/preview',a,{plan:p});assert.equal(preview.status,200);
  f.storage.setEnabled(a.id,false,Date.now());assert.equal((await f.request('/api/admin/operations/commit',a,{plan:p,previewToken:preview.data.previewToken,requestId:preview.data.requestId,confirmed:true})).status,401);
  assert.equal(f.c.health().sequence,0);
});

test('B2 HTTP admin registration, reactivate and complete-plan rejection keep originals intact',async t=>{
  const f=await fixture(t),a=f.account();const original=f.c.get().routes.find(r=>r.id==='R5');
  await f.submit(a,plan(route('deactivate','R5',{confirmed:true})));await f.submit(a,plan(route('reactivate','R5',{confirmed:true})));
  assert.deepEqual(f.c.get().routes.find(r=>r.id==='R5'),original);assert.equal(f.c.get().events.length,0);
  const before=f.c.get(),bad=plan(route(),route('updateCount','missing'));
  assert.equal((await f.request('/api/admin/operations/preview',a,{plan:bad})).status,409);assert.deepEqual(f.c.get(),before);
  const past=plan(route());past.items[0].command.cycle='2025';assert.equal((await f.request('/api/admin/operations/preview',a,{plan:past})).status,409);
  assert.equal((await f.request('/api/admin/operations/preview',a,{plan:plan(...Array.from({length:101},()=>route()))})).status,409);
  assert.equal((await f.request('/api/admin/operations/preview',a,{plan:{reason:'No basis',items:[fact()]}})).status,409);
});

test('B2 HTTP exact full-plan binding, explicit confirmation and response whitelist',async t=>{
  const f=await fixture(t),a=f.account(),other=f.account(),p=plan(route());
  const preview=await f.request('/api/admin/operations/preview',a,{plan:p}),body={plan:p,previewToken:preview.data.previewToken,requestId:preview.data.requestId,confirmed:true};
  assert.equal((await f.request('/api/admin/operations/commit',a,{...body,confirmed:false})).status,409);
  assert.equal((await f.request('/api/admin/operations/commit',other,body)).status,409);
  const changed=structuredClone(p);changed.items.push(route('updateCount','R5'));
  assert.equal((await f.request('/api/admin/operations/commit',a,{...body,plan:changed})).status,409);
  assert.equal((await f.request('/api/admin/operations/commit',a,body)).status,200);
  const publicData=await f.request('/api/state');assert.equal(publicData.data.events,undefined);assert.equal(publicData.data.attempts,undefined);
  const school=f.account('school','yg'),view=await f.request('/api/workbench/state',school);
  for(const forbidden of ['operation_artifacts','password_hash','before_hash','after_hash','plan'])assert.equal(JSON.stringify(view.data).includes('"'+forbidden+'"'),false);
});
