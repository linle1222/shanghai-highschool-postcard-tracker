import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {seed,publicState} from '../lib/engine.mjs';
import {Coordinator} from '../lib/operations/coordinator.mjs';
import {evaluatePlan,hash} from '../lib/operations/plan.mjs';

function fixture(t,options={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b2-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite');
  const s=seed();s.schools.forEach((x,i)=>x.name=`Synthetic ${i}`);fs.writeFileSync(file,JSON.stringify(s));
  const auth=new AuthStorage(database),account={id:randomUUID(),role:'school',school_id:'yg'},admin={id:randomUUID(),role:'organizer_admin',school_id:null};
  for(const a of [account,admin])auth.createAccount({id:a.id,username:a.id,password_hash:'unusable synthetic fixture hash',school_id:a.school_id,role:a.role,created_at:Date.now()});auth.close();
  const c=new Coordinator({file,database,...options});
  t.after(async()=>{await c.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  return {dir,file,database,c,account,admin};
}
const plan=(command,type='route',businessSchool)=>({reason:'Synthetic operation reason',evidence:'Synthetic verified handover',items:[{type,...(businessSchool?{businessSchool}:{}),command:{cycle:'2026',...command}}]});
async function commit(f,p,a=f.account){const token=f.c.preview(p,a,'session');return f.c.commit({...token,plan:p,confirmed:true},()=>a,'session');}
test('B2 school/admin reactivate preserves route and engine projection; foreign school denied',async t=>{
  const f=fixture(t);await commit(f,plan({action:'deactivate',route:'R1',confirmed:true}));const before=structuredClone(f.c.get());
  await commit(f,plan({action:'reactivate',route:'R1',confirmed:true}));assert.deepEqual(f.c.get().events,before.events);assert.deepEqual(publicState(f.c.get()).projections,publicState(before).projections);
  assert.equal(f.c.get().routes[0].active,true);assert.equal(f.c.get().routes[0].code,before.routes[0].code);
  assert.throws(()=>f.c.preview(plan({action:'reactivate',route:'R5',confirmed:true}),f.account,'session'));
  await commit(f,plan({action:'reactivate',route:'R5',confirmed:true}),f.admin);
});
test('B2 no-op journals without changing file/head/sequence or invalidating another preview',async t=>{
  const f=fixture(t),p=plan({action:'updateCount',route:'R1',declaredCount:10}),preview=f.c.preview(p,f.account,'session'),before=fs.readFileSync(f.file);
  const noop=await commit(f,plan({action:'reactivate',route:'R1',confirmed:true}));assert.equal(noop.changed,false);assert.equal(f.c.health().sequence,0);assert.deepEqual(fs.readFileSync(f.file),before);
  await f.c.commit({...preview,plan:p,confirmed:true},()=>f.account,'session');assert.equal(f.c.health().sequence,1);
  assert.equal(f.c.journal.list().length,2);
});
test('B2 true changes invalidate all previews; same request has durable result',async t=>{
  const f=fixture(t),p=plan({action:'updateCount',route:'R1',declaredCount:10}),one=f.c.preview(p,f.account,'session'),two=f.c.preview(p,f.admin,'other');
  const result=await f.c.commit({...one,plan:p,confirmed:true},()=>f.account,'session');
  await assert.rejects(f.c.commit({...two,plan:p,confirmed:true},()=>f.admin,'other'),e=>e.code==='PLAN_STALE');
  assert.deepEqual(await f.c.commit({...one,plan:p,confirmed:true},()=>f.account,'session'),result);assert.equal(f.c.health().sequence,1);
});
test('B2 complete plan rejects late invalid item without partial commit or audit prepare',async t=>{
  const f=fixture(t),before=hash(f.c.get()),p=plan({action:'updateCount',route:'R1',declaredCount:10});p.items.push({type:'route',command:{cycle:'2026',action:'updateCount',route:'R5',declaredCount:20}});
  assert.throws(()=>f.c.preview(p,f.account,'session'));assert.equal(hash(f.c.get()),before);assert.equal(f.c.journal.list().length,0);
});
test('B2 second process cannot acquire same state even using a separate auth DB',t=>{
  const f=fixture(t),url=new URL('../lib/operations/writer-lock.mjs',import.meta.url).href;
  const result=spawnSync(process.execPath,['--input-type=module','-e',`import {acquireWriter} from ${JSON.stringify(url)}; acquireWriter(${JSON.stringify(f.file)});`],{encoding:'utf8',windowsHide:true});assert.notEqual(result.status,0);assert.match(result.stderr,/EEXIST/);
});
for(const stage of ['before_prepare','after_prepare','after_temp','before_rename','after_rename','before_finalize','after_finalize'])test(`B2 fault ${stage} freezes all following writes and preserves evidence`,async t=>{
  const f=fixture(t,{fault:s=>{if(s===stage)throw Error('Injected failure');}}),p=plan({action:'updateCount',route:'R1',declaredCount:9});
  await assert.rejects(commit(f,p),e=>e.code==='WRITES_PAUSED');assert.equal(f.c.health().writable,false);
  assert.throws(()=>f.c.preview(p,f.admin,'other'),e=>e.code==='WRITES_PAUSED');
  assert.equal(fs.existsSync(f.file+'.writer-lock'),true);
  if(stage!=='before_prepare'){const op=f.c.journal.list()[0];assert.ok(op);const raw=f.c.journal.get(op.id);assert.ok(f.c.journal.bytes(raw.before_hash));assert.ok(f.c.journal.bytes(raw.after_hash));}
});
test('B2 administrator Fact uses real business school and real account, not an admin school session',async t=>{
  const f=fixture(t),p=plan({action:'fact',batch:'首批',occurred_at:'2026-09-18',fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'},'fact','yg');
  await commit(f,p,f.admin);const event=f.c.get().events[0];assert.equal(event.actor,'yg');assert.equal(event.actor_account,f.admin.id);
  await commit(f,plan({action:'retract',target:event.id},'retract'),f.admin);assert.equal(f.c.get().events.at(-1).actor,'admin');assert.equal(f.c.journal.list()[0].account_id,f.admin.id);
});

test('B2 measures simultaneous independent school previews without relaxing global validation',async t=>{
  const f=fixture(t),auth=new AuthStorage(f.database);
  const work=[['yg','R1'],['kj','R2'],['wy','R5'],['yj','R6']].map(([school_id,route])=>{
    const a={id:randomUUID(),role:'school',school_id};auth.createAccount({id:a.id,username:a.id,password_hash:'synthetic only',school_id,role:'school',created_at:Date.now()});
    return {a,p:plan({action:'updateCount',route,declaredCount:25})};
  });auth.close();
  let remaining=work,previews=0,stale=0,success=0,firstRoundStale=0;
  while(remaining.length){
    const offered=remaining.map(w=>({...w,proof:f.c.preview(w.p,w.a,w.a.id)}));previews+=offered.length;
    const results=await Promise.all(offered.map(async w=>{try{await f.c.commit({...w.proof,plan:w.p,confirmed:true},()=>w.a,w.a.id);success++;return null;}catch(e){assert.equal(e.code,'PLAN_STALE');stale++;return w;}}));
    remaining=results.filter(Boolean);if(success===1)firstRoundStale=remaining.length;
  }
  assert.deepEqual({success,previews,stale,firstRoundStale},{success:4,previews:10,stale:6,firstRoundStale:3});
  console.log('B2 concurrency measurement: 4 independent schools, first-wave stale 3/4, 10 previews for 4 commits under synchronized retries; strict global policy unchanged.');
});

test('B2 no-effect Fact keeps attempts/file/version unchanged while retaining durable audit result',async t=>{
  const f=fixture(t),p=plan({action:'fact',batch:'首批',occurred_at:'2026-09-18',fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'},'fact');
  await commit(f,p);const before=fs.readFileSync(f.file),snapshot=f.c.get(),sequence=f.c.health().sequence;
  const result=await commit(f,p);assert.equal(result.changed,false);assert.deepEqual(fs.readFileSync(f.file),before);assert.deepEqual(f.c.get(),snapshot);assert.equal(f.c.health().sequence,sequence);assert.equal(f.c.journal.count(),2);
});

test('B2 disk reserve rejection has no partial prepare or JSON write',async t=>{
  const f=fixture(t,{minimumFreeBytes:Number.MAX_SAFE_INTEGER}),p=plan({action:'updateCount',route:'R1',declaredCount:7}),before=fs.readFileSync(f.file);
  await assert.rejects(commit(f,p),e=>e.code==='DISK_HEADROOM');assert.deepEqual(fs.readFileSync(f.file),before);assert.equal(f.c.journal.count(),0);
});

test('B2 authorization rechecked inside queue and preview TTL cannot be refreshed by caller',async t=>{
  let now=Date.now();const f=fixture(t,{now:()=>now}),p=plan({action:'updateCount',route:'R1',declaredCount:7}),proof=f.c.preview(p,f.account,'session');
  let allowed=true;const pending=f.c.commit({...proof,plan:p,confirmed:true},()=>{if(!allowed)throw Error('Session revoked');return f.account;},'session');allowed=false;
  await assert.rejects(pending,/Session revoked/);assert.equal(f.c.journal.count(),0);
  now+=600001;await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session'),e=>e.code==='PREVIEW_EXPIRED');assert.equal(f.c.health().sequence,0);
});

test('B2 changing a returned read view cannot mutate coordinator state',async t=>{
  const f=fixture(t),view=f.c.get();view.routes[0].from='kj';view.events.push({type:'fake'});assert.equal(f.c.get().routes[0].from,'yg');assert.equal(f.c.get().events.length,0);
});
