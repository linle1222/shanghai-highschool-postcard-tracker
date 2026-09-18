import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {seed,publicState} from '../lib/engine.mjs';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {AuthService} from '../lib/auth/service.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
const app=fileURLToPath(new URL('../',import.meta.url));
const root=process.env.SHHS_ACCEPTANCE_ROOT;
let server;
const secret=()=>randomBytes(24).toString('base64url');
async function port(){const socket=net.createServer();await new Promise((resolve,reject)=>socket.once('error',reject).listen(0,'127.0.0.1',resolve));const p=socket.address().port;await new Promise(resolve=>socket.close(resolve));return p;}
async function stop(){
  if(!server)return;const child=server;server=null;
  if(child.exitCode!==null||child.signalCode!==null)return;
  await new Promise(resolve=>{const timer=setTimeout(()=>child.kill('SIGKILL'),5000);child.once('exit',()=>{clearTimeout(timer);resolve();});child.kill('SIGTERM');});
}
async function start(extra,{failure=false}={}){
  const p=await port();
  const env={...process.env,AUTH_PORT:String(p),AUTH_DB_PATH:path.join(root,'auth','smoke.sqlite'),PUBLIC_ORIGIN:`http://127.0.0.1:${p}`,NODE_ENV:'development',AUTH_ALLOW_HTTP:'true',TRUSTED_PROXY_IPS:'',DEV_SIMULATION:'false',...extra};
  server=spawn(process.execPath,['scripts/serve-auth.mjs'],{cwd:app,env,stdio:['ignore','pipe','pipe']});
  const child=server;let output='';
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Service startup timeout')),15000);
    const finish=error=>{clearTimeout(timer);error?reject(error):resolve();};
    child.stdout.on('data',b=>{output+=b;if(output.includes('Phase A auth-only server:'))finish(failure?Error('Unsafe production HTTP configuration was accepted'):null);});
    child.stderr.on('data',b=>{output+=b;});
    child.once('error',finish);
    child.once('exit',code=>finish(failure&&code!==0?null:Error(`Service exited during smoke: ${code}; ${output}`)));
  });
  return {url:`http://127.0.0.1:${p}`,origin:env.PUBLIC_ORIGIN};
}
async function request(base,url,{body,cookie,headers={}}={}){
  // Explicit Host is required to emulate a reverse proxy. Fetch implementations
  // can override Host, so use Node's HTTP client for this transport-level test.
  return new Promise((resolve,reject)=>{
    const req=http.request(base.url+url,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'Content-Type':'application/json',Origin:base.origin}),...(cookie?{Cookie:cookie}:{}),...headers}},res=>{
      let text='';res.setEncoding('utf8');res.on('data',part=>{text+=part;});res.on('error',reject);
      res.on('end',()=>{let data;try{data=JSON.parse(text);}catch{data=text;}resolve({status:res.statusCode,data,cookie:res.headers['set-cookie']?.[0],headers:res.headers});});
    });
    req.setTimeout(10000,()=>req.destroy(Error('Smoke HTTP timeout')));req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
  });
}
const cookie=result=>{assert.ok(result.cookie,'Expected Session cookie');return result.cookie.split(';')[0];};
try{
  if(!root||!path.basename(root).startsWith('shhs-auth-accept-')||path.resolve(app)!==path.join(path.resolve(root),'app')||fs.realpathSync(root)!==path.resolve(root))throw Error('Smoke requires its own isolated acceptance app directory');
  if(fs.existsSync(path.join(app,'data')))throw Error('Refusing to run against any pre-existing data directory');
  fs.mkdirSync(path.join(root,'auth'),{recursive:true,mode:0o700});
  if(fs.existsSync(path.join(root,'auth','smoke.sqlite')))throw Error('Refusing to open an existing auth database');
  // Reuse the real code fixture structure, never a production JSON file.
  const fixture=seed();fixture.schools.forEach((s,i)=>{s.name=`合成验收学校${i+1}`;});
  fixture.routes=[];fixture.events=[];fixture.attempts=[];
  assert.deepEqual(publicState(fixture).projections,{});
  fs.mkdirSync(path.join(app,'data'));const stateText=JSON.stringify(fixture);
  fs.writeFileSync(path.join(app,'data','state.json'),stateText,{flag:'wx',mode:0o600});
  const storage=new AuthStorage(path.join(root,'auth','smoke.sqlite'));
  let admin;
  try{admin=await new AuthService(storage,await createPasswordHasher(),{schools:()=>fixture.schools}).bootstrap('smoke-admin');}finally{storage.close();}
  const base=await start({});
  const page=await request(base,'/login');assert.equal(page.status,200);assert.match(page.data,/auth-root/);
  const assets=[...page.data.matchAll(/(?:src|href)="(\/assets\/[^" ]+)"/g)].map(m=>m[1]);assert.ok(assets.length>=2);
  for(const asset of assets)assert.equal((await request(base,asset)).status,200,'Built asset unavailable');
  assert.equal((await request(base,'/api/auth/me')).data.account,null);
  assert.equal((await request(base,'/api/auth/admin/accounts')).status,401);
  const logged=await request(base,'/api/auth/login',{body:{username:'smoke-admin',password:admin.temporary_password}});
  assert.equal(logged.status,200);assert.match(logged.cookie,/HttpOnly/);assert.match(logged.cookie,/SameSite=Lax/);assert.doesNotMatch(logged.cookie,/; Secure/);
  let token=cookie(logged);
  assert.equal((await request(base,'/api/auth/admin/accounts',{cookie:token})).status,403);
  const password=secret();const changed=await request(base,'/api/auth/change-password',{cookie:token,body:{current_password:admin.temporary_password,new_password:password}});
  assert.equal(changed.status,200);const old=token;token=cookie(changed);
  assert.equal((await request(base,'/api/auth/me',{cookie:old})).data.account,null);
  const schools=await request(base,'/api/auth/admin/schools',{cookie:token});assert.equal(schools.status,200);assert.equal(schools.data.schools[0].name,'合成验收学校1');
  const created=await request(base,'/api/auth/admin/accounts',{cookie:token,body:{username:'Smoke.School-1',school_id:fixture.schools[0].id}});
  assert.equal(created.status,201);assert.equal(created.data.account.username,'smoke.school-1');
  const schoolLogin=await request(base,'/api/auth/login',{body:{username:'SMOKE.SCHOOL-1',password:created.data.temporary_password}});assert.equal(schoolLogin.status,200);
  const schoolChanged=await request(base,'/api/auth/change-password',{cookie:cookie(schoolLogin),body:{current_password:created.data.temporary_password,new_password:secret()}});assert.equal(schoolChanged.status,200);
  const schoolCookie=cookie(schoolChanged);
  assert.equal((await request(base,'/api/auth/admin/accounts',{cookie:schoolCookie})).status,403);
  assert.equal((await request(base,'/api/auth/logout',{cookie:schoolCookie,body:{}})).status,200);
  assert.equal((await request(base,'/api/auth/me',{cookie:schoolCookie})).data.account,null);
  assert.equal((await request(base,'/api/auth/logout',{cookie:token,body:{},headers:{Origin:'https://invalid.example'}})).status,403);
  assert.equal((await request(base,'/api/state')).status,404);
  assert.equal((await request(base,'/data/state.json')).status,404);
  await stop();console.log('SMOKE PASS: isolated development HTTP login, forced change, school permissions, logout, assets, Origin');

  await start({NODE_ENV:'production',AUTH_ALLOW_HTTP:'true'},{failure:true});await stop();
  console.log('SMOKE PASS: production rejects HTTP even with AUTH_ALLOW_HTTP=true');
  const secure=await start({NODE_ENV:'production',AUTH_ALLOW_HTTP:'false',PUBLIC_ORIGIN:'https://auth-acceptance.invalid',TRUSTED_PROXY_IPS:'127.0.0.1'});
  const proxy={Host:'auth-acceptance.invalid','X-Forwarded-Proto':'https','X-Forwarded-For':'192.0.2.1'};
  const secureLogin=await request(secure,'/api/auth/login',{headers:proxy,body:{username:'smoke-admin',password}});
  assert.equal(secureLogin.status,200);assert.match(secureLogin.cookie,/^__Host-shhs_session=/);assert.match(secureLogin.cookie,/; Secure/);assert.match(secureLogin.cookie,/; HttpOnly/);assert.match(secureLogin.cookie,/; Path=\//);assert.doesNotMatch(secureLogin.cookie,/Domain=/);
  assert.equal((await request(secure,'/api/auth/logout',{headers:{...proxy,Origin:'https://invalid.example'},body:{},cookie:cookie(secureLogin)})).status,403);
  assert.equal((await request(secure,'/api/auth/me',{headers:{Host:proxy.Host}})).status,403);
  assert.equal((await request(secure,'/api/auth/logout',{headers:proxy,body:{},cookie:cookie(secureLogin)})).status,200);
  assert.equal(fs.readFileSync(path.join(app,'data','state.json'),'utf8'),stateText);
  console.log('SMOKE PASS: production proxy contract, Secure/HttpOnly/host-only Cookie, exact Origin; not an actual TLS/Nginx test');
}catch(e){console.error('SMOKE FAILED:',e.message);process.exitCode=1;}
finally{await stop();}
