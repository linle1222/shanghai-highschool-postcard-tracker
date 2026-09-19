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
import {seed,apply,publicState,candidates} from '../lib/engine.mjs';
import {deriveSchoolDashboard,existingRouteFacts} from '../src/derive-school-dashboard.mjs';
import {createApplication} from '../lib/web/application.mjs';
import {PreviewTokens} from '../lib/web/preview.mjs';
import {publicView,workbenchView} from '../lib/web/views.mjs';
import {applicationConfig,loadStore} from '../lib/web/runtime.mjs';
import {Coordinator} from '../lib/operations/coordinator.mjs';

let passwords,passwordHash;
before(async()=>{passwords=await createPasswordHasher();passwordHash=await passwords.hash('B1 synthetic fixture password!');});
function synthetic(){const s=seed();s.schools=s.schools.map((x,i)=>({...x,name:`合成测试学校 ${i+1}`}));return s;}
async function fixture(t,{secure=false}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b1-')),file=path.join(dir,'state.json'),db=path.join(dir,'auth.sqlite');
  fs.writeFileSync(file,JSON.stringify(synthetic()));const storage=new AuthStorage(db);let now=Date.now(),failSave=false;
  const coordinator=new Coordinator({file,database:db,now:()=>now,fault:stage=>{if(failSave&&stage==='before_prepare')throw Error('SECRET_DISK_PATH');}});
  const store={get:()=>coordinator.state}; // Deliberately mutable synthetic fixture for existing stale-view tests.
  const service=new AuthService(storage,passwords,{schools:()=>store.get().schools,now:()=>now});
  const previews=new PreviewTokens({now:()=>now});
  const config=authConfig(secure?{PUBLIC_ORIGIN:'https://test.invalid',TRUSTED_PROXY_IPS:'127.0.0.1'}:{PUBLIC_ORIGIN:'http://127.0.0.1',AUTH_ALLOW_HTTP:'true'});
  const makeHandler=()=>createApplication({service,config,coordinator,previews,renderPage:()=>'<main>synthetic app</main>',renderAuth:()=>'<main>synthetic auth</main>',serveAsset:p=>p==='/assets/safe.js'?'/* synthetic */':null});
  let handler=makeHandler();const server=http.createServer((req,res)=>handler(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin=`http://127.0.0.1:${server.address().port}`;config.origin=secure?origin.replace('http:','https:'):origin;config.host=new URL(origin).host;
  t.after(async()=>{await new Promise(r=>{server.close(r);server.closeAllConnections();});await coordinator.close();storage.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  function account(school='yg',{role='school',mustChange=false}={}){
    const id=randomUUID();storage.createAccount({id,username:'u'+id,password_hash:passwordHash,school_id:role==='school'?school:null,role,created_at:now});
    if(!mustChange)storage.setPassword(id,passwordHash,false,now);
    const token=loginToken(id);return {id,token,school_id:school};
  }
  function loginToken(id){const token=sessionToken(),a=storage.accountById(id);storage.addSession(hashToken(token),id,a.credential_version,now,now+7*86400000);return token;}
  async function request(url,{token,body,headers={},method=body===undefined?'GET':'POST'}={}){
    // B2 requires a reviewed credential for existing correction/registration
    // routes. Adapt only the fixture transport; original B1 assertions stay.
    if(token&&body?.command&&!body.previewToken&&
      (url==='/api/route-maintenance'||url==='/api/action'&&['retract','exclude'].includes(body.command.action))){
      const proof=await request('/api/workbench/operations/preview',{token,body:{command:body.command},headers});
      if(proof.status!==200)return proof;
      body={...body,previewToken:proof.data.previewToken,requestId:proof.data.requestId,confirmed:true};
    }
    const response=await fetch(origin+url,{method,redirect:'manual',headers:{...(secure?{Host:config.host,'X-Forwarded-Proto':'https'}:{}),...(body===undefined?{}:{Origin:config.origin,'Content-Type':'application/json'}),...(token?{Cookie:`${secure?'__Host-shhs_session':'shhs_dev_session'}=${token}`} :{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const raw=await response.text();let data;try{data=JSON.parse(raw);}catch{data=raw;}return {status:response.status,data,headers:response.headers,raw};
  }
  return {dir,file,db,store,storage,service,previews,config,account,loginToken,request,advance:ms=>now+=ms,failSave:()=>failSave=true,restart:()=>{previews.tokens.clear();coordinator.previews.clear();handler=makeHandler();}};
}
const command=(from='yg',to='杨浦')=>({action:'fact',cycle:'2026',batch:'首批',occurred_at:'2026-09-18',note:'PRIVATE_NOTE',reportMissing:false,fromNode:`school:2026:${from}`,toNode:`sorting:2026:${to}`});
async function preview(f,a,c=command()){const r=await f.request('/api/preview',{token:a.token,body:{command:c}});assert.equal(r.status,200,JSON.stringify(r.data));return r.data;}
const payload=(p,c=command(),extra={})=>({command:{...c,exclude:[],forceInclude:[],overrideConfirmed:false,...extra},previewToken:p.previewToken,requestId:p.requestId});

test('B1: public whitelist, old API closure and static source denial',async t=>{
  const f=await fixture(t),a=f.account();apply(f.store.get(),{...command(),requestId:'internal-id'},'yg');
  const admin=f.account(null,{role:'organizer_admin'});
  for(const token of [undefined,a.token,admin.token]){
    const r=await f.request('/api/state',{token});assert.equal(r.status,200);
    for(const key of ['events','attempts','note','actor_account','evidence','indices','index','password_hash','PRIVATE_NOTE','internal-id'])assert.equal(r.raw.includes('"'+key+'"'),false,key);
    assert.equal(r.raw.includes('PRIVATE_NOTE'),false);assert.equal(r.data.projections.R1[0].steps[0].done,true);
  }
  for(const url of ['/data/state.json','/lib/engine.mjs','/src/main.jsx','/@fs/C:/secret','/server.mjs','/.env','/data/auth.sqlite','/assets/x.js.map','/api/reset','/api/admin/state'])assert.equal((await f.request(url,{token:admin.token})).status,404,url);
  for(const url of ['/api/preview','/api/action','/api/route-maintenance'])assert.equal((await f.request(url,{body:{actor:'admin',command:command()}})).status,401,url);
});
test('B1: Session roles and blocked accounts protect every logistics endpoint',async t=>{
  const f=await fixture(t),admin=f.account(null,{role:'organizer_admin'}),forced=f.account('yg',{mustChange:true}),disabled=f.account(),revoked=f.account(),expired=f.account();
  f.storage.setEnabled(disabled.id,false,Date.now());f.service.logout(revoked.token);
  expired.token=sessionToken();f.storage.addSession(hashToken(expired.token),expired.id,f.storage.accountById(expired.id).credential_version,0,1);
  for(const a of [admin,forced,disabled,revoked,expired])for(const url of ['/api/workbench/state','/api/preview','/api/action','/api/route-maintenance']){
    const r=await f.request(url,{token:a.token,...(url==='/api/workbench/state'?{}:{body:{command:command()}})});assert.ok([401,403].includes(r.status),url);
  }
  assert.equal(f.store.get().events.length,0);
});
test('B1: forged body identity and forwarded identity never authorize another school',async t=>{
  const f=await fixture(t),a=f.account();
  for(const key of ['actor','school_id','origin_school','actor_account']){
    assert.equal((await f.request('/api/preview',{token:a.token,body:{command:command(),[key]:'kj'}})).status,400);
    assert.equal((await f.request('/api/preview',{token:a.token,body:{command:{...command(),[key]:'kj'}}})).status,400);
  }
  const wrong={...command(),fromNode:'sorting:2026:杨浦',toNode:'sorting:2026:徐汇'};
  assert.equal((await f.request('/api/preview',{token:a.token,headers:{'X-School-Id':'kj','X-Actor':'admin'},body:{command:wrong}})).status,409);
  for(const action of ['addRoute','configure'])assert.equal((await f.request('/api/action',{token:a.token,body:{command:{action,cycle:'2026'}}})).status,403);
});
test('B1: preview commits real account, same request retries and survives token cache restart',async t=>{
  const f=await fixture(t),a=f.account(),p=await preview(f,a),body=payload(p);
  const [r1,r2]=await Promise.all([f.request('/api/action',{token:a.token,body}),f.request('/api/action',{token:a.token,body})]);
  assert.equal(r1.status,200);assert.equal(r2.status,200);assert.equal(f.store.get().events.length,1);assert.equal(f.store.get().events[0].actor_account,a.id);
  assert.deepEqual(Object.keys(r1.data).sort(),['message','requestId','status']);
  f.restart();f.advance(11*60*1000);
  assert.equal((await f.request('/api/action',{token:a.token,body})).status,200);
  assert.equal((await f.request('/api/requests/'+p.requestId,{token:a.token})).data.status,'recorded');
  const other=f.account();assert.equal((await f.request('/api/requests/'+p.requestId,{token:other.token})).data.status,'unknown');
  assert.equal((await f.request('/api/action',{token:a.token,body:payload(p,command(),{exclude:['R1']})})).status,409);
  assert.equal(f.store.get().events.length,1);
});
test('B1: preview expiry, session binding, command binding and revision cannot be bypassed',async t=>{
  const f=await fixture(t),a=f.account(),p=await preview(f,a);
  const otherToken=f.loginToken(a.id);
  assert.equal((await f.request('/api/action',{token:otherToken,body:payload(p)})).status,409);
  assert.equal((await f.request('/api/action',{token:a.token,body:payload(p,{...command(),batch:'补寄'})})).status,409);
  assert.equal((await f.request('/api/action',{token:a.token,body:payload(p,command(),{expectedRevision:0})})).status,400);
  f.advance(11*60*1000);assert.equal((await f.request('/api/action',{token:a.token,body:payload(p)})).data.code,'PREVIEW_EXPIRED');
  const fresh=await preview(f,a);apply(f.store.get(),{...command(),requestId:'concurrent'},'yg');
  assert.equal((await f.request('/api/action',{token:a.token,body:payload(fresh)})).status,409);
  assert.equal(f.store.get().events.length,1);
});
test('B1: roster change invalidates original context without replacing it',async t=>{
  const f=await fixture(t),a=f.account(),p=await preview(f,a);f.store.get().routes[0].active=false;
  assert.equal((await f.request('/api/action',{token:a.token,body:payload(p)})).status,409);assert.equal(f.store.get().events.length,0);
});
test('B1: candidate/manual inclusion/exclusion match engine; inferred history retracts',async t=>{
  const f=await fixture(t),a=f.account('kj'),c={...command(),fromNode:'sorting:2026:杨浦',toNode:'sorting:2026:徐汇'},p=await preview(f,a,c);
  assert.deepEqual(p.rows,candidates(f.store.get(),c,'kj'));
  assert.equal((await f.request('/api/action',{token:a.token,body:payload(p,c,{forceInclude:['R1']})})).status,409);
  const r=await f.request('/api/action',{token:a.token,body:payload(p,c,{forceInclude:['R1'],overrideConfirmed:true,exclude:['R2']})});assert.equal(r.status,200,JSON.stringify(r.data));
  const e=f.store.get().events.at(-1);assert.deepEqual(e.members,['R1']);assert.equal(e.inclusion.manual[0].missingPrerequisites.length,2);
  assert.equal(publicView(f.store.get()).projections.R1[0].steps[0].source,'系统推断');
  const registration=workbenchView(f.store.get(),'yg');assert.deepEqual(registration.routeFacts.R1,{hasHistory:true,hasEffective:true});
  const withdrawn=await f.request('/api/action',{token:a.token,body:{command:{action:'retract',cycle:'2026',target:e.id}}});assert.equal(withdrawn.status,200);
  assert.equal(publicView(f.store.get()).projections.R1[0].steps[0].done,false);
  assert.deepEqual(workbenchView(f.store.get(),'yg').routeFacts.R1,{hasHistory:true,hasEffective:false});
});
test('B1: dashboard unchanged, own history only, registration permissions and replacement attribution',async t=>{
  const f=await fixture(t),a=f.account(),p=await preview(f,a);await f.request('/api/action',{token:a.token,body:payload(p)});
  for(const school of ['yg','kj','wy']){
    const view=workbenchView(f.store.get(),school);assert.deepEqual(view.dashboard,deriveSchoolDashboard(publicState(f.store.get()),school));
    for(const [id,facts] of Object.entries(view.routeFacts))assert.deepEqual(facts,existingRouteFacts(f.store.get(),id));
  }
  assert.equal(JSON.stringify(workbenchView(f.store.get(),'wy')).includes('PRIVATE_NOTE'),false);
  const e=f.store.get().events[0];
  assert.equal((await f.request('/api/action',{token:f.account('wy').token,body:{command:{action:'retract',cycle:'2026',target:e.id}}})).status,403);
  const a2=f.account();assert.equal((await f.request('/api/action',{token:a2.token,body:{command:{action:'exclude',cycle:'2026',target:e.id,exclude:['R3']}}})).status,200);
  assert.equal(f.store.get().events.at(-1).actor_account,a2.id);assert.equal(e.actor_account,a.id);
  const eventCount=f.store.get().events.length;
  assert.equal((await f.request('/api/route-maintenance',{token:a.token,body:{command:{action:'create',cycle:'2026',to:'jp',declaredCount:20}}})).status,200);
  assert.equal(f.store.get().routes.at(-1).from,'yg');assert.equal(f.store.get().events.length,eventCount);
  assert.equal((await f.request('/api/route-maintenance',{token:a.token,body:{command:{action:'updateCount',cycle:'2026',route:'R5',declaredCount:10}}})).status,409);
});
test('B1: failed writes redact errors and freeze further writes',async t=>{
  const f=await fixture(t),a=f.account(),p=await preview(f,a);f.failSave();
  const r=await f.request('/api/action',{token:a.token,body:payload(p)});assert.equal(r.status,500);assert.equal(r.raw.includes('SECRET_DISK_PATH'),false);
  assert.equal((await f.request('/api/action',{token:a.token,body:payload(p)})).status,503);
  assert.equal((await f.request('/api/state')).status,200);assert.equal(f.store.get().events.length,0);
});
test('B1: Origin, HTTPS trusted proxy and secure cookie boundaries',async t=>{
  const f=await fixture(t,{secure:true}),a=f.account();
  assert.equal((await f.request('/api/preview',{token:a.token,body:{command:command()},headers:{Origin:'https://evil.invalid'}})).status,403);
  assert.equal((await f.request('/api/state',{headers:{'X-Forwarded-Proto':'http'}})).status,403);
  f.config.proxies.clear();assert.equal((await f.request('/api/state')).status,403);f.config.proxies.add('127.0.0.1');
  const logged=await f.request('/api/auth/login',{body:{username:'u'+a.id,password:'B1 synthetic fixture password!'}});
  assert.equal(logged.status,200);assert.match(logged.headers.get('set-cookie'),/Secure/);assert.match(logged.headers.get('set-cookie'),/HttpOnly/);
});
test('B1: startup refuses missing files and simulation; file load is read-only',async t=>{
  const f=await fixture(t),env={PUBLIC_ORIGIN:'https://test.invalid',NODE_ENV:'production',AUTH_DB_PATH:f.db,LOGISTICS_STATE_PATH:f.file};
  assert.equal(applicationConfig(env).port,5173);
  for(const changes of [{AUTH_DB_PATH:path.join(f.dir,'missing.sqlite')},{LOGISTICS_STATE_PATH:path.join(f.dir,'missing.json')},{DEV_SIMULATION:'true'},{PUBLIC_ORIGIN:'http://127.0.0.1',AUTH_ALLOW_HTTP:'true'}])assert.throws(()=>applicationConfig({...env,...changes}));
  const before=fs.readFileSync(f.file);loadStore(f.file);assert.deepEqual(fs.readFileSync(f.file),before);
  assert.equal(fs.existsSync(path.join(f.dir,'missing.sqlite')),false);
  const empty=path.join(f.dir,'empty.sqlite');fs.writeFileSync(empty,'');assert.throws(()=>new AuthStorage(empty,{existingOnly:true}));assert.equal(fs.statSync(empty).size,0);
  const opened=new AuthStorage(f.db,{existingOnly:true});assert.deepEqual(opened.diagnostics().versions,[1]);opened.close();
});

test('B1: whitelisted timelines and dashboards preserve six stages, same-district folding and multiple batches',()=>{
  const s=synthetic();
  const compare=()=>{
    const original=publicState(s),safe=publicView(s);
    for(const r of s.routes)assert.deepEqual(safe.projections[r.id],original.projections[r.id].map(v=>({batch:v.batch,steps:v.steps.map(x=>({school:x.school,label:x.label,done:x.done,source:x.source,date:x.date,inferenceReason:x.inferenceReason}))})));
    for(const school of s.schools)assert.deepEqual(workbenchView(s,school.id).dashboard,deriveSchoolDashboard(original,school.id));
  };
  compare();
  for(const [index,actor] of [[0,'yg'],[1,'kj'],[2,'kj'],[3,'zg'],[4,'zg'],[5,'wy']]){
    apply(s,{action:'fact',cycle:s.cycle,scope:'route',route:'R1',index,kind:index%2?'receive':'send',batch:'首批',occurred_at:'2026-09-18',requestId:randomUUID()},actor);compare();
  }
  apply(s,{action:'fact',cycle:s.cycle,scope:'route',route:'R4',index:1,kind:'receive',batch:'首批',occurred_at:'2026-09-18',requestId:randomUUID()},'kj');compare();
  assert.equal(publicView(s).projections.R4[0].steps.at(-1).source,'系统推断');
  apply(s,{action:'fact',cycle:s.cycle,scope:'route',route:'R1',index:0,kind:'send',batch:'补寄第二批',occurred_at:'2026-09-18',requestId:randomUUID()},'yg');compare();
  apply(s,{action:'retract',target:s.events.at(-1).id},'yg');compare();
});

test('B1: cannot force foreign/ineligible candidates or exclude unseen routes',async t=>{
  const f=await fixture(t),a=f.account(),p=await preview(f,a);
  for(const extra of [{forceInclude:['R5'],overrideConfirmed:true},{exclude:['R5']},{forceInclude:['R1'],overrideConfirmed:true}])assert.equal((await f.request('/api/action',{token:a.token,body:payload(p,command(),extra)})).status,409);
  assert.equal(f.store.get().events.length,0);
});
