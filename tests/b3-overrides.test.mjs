import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {OperationStorage as LegacyB2} from './helpers/legacy-b2-storage.mjs';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {Coordinator} from '../lib/operations/coordinator.mjs';
import {seed,apply,project,candidates} from '../lib/engine.mjs';
import {deriveSchoolDashboard} from '../src/derive-school-dashboard.mjs';
import {publicState} from '../lib/engine.mjs';
import {checkOverrides} from '../lib/overrides/model.mjs';

function fixture(t,prepare=()=>{}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b3-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite'),state=seed();state.schools.forEach((s,i)=>s.name=`Synthetic ${i}`);prepare(state);fs.writeFileSync(file,JSON.stringify(state));
  const auth=new AuthStorage(database),admin={id:randomUUID(),role:'organizer_admin'},school={id:randomUUID(),role:'school',school_id:'yg'};
  for(const a of [admin,school])auth.createAccount({...a,school_id:a.school_id||null,username:a.id,password_hash:'synthetic unusable hash',created_at:Date.now()});auth.close();const c=new Coordinator({file,database});
  t.after(async()=>{await c.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});return {dir,file,database,c,admin,school};
}
const override=(action='create',stage=2,batch='首批',route='R1')=>({reason:'Synthetic reviewed reason',evidence:'Synthetic external manifest',items:[{type:'override',command:{action,cycle:'2026',scope:'batch',targets:[{route,batch,stage}]}}]});
const fact={action:'fact',cycle:'2026',batch:'首批',occurred_at:'2026-09-18',fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'};
const logic=(c,type='fact',businessSchool='yg')=>({reason:'Synthetic logistics reason',evidence:'Synthetic evidence',items:[{type,businessSchool,command:{cycle:'2026',...c}}]});
async function commit(f,p,a=f.admin){const proof=f.c.preview(p,a,'session');return f.c.commit({...proof,plan:p,confirmed:true},()=>a,'session');}

test('B3 permanent display operation leaves logistics JSON, Projection, candidates and dashboard unchanged',async t=>{
  const f=fixture(t),before=f.c.get(),bytes=fs.readFileSync(f.file),dashboard=deriveSchoolDashboard(publicState(before),'yg');await commit(f,override());
  assert.deepEqual(fs.readFileSync(f.file),bytes);assert.deepEqual(f.c.get(),before);assert.equal(f.c.health().sequence,0);assert.equal(f.c.journal.displayControl().revision,1);
  assert.deepEqual(candidates(f.c.get(),fact,'yg'),candidates(before,fact,'yg'));assert.deepEqual(deriveSchoolDashboard(publicState(f.c.get()),'yg'),dashboard);
  f.c.now=()=>Date.now()+3650*86400000;assert.equal(f.c.displaySnapshot().rows[0].status,'active');assert.equal(checkOverrides(f.c.get(),f.c.journal.overrides()).changed,false);
});
test('B3 unrelated display changes do not invalidate an existing school logistics preview',async t=>{
  const f=fixture(t),p=logic(fact),proof=f.c.preview(p,f.school,'session');await commit(f,override('create',2,'首批','R5'));
  await f.c.commit({...proof,plan:p,confirmed:true},()=>f.school,'session');assert.equal(f.c.health().sequence,1);assert.equal(f.c.get().events.length,1);
});
test('B3 new logistics still invalidates override preview without replacing revision',async t=>{
  const f=fixture(t),p=override(),proof=f.c.preview(p,f.admin,'session');await commit(f,logic(fact),f.school);
  await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.admin,'session'),e=>e.code==='PLAN_STALE');
});
test('B3 independent override targets may commit; same target race rejected',async t=>{
  const f=fixture(t),a=override(),b=override('create',2,'首批','R5'),pa=f.c.preview(a,f.admin,'session'),pb=f.c.preview(b,f.admin,'session'),duplicate=f.c.preview(a,f.admin,'session');
  await f.c.commit({...pa,plan:a,confirmed:true},()=>f.admin,'session');await f.c.commit({...pb,plan:b,confirmed:true},()=>f.admin,'session');
  await assert.rejects(f.c.commit({...duplicate,plan:a,confirmed:true},()=>f.admin,'session'),e=>e.code==='PLAN_STALE');
});
test('B3 accepted existing discrepancy does not instantly re-trigger review; new downstream does',async t=>{
  const f=fixture(t,s=>apply(s,fact,'yg'));await commit(f,override('create',-1));
  assert.equal(checkOverrides(f.c.get(),f.c.journal.overrides()).changed,false);
  await commit(f,logic({...fact,fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'},'fact','kj'));
  assert.equal(f.c.journal.overrides()[0].status,'needs_review');assert.equal(f.c.displaySnapshot().verified,true);
  await commit(f,override('reconfirm'));assert.equal(f.c.journal.overrides()[0].status,'active');
  assert.equal(checkOverrides(f.c.get(),f.c.journal.overrides()).changed,false);
});
test('B3 unrelated counts and compatible upstream evidence do not request review',async t=>{
  const f=fixture(t);await commit(f,override('create',5));await commit(f,logic(fact),f.school);await commit(f,logic({action:'updateCount',route:'R1',declaredCount:31},'route'),f.school);
  assert.equal(f.c.journal.overrides()[0].status,'active');
});
test('B3 loss of accepted basis triggers review even when later progress remains',async t=>{
  const f=fixture(t,s=>{apply(s,fact,'yg');apply(s,{...fact,fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦'},'kj');});await commit(f,override('create',5));
  await commit(f,logic({action:'retract',target:f.c.get().events[0].id},'retract'));
  assert.equal(f.c.journal.overrides()[0].status,'needs_review');
});
test('B3 equivalent replacement IDs and changes to other batch members do not trigger review',async t=>{
  const f=fixture(t,s=>apply(s,fact,'yg'));await commit(f,override('create',2));
  await commit(f,logic({action:'exclude',target:f.c.get().events[0].id,exclude:['R3']},'exclude'));
  assert.equal(f.c.journal.overrides()[0].status,'active');
});
test('B3 disappeared logical batch retains history and supports explicit reconfirm/revoke',async t=>{
  const f=fixture(t,s=>apply(s,{...fact,batch:'补寄'},'yg'));await commit(f,override('create',2,'补寄'));
  await commit(f,logic({action:'retract',target:f.c.get().events[0].id},'retract'));assert.equal(f.c.journal.overrides()[0].status,'needs_review');
  await commit(f,override('reconfirm',2,'补寄'));assert.equal(f.c.journal.overrides()[0].status,'active');
  await commit(f,override('revoke',2,'补寄'));assert.equal(f.c.journal.overrides()[0].status,'revoked');assert.ok(f.c.journal.overrideHistory().length>=4);
});
test('B3 new logical batch never inherits route-scope override',async t=>{
  const f=fixture(t),p=override();p.items[0].command.scope='route';await commit(f,p);await commit(f,logic({...fact,batch:'第二批'}),f.school);
  assert.equal(f.c.journal.overrides().length,1);assert.equal(f.c.journal.overrides()[0].batch,'首批');
});
test('B3 replacement then revocation does not revive older override',async t=>{
  const f=fixture(t);await commit(f,override());const first=f.c.journal.overrides()[0].overrideId;await commit(f,override('replace',4));const second=f.c.journal.overrides()[0].overrideId;
  assert.notEqual(second,first);await commit(f,override('revoke'));assert.equal(f.c.journal.overrides()[0].overrideId,second);assert.equal(f.c.journal.overrides()[0].status,'revoked');
  assert.ok(f.c.journal.overrideHistory().some(h=>h.overrideId===first&&h.action==='superseded'));
});
test('B3 forbidden roles, historical cycle, invalid stage and mixed plans are rejected',async t=>{
  const f=fixture(t);assert.throws(()=>f.c.preview(override(),f.school,'session'),e=>e.status===403);
  const old=override();old.items[0].command.cycle='2025';assert.throws(()=>f.c.preview(old,f.admin,'session'));
  assert.throws(()=>f.c.preview(override('create',99),f.admin,'session'));
  const mixed=override();mixed.items.push(logic(fact).items[0]);assert.throws(()=>f.c.preview(mixed,f.admin,'session'));assert.equal(f.c.journal.count(),0);
});
test('B3 display response loss is idempotent and GET snapshot has no writes',async t=>{
  const f=fixture(t),p=override(),proof=f.c.preview(p,f.admin,'session');const result=await f.c.commit({...proof,plan:p,confirmed:true},()=>f.admin,'session');
  const count=f.c.journal.count(),history=f.c.journal.overrideHistory();for(let i=0;i<5;i++)f.c.displaySnapshot();
  assert.deepEqual(await f.c.commit({...proof,plan:p,confirmed:true},()=>f.admin,'session'),result);assert.equal(f.c.journal.count(),count);assert.deepEqual(f.c.journal.overrideHistory(),history);
});
test('B3 original B2 storage code refuses upgraded database',t=>{
  const f=fixture(t);assert.throws(()=>new LegacyB2(f.database),/Unknown operation schema/);
});
