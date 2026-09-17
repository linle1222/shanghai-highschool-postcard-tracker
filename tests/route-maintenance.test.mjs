import test from 'node:test';
import assert from 'node:assert/strict';
import {seed,apply,publicState} from '../lib/engine.mjs';
import {maintainSchoolRoute as maintain} from '../lib/route-maintenance.mjs';
const create={action:'create',cycle:'2026',to:'zg',declaredCount:12};
const change={action:'updateCount',cycle:'2026',route:'R1',declaredCount:30};

test('school creates only its own current-cycle route without facts or existing projection changes',()=>{
  const s=seed(),before=structuredClone(s),views=publicState(s).projections;
  const {state:next,result}=maintain(s,create,'yg');assert.deepEqual(s,before);
  assert.equal(result.route.from,'yg');assert.equal(result.route.to,'zg');assert.equal(result.route.declaredCount,12);
  assert.deepEqual(next.events,s.events);assert.deepEqual(next.attempts,s.attempts);
  for(const id of Object.keys(views))assert.deepEqual(publicState(next).projections[id],views[id]);
  assert.ok(publicState(next).projections[result.route.id][0].steps.every(x=>!x.done));
  assert.deepEqual(Object.keys(result.route).sort(),['id','code','from','to','cycle','active','declaredCount'].sort());
});
test('declared count changes alone; zero is valid and legacy absent count is not filled',()=>{
  const s=seed();assert.equal(s.routes[0].declaredCount,undefined);
  const {state:next}=maintain(s,{...change,declaredCount:0},'yg');assert.equal(next.routes[0].declaredCount,0);
  assert.equal(next.routes[1].declaredCount,undefined);
  assert.deepEqual(publicState(next).projections,publicState(s).projections);
});
test('reject invalid counts, foreign origin, wrong cycle, unknown target and receiver edits',()=>{
  const s=seed();for(const n of [-1,1.5,NaN,Infinity,'12',null,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>maintain(s,{...create,declaredCount:n},'yg'));
  for(const [c,actor] of [[create,'public'],[create,'admin'],[{...create,from:'kj'},'yg'],[{...create,cycle:'2025'},'yg'],[{...create,to:'unknown'},'yg'],[{...create,to:'yg'},'yg'],[change,'wy'],[{...change,cycle:'2025'},'yg']])assert.throws(()=>maintain(s,c,actor));
});
test('deactivation preserves all history and computed projection, with or without active facts',()=>{
  let s=seed();const e=apply(s,{action:'fact',scope:'route',route:'R1',index:5,kind:'receive',occurred_at:'2026-09-12'},'wy').event;
  for(const retract of [false,true]){
    if(retract)apply(s,{action:'retract',target:e.id},'wy');
    const {state:next}=maintain(s,{action:'deactivate',cycle:'2026',route:'R1',confirmed:true},'yg');
    assert.equal(next.routes[0].active,false);assert.equal(next.routes.length,s.routes.length);
    assert.deepEqual(next.events,s.events);assert.deepEqual(publicState(next).projections,publicState(s).projections);
  }
});
test('no physical delete or duplicate recreation of stopped registration; confirmation required',()=>{
  const s=seed();assert.throws(()=>maintain(s,{action:'delete',cycle:'2026',route:'R1'},'yg'));
  assert.throws(()=>maintain(s,{action:'deactivate',cycle:'2026',route:'R1'},'yg'));
  const {state:next}=maintain(s,{action:'deactivate',cycle:'2026',route:'R1',confirmed:true},'yg');
  assert.throws(()=>maintain(next,{...create,to:'wy'},'yg'),/已登记/);
});
test('stale edit is rejected without persistence or extra registration states',()=>{
  const s=seed(),{state:next}=maintain(s,change,'yg');
  assert.throws(()=>maintain(next,{...change,declaredCount:40,expectedRecord:{active:true,declaredCount:null}},'yg'),/已变化/);
  assert.deepEqual(Object.keys(next).sort(),Object.keys(s).sort());
});
