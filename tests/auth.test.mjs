import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {createPasswordHasher,validateNewPassword} from '../lib/auth/passwords.mjs';
import {AuthService,normalizeUsername} from '../lib/auth/service.mjs';
import {hashToken,readSessionCookie,sessionCookie,sessionToken} from '../lib/auth/sessions.mjs';
import {authConfig} from '../lib/auth/config.mjs';
import {requestContext,checkPostOrigin} from '../lib/auth/request-security.mjs';
import {WindowLimiter} from '../lib/auth/rate-limit.mjs';
import {createAuthHandler} from '../lib/auth/http.mjs';

const initial='Fixture initial password 2026!',changed='Changed fixture password 2026!';
let passwords,initialHash;
before(async()=>{passwords=await createPasswordHasher();initialHash=await passwords.hash(initial);});
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-auth-test-')),file=path.join(dir,'auth.sqlite');
  const storage=new AuthStorage(file);let now=1800000000000;
  const schools=()=>[{id:'school-a',name:'测试学校甲'},{id:'school-b',name:'测试学校乙'}];
  const service=new AuthService(storage,passwords,{schools,now:()=>now});
  t.after(()=>{storage.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const add=(id,role='school')=>storage.createAccount({id,username:id,password_hash:initialHash,school_id:role==='school'?'school-a':null,role,created_at:now});
  const ready=id=>{storage.setPassword(id,initialHash,false,now);const token=sessionToken();const a=storage.accountById(id);storage.addSession(hashToken(token),id,a.credential_version,now,now+7*86400000);return token;};
  return {dir,file,storage,service,add,ready,advance:ms=>{now+=ms;}};
}
async function httpFixture(t,f){
  const config=authConfig({PUBLIC_ORIGIN:'http://127.0.0.1',AUTH_ALLOW_HTTP:'true'});
  const server=http.createServer(createAuthHandler(f.service,config));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;config.origin=origin;config.host=new URL(origin).host;
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const request=async(url,{method='GET',body,token,headers={}}={})=>{
    const response=await fetch(origin+url,{method,redirect:'manual',headers:{...(method==='POST'?{'Content-Type':'application/json',Origin:origin}:{}),...(token?{Cookie:'shhs_dev_session='+token}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}
    return {status:response.status,headers:response.headers,data};
  };
  return {request,origin};
}

test('auth storage: WAL, foreign keys, STRICT constraints and repeat migration preserve accounts',t=>{
  const f=fixture(t);f.add('test-account');
  assert.deepEqual(f.storage.diagnostics().versions,[1]);assert.equal(f.storage.diagnostics().journalMode,'wal');assert.equal(f.storage.diagnostics().foreignKeys,1);
  const other=new AuthStorage(f.file);
  try{assert.equal(other.accountById('test-account').username,'test-account');assert.deepEqual(other.diagnostics().versions,[1]);}finally{other.close();}
  assert.throws(()=>f.add('test-account'));
  assert.throws(()=>f.storage.createAccount({id:'bad',username:'bad',password_hash:initialHash,school_id:null,role:'school',created_at:0}));
  assert.throws(()=>f.storage.addSession('a'.repeat(64),'missing',1,0,1));
});

test('auth transaction rollback preserves both accounts and audit',t=>{
  const f=fixture(t);
  assert.throws(()=>f.storage.transaction(()=>{f.add('rolled-back');f.storage.audit('account_create','rolled-back',null,0);throw Error('rollback');}));
  assert.equal(f.storage.accountById('rolled-back'),null);assert.equal(f.storage.auditRecords().length,0);
});

test('password hashes use unique salts, fixed scrypt cost, and accept password managers',async()=>{
  const hash=await passwords.hash(initial);assert.notEqual(hash,initialHash);assert.match(hash,/^scrypt\$131072\$8\$1\$/);
  assert.equal(await passwords.verify(initial,hash),true);assert.equal(await passwords.verify('wrong',hash),false);
  validateNewPassword('a'.repeat(12));validateNewPassword('密'.repeat(128));
  assert.throws(()=>validateNewPassword('a'.repeat(11)));assert.throws(()=>validateNewPassword('a'.repeat(129)));
  assert.equal(await passwords.verify(initial,'invalid-format'),false);
});

test('correct login produces a hashed expiring session and forces password change',async t=>{
  const f=fixture(t);f.add('login-user');const login=await f.service.login('LOGIN-USER',initial);
  assert.equal(login.account.must_change_password,true);assert.equal(f.service.me(login.token).id,'login-user');
  assert.throws(()=>f.service.requireSession(login.token),e=>e.code==='PASSWORD_CHANGE_REQUIRED');
  const diagnostics=f.storage.diagnostics();assert.ok(diagnostics.sessionColumns.includes('token_hash'));assert.ok(!diagnostics.sessionColumns.includes('token'));
  assert.equal(JSON.stringify(diagnostics).includes(login.token),false);assert.equal(diagnostics.sessions[0].token_hash,hashToken(login.token));
  assert.equal(JSON.stringify(login.account).includes(initialHash),false);assert.notEqual(f.storage.accountById('login-user').password_hash,initial);
});

test('username validates raw ASCII before normalization without changing legal accounts',async t=>{
  for(const value of [null,42,'ab','a'.repeat(65),' abc','abc ','abc\n','abc\r','a\tb','ab\0c','a b','Kelvin','Ａbc','école','用户名','İabc','abc\u200b','.abc','_abc','-abc'])assert.equal(normalizeUsername(value),null,JSON.stringify(value));
  for(const value of ['AbC','School.A-1_x','0aa','a'.repeat(64)])assert.equal(normalizeUsername(value),value.toLowerCase());
  const f=fixture(t);f.add('existing-user');
  const before=f.storage.accountById('existing-user');
  const result=await f.service.login('EXISTING-USER',initial);
  assert.equal(result.account.username,'existing-user');
  assert.equal(f.storage.accountById('existing-user').password_hash,before.password_hash);
  f.add('admin','organizer_admin');const admin=f.ready('admin');
  for(const username of [' bad-name','Kelvin','bad-name\n'])await assert.rejects(f.service.createSchoolAccount(admin,{username,school_id:'school-a'}),e=>e.status===400);
  await assert.rejects(f.service.login(' existing-user',initial),e=>e.code==='INVALID_CREDENTIALS');
});

test('shared hasher allows two concurrent jobs and rejects a third globally for its service instance',async()=>{
  const first=passwords.verify(initial,initialHash),second=passwords.verify(initial,initialHash);
  await assert.rejects(passwords.hash(initial),e=>e.code==='HASH_BUSY');
  assert.deepEqual(await Promise.all([first,second]),[true,true]);
  assert.equal(await passwords.verify(initial,initialHash),true);
});

test('wrong password, unknown username and disabled account return the same error',async t=>{
  const f=fixture(t);f.add('login-user');f.add('disabled-user');f.storage.setEnabled('disabled-user',false,1);
  const errors=[];
  for(const [u,p] of [['login-user','wrong'],['missing-user',initial],['disabled-user',initial]]){
    try{await f.service.login(u,p);assert.fail('must reject');}catch(e){errors.push({status:e.status,code:e.code,message:e.message});}
  }
  assert.deepEqual(errors[0],errors[1]);assert.deepEqual(errors[1],errors[2]);assert.equal(errors[0].status,401);
  const audit=f.storage.auditRecords();assert.equal(audit.length,3);assert.ok(audit.every(e=>e.action==='login_failure'));
});

test('first change and regular change revoke all old sessions and reject unchanged or wrong passwords',async t=>{
  const f=fixture(t);f.add('change-user');const first=await f.service.login('change-user',initial),second=await f.service.login('change-user',initial);
  await assert.rejects(()=>f.service.changePassword(first.token,'wrong',changed),e=>e.code==='CURRENT_PASSWORD_INVALID');
  await assert.rejects(()=>f.service.changePassword(first.token,initial,initial),e=>e.status===400);
  const result=await f.service.changePassword(first.token,initial,changed);
  assert.equal(result.account.must_change_password,false);assert.ok(result.account.password_changed_at);
  assert.equal(f.service.me(first.token),null);assert.equal(f.service.me(second.token),null);assert.ok(f.service.requireSession(result.token));
  await assert.rejects(()=>f.service.login('change-user',initial),e=>e.code==='INVALID_CREDENTIALS');
  const again=await f.service.changePassword(result.token,changed,initial);
  assert.equal(f.service.me(result.token),null);assert.ok(f.service.me(again.token));
  assert.ok(f.storage.auditRecords().some(e=>e.action==='first_password_change'));assert.ok(f.storage.auditRecords().some(e=>e.action==='password_change'));
});

test('logout revokes only the current session and absolute expiry is enforced',async t=>{
  const f=fixture(t);f.add('session-user');const a=await f.service.login('session-user',initial),b=await f.service.login('session-user',initial);
  f.service.logout(a.token);assert.equal(f.service.me(a.token),null);assert.ok(f.service.me(b.token));
  f.advance(7*86400000);assert.equal(f.service.me(b.token),null);
});

test('admins create multiple accounts per school and temporary passwords are not stored in audit',async t=>{
  const f=fixture(t);f.add('organizer','organizer_admin');const admin=f.ready('organizer');
  const a=await f.service.createSchoolAccount(admin,{username:'school-a-01',school_id:'school-a'});
  const b=await f.service.createSchoolAccount(admin,{username:'school-a-02',school_id:'school-a'});
  assert.notEqual(a.account.id,b.account.id);assert.equal(a.temporary_password.length,32);assert.notEqual(a.temporary_password,b.temporary_password);
  assert.equal(f.service.listAccounts(admin,{school_id:'school-a'}).total,2);
  assert.equal(f.service.listAccounts(admin,{school_id:'school-b'}).total,0);
  const raw=f.storage.accountById(a.account.id);assert.notEqual(raw.password_hash,a.temporary_password);
  assert.equal(await passwords.verify(a.temporary_password,raw.password_hash),true);
  const audit=JSON.stringify(f.storage.auditRecords());assert.ok(!audit.includes(a.temporary_password));assert.ok(!audit.includes(raw.password_hash));assert.ok(!audit.includes(admin));
  await assert.rejects(()=>f.service.createSchoolAccount(admin,{username:'SCHOOL-A-01',school_id:'school-a'}),e=>e.code==='USERNAME_EXISTS');
  await assert.rejects(()=>f.service.createSchoolAccount(admin,{username:'school-a-03',school_id:'not-in-list'}),e=>e.status===400);
});

test('disable, re-enable and reset never revive old sessions',async t=>{
  const f=fixture(t);f.add('organizer','organizer_admin');f.add('school-user');const admin=f.ready('organizer'),a=f.ready('school-user'),b=f.ready('school-user');
  f.service.setEnabled(admin,'school-user',false);assert.equal(f.service.me(a),null);assert.equal(f.service.me(b),null);
  f.service.setEnabled(admin,'school-user',true);assert.equal(f.service.me(a),null);
  const fresh=await f.service.login('school-user',initial),reset=await f.service.resetPassword(admin,'school-user');
  assert.equal(f.service.me(fresh.token),null);assert.equal(reset.account.must_change_password,true);
  await assert.rejects(()=>f.service.login('school-user',initial),e=>e.status===401);
  assert.equal((await f.service.login('school-user',reset.temporary_password)).account.must_change_password,true);
  assert.ok(f.storage.auditRecords().some(e=>e.action==='password_reset'&&e.performed_by==='organizer'));
});

test('school accounts cannot use admin service methods or change their school identity',async t=>{
  const f=fixture(t);f.add('school-user');const token=f.ready('school-user');
  assert.throws(()=>f.service.listAccounts(token),e=>e.status===403);
  assert.throws(()=>f.service.schoolOptions(token),e=>e.status===403);
  await assert.rejects(()=>f.service.createSchoolAccount(token,{username:'impostor',school_id:'school-b'}),e=>e.status===403);
  assert.throws(()=>f.service.setEnabled(token,'school-user',false),e=>e.status===403);
  await assert.rejects(()=>f.service.resetPassword(token,'school-user'),e=>e.status===403);
  assert.equal(f.service.me(token).school_id,'school-a');
});

test('bootstrap is explicit, initially restricted, and refuses any second admin',async t=>{
  const f=fixture(t);const result=await f.service.bootstrap('first-admin');
  assert.equal(result.account.role,'organizer_admin');assert.equal(result.account.school_id,null);assert.equal(result.account.must_change_password,true);
  await assert.rejects(()=>f.service.bootstrap('second-admin'),e=>e.code==='ADMIN_EXISTS');
});

test('a concurrent disable cannot turn an already-running password check into a session',async t=>{
  const f=fixture(t);f.add('race-user');let resume,started;
  const gate=new Promise(resolve=>{resume=resolve;}),entered=new Promise(resolve=>{started=resolve;});
  const delayed={hash:passwords.hash,verify:async(p,h)=>{const ok=await passwords.verify(p,h);started();await gate;return ok;}};
  const service=new AuthService(f.storage,delayed,{now:f.service.now});
  const login=service.login('race-user',initial);await entered;
  f.storage.setEnabled('race-user',false,f.service.now());resume();
  await assert.rejects(()=>login,e=>e.status===401);assert.equal(f.storage.diagnostics().sessions.length,0);
});

test('concurrent reset invalidates in-flight password change and preserves reset credentials',async t=>{
  const f=fixture(t);f.add('organizer','organizer_admin');f.add('race-user');const admin=f.ready('organizer'),token=f.ready('race-user');
  let release,entered;const gate=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{entered=resolve;});
  const delayed={verify:passwords.verify,hash:async p=>{const h=await passwords.hash(p);entered();await gate;return h;}};
  const service=new AuthService(f.storage,delayed,{now:f.service.now});
  const changing=service.changePassword(token,initial,changed);await ready;
  const reset=await f.service.resetPassword(admin,'race-user');release();
  await assert.rejects(()=>changing,e=>e.status===401);
  assert.equal(await passwords.verify(reset.temporary_password,f.storage.accountById('race-user').password_hash),true);
});

test('backup includes committed WAL data, refuses overwrite, and restore can revoke all sessions',async t=>{
  const f=fixture(t);f.add('backup-user');const token=f.ready('backup-user'),target=path.join(f.dir,'snapshot.sqlite');
  await f.storage.backupTo(target);await assert.rejects(()=>f.storage.backupTo(target),e=>e.code==='BACKUP_EXISTS');
  const restored=new AuthStorage(target);
  try{assert.equal(restored.accountById('backup-user').id,'backup-user');assert.ok(restored.session(hashToken(token),f.service.now()));assert.equal(restored.revokeAllSessions(f.service.now()),1);assert.equal(restored.session(hashToken(token),f.service.now()),null);assert.equal(restored.diagnostics().integrity,'ok');}finally{restored.close();}
});

test('cookie security and token parser reject ambiguous or invalid session values',()=>{
  const token=sessionToken(),cookie=sessionCookie(token,true,604800);
  for(const marker of ['__Host-shhs_session=','HttpOnly','Secure','SameSite=Lax','Path=/','Max-Age=604800'])assert.ok(cookie.includes(marker));
  assert.ok(!cookie.includes('Domain='));assert.match(sessionCookie(null,true,0),/Max-Age=0/);
  assert.equal(readSessionCookie('__Host-shhs_session='+token,true),token);
  assert.equal(readSessionCookie(`__Host-shhs_session=${token}; __Host-shhs_session=${token}`,true),null);
  assert.equal(readSessionCookie('shhs_dev_session='+token,true),null);
});

test('HTTPS configuration fails closed, validates host, and trusts only explicit proxy IPs',()=>{
  assert.throws(()=>authConfig({}));assert.throws(()=>authConfig({PUBLIC_ORIGIN:'http://site.example',AUTH_ALLOW_HTTP:'true'}));
  assert.throws(()=>authConfig({PUBLIC_ORIGIN:'http://localhost',AUTH_ALLOW_HTTP:'true',NODE_ENV:'production'}));
  assert.throws(()=>authConfig({PUBLIC_ORIGIN:'https://site.example',TRUSTED_PROXY_IPS:'*'}));
  const config=authConfig({PUBLIC_ORIGIN:'https://site.example',TRUSTED_PROXY_IPS:'127.0.0.1'});
  const req={headers:{host:'site.example','x-forwarded-proto':'https','x-forwarded-for':'203.0.113.7'},socket:{remoteAddress:'127.0.0.1'}};
  assert.equal(requestContext(req,config).ip,'203.0.113.7');
  assert.throws(()=>requestContext({...req,socket:{remoteAddress:'203.0.113.9'}},config),e=>e.status===403);
  assert.throws(()=>requestContext({...req,headers:{...req.headers,'x-forwarded-proto':'https,http'}},config));
  assert.throws(()=>requestContext({...req,headers:{...req.headers,'x-forwarded-for':'203.0.113.7,127.0.0.1'}},config));
  assert.throws(()=>requestContext({...req,headers:{...req.headers,host:'evil.example'}},config));
  assert.equal(requestContext({...req,socket:{remoteAddress:'203.0.113.9',encrypted:true}},config).ip,'203.0.113.9');
  for(const origin of [undefined,'null','https://evil.example','https://site.example/'])assert.throws(()=>checkPostOrigin({headers:{origin,'content-type':'application/json'}},config));
  checkPostOrigin({headers:{origin:config.origin,'content-type':'application/json'}},config);
});

test('rate limits are bounded and recover after the time window',()=>{
  let now=0;const limiter=new WindowLimiter({now:()=>now,windowMs:1000,maxKeys:1});
  limiter.consume('one',2);limiter.consume('one',2);assert.throws(()=>limiter.consume('one',2),e=>e.status===429&&e.retryAfter===1);
  assert.throws(()=>limiter.consume('two',2),e=>e.status===429);now=1000;limiter.consume('two',2);
});

test('HTTP: anonymous me/login, forced-change allowlist, cookie rotation and logout',async t=>{
  const f=fixture(t);f.add('http-user');const {request}=await httpFixture(t,f);
  assert.equal((await request('/api/auth/me')).data.account,null);
  assert.equal((await request('/account')).headers.get('location'),'/login');
  const login=await request('/api/auth/login',{method:'POST',body:{username:'http-user',password:initial}});
  assert.equal(login.status,200);const token=readSessionCookie(login.headers.get('set-cookie'),false);
  assert.equal((await request('/api/auth/admin/accounts',{token})).data.code,'PASSWORD_CHANGE_REQUIRED');
  assert.equal((await request('/account',{token})).headers.get('location'),'/change-password');
  assert.equal((await request('/api/auth/me',{token})).status,200);
  const update=await request('/api/auth/change-password',{method:'POST',token,body:{current_password:initial,new_password:changed}});
  assert.equal(update.status,200);assert.equal(update.data.account.must_change_password,false);
  const next=readSessionCookie(update.headers.get('set-cookie'),false);assert.notEqual(next,token);
  assert.equal((await request('/api/auth/me',{token})).data.account,null);
  assert.equal((await request('/account',{token:next})).status,200);
  assert.equal((await request('/api/auth/logout',{method:'POST',token:next,body:{}})).status,200);
  assert.equal((await request('/api/auth/me',{token:next})).data.account,null);
});

test('HTTP: forged actor/role fields, cross-origin POSTs and school admin access are rejected',async t=>{
  const f=fixture(t);f.add('http-user');const token=f.ready('http-user');const {request}=await httpFixture(t,f);
  assert.equal((await request('/api/auth/admin/accounts',{token})).status,403);
  assert.equal((await request('/api/auth/login',{method:'POST',body:{username:'http-user',password:initial,actor:'admin'}})).status,400);
  assert.equal((await request('/api/auth/login',{method:'POST',body:{username:'http-user',password:initial},headers:{Origin:'https://evil.example'}})).status,403);
  assert.equal((await request('/api/auth/login',{method:'POST',body:{},headers:{Origin:'null'}})).status,403);
  assert.equal((await request('/api/auth/login',{method:'POST',body:{},headers:{Origin:''}})).status,403);
  assert.equal((await request('/api/auth/logout',{method:'POST',token,body:{actor:'admin',school_id:'school-b'}})).status,400);
  assert.equal((await request('/api/auth/me',{token})).data.account.school_id,'school-a');
  assert.equal((await request('/data/auth.sqlite')).status,404);
  assert.equal((await request('/api/state')).status,404); // Phase A intentionally has no logistics API.
});

test('HTTP: admin management returns one-time credentials, not hashes or sessions',async t=>{
  const f=fixture(t);f.add('organizer','organizer_admin');const token=f.ready('organizer'),{request}=await httpFixture(t,f);
  const created=await request('/api/auth/admin/accounts',{method:'POST',token,body:{username:'managed-user',school_id:'school-a'}});
  assert.equal(created.status,201);assert.equal(created.headers.get('cache-control'),'no-store');assert.equal(created.data.temporary_password.length,32);
  const id=created.data.account.id;
  const list=await request('/api/auth/admin/accounts?school_id=school-a',{token});
  assert.equal(list.data.total,1);assert.ok(!JSON.stringify(list.data).includes('password_hash'));assert.ok(!JSON.stringify(list.data).includes(created.data.temporary_password));
  assert.equal((await request('/api/auth/admin/accounts/'+id+'/enabled',{method:'POST',token,body:{enabled:false}})).data.account.enabled,false);
  const reset=await request('/api/auth/admin/accounts/'+id+'/reset-password',{method:'POST',token,body:{}});
  assert.equal(reset.status,200);assert.notEqual(reset.data.temporary_password,created.data.temporary_password);
  assert.equal((await request('/api/auth/admin/accounts',{method:'POST',token,body:{username:'new-user',school_id:'school-a',role:'organizer_admin'}})).status,400);
});

test('HTTP: login limiter rejects the ninth failed attempt and cannot be bypassed by spoofed XFF',async t=>{
  const f=fixture(t),{request}=await httpFixture(t,f);
  for(let i=0;i<8;i++)assert.equal((await request('/api/auth/login',{method:'POST',body:{username:'not-a-user',password:initial},headers:{'X-Forwarded-For':`203.0.113.${i+1}`}})).status,401);
  const limited=await request('/api/auth/login',{method:'POST',body:{username:'not-a-user',password:initial}});
  assert.equal(limited.status,429);assert.ok(Number(limited.headers.get('retry-after'))>0);
  f.advance(15*60000);assert.equal((await request('/api/auth/login',{method:'POST',body:{username:'not-a-user',password:initial}})).status,401);
});
