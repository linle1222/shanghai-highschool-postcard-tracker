import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {fixture,plan,commit} from './helpers/c1-fixture.mjs';
const outgoing=()=>plan({action:'fact',fromNode:'school:2026:yg',toNode:'sorting:2026:杨浦',batch:'首批',occurred_at:'2026-09-24'},'fact');
test('C1 matching new Route is a candidate phantom and forces explicit re-preview',async t=>{
 const f=fixture(t),p=outgoing(),proof=f.c.preview(p,f.account,'session');await commit(f,plan({action:'create',to:'zg',declaredCount:1}));
 await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session'),e=>e.code==='PLAN_STALE');assert.equal(f.c.get().events.length,0);
});
test('C1 manual inclusion basis changes, even if final selected member stays same, reject',async t=>{
 const f=fixture(t),p=plan({action:'fact',scope:'route',route:'R1',index:2,kind:'send',batch:'首批',occurred_at:'2026-09-24',forceInclude:['R1'],overrideConfirmed:true},'fact','kj'),proof=f.c.preview(p,f.admin,'session');
 await commit(f,outgoing());await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.admin,'session'),e=>e.code==='PLAN_STALE');
});
test('C1 admin correction survives unrelated counts but same Fact correction rejects',async t=>{
 const f=fixture(t);await commit(f,outgoing());const target=f.c.get().events[0].id,p=plan({action:'retract',target},'retract'),one=f.c.preview(p,f.admin,'session'),two=f.c.preview(p,f.account,'session');
 await commit(f,plan({action:'updateCount',route:'R5',declaredCount:10}),f.admin);
 await f.c.commit({...one,plan:p,confirmed:true},()=>f.admin,'session');await assert.rejects(f.c.commit({...two,plan:p,confirmed:true},()=>f.account,'session'),e=>e.code==='PLAN_STALE');
});
test('C1 missing dependency evidence rejects despite final independent data',async t=>{
 const f=fixture(t),p=plan({action:'updateCount',route:'R1',declaredCount:5}),proof=f.c.preview(p,f.account,'session');await commit(f,plan({action:'updateCount',route:'R5',declaredCount:10}),f.admin);
 const db=new DatabaseSync(f.database);db.exec('DROP TRIGGER operation_dependency_changes_retained; DELETE FROM operation_dependency_changes;');db.close();
 await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session'),e=>e.code==='PLAN_STALE');assert.equal(f.c.get().routes[0].declaredCount,undefined);
});
test('C1 100-item plan rejects atomically when final item has a real conflict',async t=>{
 const f=fixture(t),p={reason:'Synthetic ordered plan',items:Array.from({length:100},(_,i)=>plan({action:'updateCount',route:i===99?'R5':'R1',declaredCount:i}).items[0])},proof=f.c.preview(p,f.admin,'session');
 await commit(f,plan({action:'updateCount',route:'R5',declaredCount:33}),f.admin);await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.admin,'session'),e=>e.code==='PLAN_STALE');assert.equal(f.c.get().routes[0].declaredCount,undefined);assert.equal(f.c.journal.count(),1);
});
test('C1 unrecognized policy refuses even without a logistics version change',async t=>{
 const f=fixture(t),p=plan({action:'updateCount',route:'R1',declaredCount:1}),proof=f.c.preview(p,f.account,'session');[...f.c.previews.values()][0].ruleVersion='unknown';
 await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session'),e=>e.code==='PLAN_STALE');
});
test('C1 shadow labels genuine conflict and never opens it as an independent change',async t=>{
 const f=fixture(t,{concurrency:'shadow'}),p=plan({action:'updateCount',route:'R1',declaredCount:1,expectedRecord:{active:true,declaredCount:null}}),proof=f.c.preview(p,f.account,'session');await commit(f,plan({action:'updateCount',route:'R1',declaredCount:2}));
 await assert.rejects(f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session'));const row=f.c.journal.shadowRecords().at(-1);assert.equal(row.dependency,'would-reject');assert.equal(row.trueConflict,true);assert.equal(row.blocking,false);
});
