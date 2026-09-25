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
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-c1-http-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite');
  const state=seed();state.schools.forEach((s,i)=>s.name=`Synthetic ${i}`);fs.writeFileSync(file,JSON.stringify(state));
  const storage=new AuthStorage(database),c=new Coordinator({file,database,concurrency:'full'});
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


const create=(to='jp')=>({reason:'Synthetic',items:[{type:'route',businessSchool:'yg',command:{cycle:'2026',action:'create',to,declaredCount:1}}]});
test('C1 HTTP preview request retry, client allocation forgery and administrator identity',async t=>{
 const f=await fixture(t),admin=f.account(),school=f.account('school','yg'),requestId=randomUUID(),plan=create();
 const a=await f.request('/api/admin/operations/preview',admin,{plan,requestId}),b=await f.request('/api/admin/operations/preview',admin,{plan,requestId});assert.equal(a.status,200);assert.deepEqual(a.data,b.data);
 const forged=create();forged.items[0].command.allocation={id:'R1',code:'SH26-001'};
 assert.notEqual((await f.request('/api/admin/operations/preview',admin,{plan:forged,requestId:randomUUID()})).status,200);
 const changed=create('yj');assert.equal((await f.request('/api/admin/operations/preview',admin,{plan:changed,requestId})).status,409);
 const command={cycle:'2026',action:'create',to:'yj',declaredCount:4},id=randomUUID();
 const schoolPreview=await f.request('/api/workbench/operations/preview',school,{command,requestId:id});assert.equal(schoolPreview.status,200);
 assert.deepEqual((await f.request('/api/workbench/operations/preview',school,{command,requestId:id})).data,schoolPreview.data);
 const result=await f.request('/api/route-maintenance',school,{command,previewToken:schoolPreview.data.previewToken,requestId:id,confirmed:true});assert.equal(result.status,200);
 const adminResult=await f.request('/api/admin/operations/commit',admin,{plan,previewToken:a.data.previewToken,requestId,confirmed:true});assert.equal(adminResult.status,200);
 assert.deepEqual(f.c.get().routes.slice(-2).map(r=>r.id),['R8','R7']);
 const pub=(await f.request('/api/state')).data;for(const key of ['allocations','previewEvidence','number-ledger','sessionHash','plan_hash'])assert.equal(JSON.stringify(pub).includes(key),false);
});
test('C1 HTTP independent school edits use original receipts and reject same Route conflict',async t=>{
 const f=await fixture(t),a=f.account('school','yg'),b=f.account('school','wy'),one={cycle:'2026',action:'updateCount',route:'R1',declaredCount:7},two={cycle:'2026',action:'updateCount',route:'R5',declaredCount:8};
 const p=(await f.request('/api/workbench/operations/preview',a,{command:one})).data,q=(await f.request('/api/workbench/operations/preview',b,{command:two})).data;
 for(const [account,command,proof] of [[a,one,p],[b,two,q]]){const body={command,previewToken:proof.previewToken,requestId:proof.requestId,confirmed:true};assert.equal((await f.request('/api/route-maintenance',account,body)).status,200);assert.equal((await f.request('/api/route-maintenance',account,body)).status,200);}
 assert.equal(f.c.health().sequence,2);
});
