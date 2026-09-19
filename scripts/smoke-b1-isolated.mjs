// Real B1 entrypoint, temporary synthetic fixtures only. Never opens project data/.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
import {seed} from '../lib/engine.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b1-smoke-'));
let child,storage;
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await new Promise(r=>child.once('exit',r));}child=null;}
try{
  const file=path.join(dir,'state.json'),db=path.join(dir,'auth.sqlite'),s=seed();
  s.schools.forEach((x,i)=>{x.name=`隔离合成学校 ${i+1}`;});fs.writeFileSync(file,JSON.stringify(s));
  storage=new AuthStorage(db);const passwords=await createPasswordHasher(),password='B1 smoke synthetic password!',hash=await passwords.hash(password),id=randomUUID();
  storage.createAccount({id,username:'synthetic-school',password_hash:hash,school_id:'yg',role:'school',created_at:Date.now()});storage.setPassword(id,hash,false,Date.now());storage.close();storage=null;
  const probe=http.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  const origin=`http://127.0.0.1:${port}`;
  const env={...process.env,NODE_ENV:'test',PUBLIC_ORIGIN:origin,AUTH_ALLOW_HTTP:'true',DEV_SIMULATION:'false',TRUSTED_PROXY_IPS:'',PORT:String(port),AUTH_DB_PATH:db,LOGISTICS_STATE_PATH:file};
  child=spawn(process.execPath,['server.mjs'],{cwd:root,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('B1 regression startup timeout')),15000);child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);reject(Error(`B1 regression exited before ready: ${code}`));});child.stdout.on('data',chunk=>{if(/SHHS Post B[12]:/.test(String(chunk))){clearTimeout(timer);resolve();}});});
  let cookie='';
  async function request(url,body){const response=await fetch(origin+url,{redirect:'manual',headers:{Cookie:cookie,...(body?{Origin:origin,'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});return response;}
  const initial=fs.readFileSync(file);
  const html=await (await request('/')).text();assert.match(html,/<div id="root"/);
  const assets=[...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map(m=>m[1]);assert.ok(assets.length);
  for(const asset of assets){const response=await request(asset);assert.equal(response.status,200);assert.equal(response.headers.get('x-content-type-options'),'nosniff');}
  for(const url of ['/data/state.json','/data/auth.sqlite','/src/main.jsx','/server.mjs','/@fs/','/api/reset'])assert.equal((await request(url)).status,404,url);
  assert.equal((await request('/api/workbench/state')).status,401);assert.deepEqual(fs.readFileSync(file),initial);
  const login=await request('/api/auth/login',{username:'synthetic-school',password});assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];assert.match(login.headers.get('set-cookie'),/HttpOnly/);
  assert.equal((await request('/api/workbench/state')).status,200);
  const command={action:'fact',cycle:s.cycle,batch:'首批',occurred_at:'2026-09-18',fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'};
  const p=await (await request('/api/preview',{command})).json();assert.ok(p.previewToken);
  const body={command:{...command,exclude:[],forceInclude:[],overrideConfirmed:false},previewToken:p.previewToken,requestId:p.requestId};
  assert.equal((await request('/api/action',body)).status,200);assert.equal((await request('/api/action',body)).status,200);
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(saved.events.length,1);assert.equal(saved.events[0].actor_account,id);
  const publicData=await (await request('/api/state')).json();assert.equal(publicData.events,undefined);assert.equal(publicData.projections.R1[0].steps[0].done,true);
  await request('/api/auth/logout',{});assert.equal((await request('/api/workbench/state')).status,401);
  await stop();
  child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...env,NODE_ENV:'production',PUBLIC_ORIGIN:'https://test.invalid',AUTH_ALLOW_HTTP:'false',AUTH_DB_PATH:path.join(dir,'missing.sqlite')},stdio:'ignore',windowsHide:true});
  const code=await new Promise((r,j)=>{child.once('error',j);child.once('exit',r);});assert.notEqual(code,0);assert.equal(fs.existsSync(path.join(dir,'missing.sqlite')),false);
  console.log('B1 isolated runtime smoke: PASS (synthetic HTTP process only; no production HTTPS certification)');
}finally{
  await stop();storage?.close();
  assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('shhs-b1-smoke-'));
  fs.rmSync(dir,{recursive:true,force:true});console.log('B1 temporary fixtures cleaned');
}
