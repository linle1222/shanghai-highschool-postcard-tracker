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
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-c1-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite');
  const s=seed();s.schools.forEach((x,i)=>x.name=`Synthetic ${i}`);fs.writeFileSync(file,JSON.stringify(s));
  const auth=new AuthStorage(database),account={id:randomUUID(),role:'school',school_id:'yg'},admin={id:randomUUID(),role:'organizer_admin',school_id:null};
  for(const a of [account,admin])auth.createAccount({id:a.id,username:a.id,password_hash:'unusable synthetic fixture hash',school_id:a.school_id,role:a.role,created_at:Date.now()});auth.close();
  const c=new Coordinator({file,database,concurrency:'full',...options});
  t.after(async()=>{await c.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  return {dir,file,database,c,account,admin};
}
const plan=(command,type='route',businessSchool)=>({reason:'Synthetic operation reason',evidence:'Synthetic verified handover',items:[{type,...(businessSchool?{businessSchool}:{}),command:{cycle:'2026',...command}}]});
async function commit(f,p,a=f.account){const token=f.c.preview(p,a,'session');return f.c.commit({...token,plan:p,confirmed:true},()=>a,'session');}

test('C1 four independent schools: four previews, four commits, zero stale',async t=>{
 const f=fixture(t),auth=new AuthStorage(f.database),work=[['yg','R1'],['kj','R2'],['wy','R5'],['yj','R6']].map(([school_id,route])=>{
 const a={id:randomUUID(),role:'school',school_id};auth.createAccount({...a,username:a.id,password_hash:'synthetic',created_at:0});const p=plan({action:'updateCount',route,declaredCount:27});return {a,p,proof:f.c.preview(p,a,'session')};});auth.close();
 for(const x of work)await f.c.commit({...x.proof,plan:x.p,confirmed:true},()=>x.a,'session');
 assert.equal(f.c.health().sequence,4);assert.equal(f.c.journal.count(),4);assert.ok(f.c.get().routes.filter(r=>['R1','R2','R5','R6'].includes(r.id)).every(r=>r.declaredCount===27));
});
test('C1 shadow preserves strict rejection and records serial reference',async t=>{
 const f=fixture(t,{concurrency:'shadow'}),p=plan({action:'updateCount',route:'R1',declaredCount:2}),proof=f.c.preview(p,f.account,'session');
 await commit(f,plan({action:'updateCount',route:'R5',declaredCount:8}),f.admin);
 await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session'),e=>e.code==='PLAN_STALE');
 const row=f.c.journal.shadowRecords().at(-1);assert.equal(row.dependency,'would-accept');assert.equal(row.reference,'same-impact');assert.equal(row.blocking,false);
});
test('C1 unrelated count changes keep a logistics preview valid; account and members unchanged',async t=>{
 const f=fixture(t),p=plan({action:'fact',scope:'route',route:'R1',index:0,kind:'send',batch:'首批',occurred_at:'2026-09-24'},'fact'),proof=f.c.preview(p,f.account,'session');
 await commit(f,plan({action:'updateCount',route:'R5',declaredCount:88}),f.admin);
 await f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session');
 assert.equal(f.c.get().events[0].actor_account,f.account.id);assert.deepEqual(f.c.get().events[0].members,['R1']);assert.equal(f.c.get().routes.find(r=>r.id==='R5').declaredCount,88);
});
test('C1 ABA refuses old plan and response loss returns existing receipt',async t=>{
 const f=fixture(t);await commit(f,plan({action:'updateCount',route:'R1',declaredCount:0}));const p=plan({action:'updateCount',route:'R1',declaredCount:5}),proof=f.c.preview(p,f.account,'session');
 await commit(f,plan({action:'updateCount',route:'R1',declaredCount:1}));await commit(f,plan({action:'updateCount',route:'R1',declaredCount:0}));
 await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session'),e=>e.code==='PLAN_STALE');
 const q=f.c.preview(p,f.account,'session'),body={...q,plan:p,confirmed:true},result=await f.c.commit(body,()=>f.account,'session');assert.deepEqual(await f.c.commit(body,()=>f.account,'session'),result);
});
test('C1 reserved creation IDs survive unrelated registration; retry never consumes extra number',async t=>{
 const f=fixture(t),p=plan({action:'create',to:'jp',declaredCount:3}),q=plan({action:'create',to:'yj',declaredCount:2}),id=randomUUID(),a=f.c.preview(p,f.account,'session',{requestId:id});
 assert.deepEqual(f.c.preview(p,f.account,'session',{requestId:id}),a);const b=f.c.preview(q,f.account,'session');
 assert.equal(a.items[0].route.id,'R7');assert.equal(b.items[0].route.id,'R8');
 await f.c.commit({...b,plan:q,confirmed:true},()=>f.account,'session');await f.c.commit({...a,plan:p,confirmed:true},()=>f.account,'session');
 assert.deepEqual(f.c.get().routes.slice(-2).map(r=>r.id),['R8','R7']);
});
test('C1 expired reservation cannot refresh same request and numbers are never recycled',async t=>{
 let now=Date.now();const f=fixture(t,{now:()=>now}),p=plan({action:'create',to:'jp',declaredCount:1}),id=randomUUID(),a=f.c.preview(p,f.account,'session',{requestId:id});now+=600001;
 assert.throws(()=>f.c.preview(p,f.account,'session',{requestId:id}),e=>e.code==='PREVIEW_EXPIRED');
 const b=f.c.preview(p,f.account,'session',{requestId:randomUUID()});assert.equal(a.items[0].route.id,'R7');assert.equal(b.items[0].route.id,'R8');assert.equal(f.c.health().sequence,0);
});
test('C1 full 100-item plan merges after an unrelated commit without overwriting it',async t=>{
 const f=fixture(t),p={reason:'Synthetic 100 operations',items:Array.from({length:100},(_,i)=>plan({action:'updateCount',route:'R1',declaredCount:i}).items[0])},proof=f.c.preview(p,f.account,'session');
 await commit(f,plan({action:'updateCount',route:'R5',declaredCount:77}),f.admin);await f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session');assert.equal(f.c.get().routes[0].declaredCount,99);assert.equal(f.c.get().routes.find(r=>r.id==='R5').declaredCount,77);assert.equal(f.c.journal.count(),2);
});
test('C1 unrelated pure Override neither advances logistics nor invalidates its preview',async t=>{
 const f=fixture(t),p=plan({action:'updateCount',route:'R1',declaredCount:12}),proof=f.c.preview(p,f.account,'session');
 const display={reason:'Synthetic',evidence:'Synthetic',items:[{type:'override',command:{cycle:'2026',action:'create',scope:'batch',targets:[{route:'R5',batch:'首批',stage:2}]}}]};await commit(f,display,f.admin);assert.equal(f.c.health().sequence,0);await f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session');assert.equal(f.c.health().sequence,1);
});
