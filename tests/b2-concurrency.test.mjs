import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {seed,apply} from '../lib/engine.mjs';
import {Coordinator} from '../lib/operations/coordinator.mjs';

function fixture(t,prepare=()=>{}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b2-concurrency-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite');
  const s=seed();s.schools.forEach((x,i)=>x.name=`Synthetic ${i}`);prepare(s);fs.writeFileSync(file,JSON.stringify(s));
  const auth=new AuthStorage(database),accounts={};
  for(const name of ['yg','kj','wy','yj','admin1','admin2']){const role=name.startsWith('admin')?'organizer_admin':'school',a={id:randomUUID(),role,school_id:role==='school'?name:null};accounts[name]=a;auth.createAccount({...a,username:a.id,password_hash:'synthetic unusable password',created_at:Date.now()});}
  auth.close();const c=new Coordinator({file,database});t.after(async()=>{await c.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});return {c,accounts};
}
const plan=command=>({reason:'Synthetic concurrency measurement',items:[{type:command.action==='fact'?'fact':command.action==='retract'?'retract':'route',command:{cycle:'2026',...command}}]});
const fact={action:'fact',cycle:'2026',batch:'首批',occurred_at:'2026-09-18',fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'};
async function waves(f,work,{waitMs=0}={}){
  const start=performance.now(),m={success:0,previews:0,stale:0,expired:0,rejectedAfterReview:0,firstWaveStale:0};let remaining=work,round=0;
  while(remaining.length){
    const offered=[];for(const w of remaining){m.previews++;try{offered.push({...w,proof:f.c.preview(w.p,w.a,w.a.id)});}catch(e){assert.equal(e.code,'PLAN_REJECTED');m.rejectedAfterReview++;}}
    if(round===0&&waitMs)await delay(waitMs);
    const responses=await Promise.all(offered.map(async w=>{try{await f.c.commit({...w.proof,plan:w.p,confirmed:true},()=>w.a,w.a.id);m.success++;return null;}catch(e){assert.equal(e.code,'PLAN_STALE');m.stale++;return w;}}));
    remaining=responses.filter(Boolean);if(round++===0)m.firstWaveStale=remaining.length;
    assert.ok(round<10);
  }
  return {...m,elapsedMs:Math.round(performance.now()-start)};
}
function report(name,metrics,classification){console.log('B2_CONCURRENCY '+JSON.stringify({name,...metrics,classification}));}

test('B2 concurrency: four unrelated school metadata writes',async t=>{
  const f=fixture(t),work=[['yg','R1'],['kj','R2'],['wy','R5'],['yj','R6']].map(([a,route])=>({a:f.accounts[a],p:plan({action:'updateCount',route,declaredCount:23})}));
  const m=await waves(f,work);assert.equal(m.success,4);assert.equal(m.previews,10);assert.equal(m.stale,6);report('independent schools',m,'All six stale responses are conservative global invalidations of independent declared counts.');
});
test('B2 concurrency: simultaneous school route registrations',async t=>{
  const f=fixture(t),work=['yg','kj','wy','yj'].map(a=>({a:f.accounts[a],p:plan({action:'create',to:'jp',declaredCount:23})}));
  const m=await waves(f,work);assert.equal(m.success,4);assert.equal(m.previews,10);report('route registration',m,'Distinct origin/destination pairs, but existing route numbering uses total route count: all plans must be recalculated; not safely independent today.');
});
test('B2 concurrency: same sorting node batch candidate conflicts',async t=>{
  const f=fixture(t,s=>{apply(s,fact,'yg');apply(s,{...fact,fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'},'kj');});
  const p=plan({...fact,fromNode:'sorting:2026:杨浦',toNode:'sorting:2026:徐汇'}),work=[1,2].map(()=>({a:f.accounts.kj,p}));
  const m=await waves(f,work);assert.equal(m.success,2);assert.equal(m.previews,3);assert.equal(f.c.health().sequence,1);report('shared sorting batch',m,'Real overlap: first dispatch changes second candidate set; reviewed second request is a no-op, not a second Fact.');
});
test('B2 concurrency: same Route count conflict is not silently overwritten',async t=>{
  const f=fixture(t),work=[10,20].map(declaredCount=>({a:f.accounts.yg,p:plan({action:'updateCount',route:'R1',declaredCount,expectedRecord:{active:true,declaredCount:null}})}));
  const m=await waves(f,work);assert.equal(m.success,1);assert.equal(m.rejectedAfterReview,1);report('same Route',m,'Real conflict: stale expectedRecord requires user to review current count, no automatic overwrite.');
});
test('B2 concurrency: two administrators correct the same Fact',async t=>{
  let target;const f=fixture(t,s=>{apply(s,fact,'yg');target=s.events[0].id;});
  const work=['admin1','admin2'].map(a=>({a:f.accounts[a],p:plan({action:'retract',target})}));
  const m=await waves(f,work);assert.equal(m.success,1);assert.equal(m.rejectedAfterReview,1);report('administrator correction',m,'Real conflict: target already retracted, second correction is rejected.');
});
test('B2 concurrency: worker waits three seconds while unrelated school commits',async t=>{
  const f=fixture(t),start=performance.now(),a=f.accounts.yg,p=plan({action:'updateCount',route:'R1',declaredCount:17}),proof=f.c.preview(p,a,a.id);
  const other=f.accounts.wy,q=plan({action:'updateCount',route:'R5',declaredCount:19}),op=f.c.preview(q,other,other.id);
  await f.c.commit({...op,plan:q,confirmed:true},()=>other,other.id);await delay(3000);
  await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>a,a.id),e=>e.code==='PLAN_STALE');
  const refreshed=f.c.preview(p,a,a.id);await f.c.commit({...refreshed,plan:p,confirmed:true},()=>a,a.id);
  report('three-second wait',{success:2,previews:3,stale:1,expired:0,rejectedAfterReview:0,elapsedMs:Math.round(performance.now()-start)},'Unnecessary global invalidation, not TTL expiry. Test explicitly re-reviews and confirms; server never retries automatically.');
});
