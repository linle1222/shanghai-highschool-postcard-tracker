import test from 'node:test';
import assert from 'node:assert/strict';
import {seed,apply,candidates,project,activeFacts} from '../lib/engine.mjs';
import {identifyTransfer,transferChoices,logisticsNodes,foldedIndices,transferContext} from '../lib/logistics.mjs';
const school=id=>`school:2026:${id}`,hub=id=>`sorting:2026:${id}`;
const cmd=(fromNode,toNode,extra={})=>({action:'fact',cycle:'2026',fromNode,toNode,occurred_at:'2026-09-08',...extra});
const hand=(s,actor,from,to,extra={})=>apply(s,cmd(from,to,extra),actor);
const route=(s,id='R1')=>s.routes.find(r=>r.id===id);
const view=(s,id='R1',batch='首批')=>project(s,route(s,id),batch);
test('new routes between preview and submit require a new preview',()=>{
  const s=seed();const c=cmd(hub('杨浦'),hub('徐汇'),{expectedRevision:0,expectedContext:transferContext(s)});
  apply(s,{action:'addRoute',from:'kj',to:'zg'},'admin');
  assert.throws(()=>apply(s,c,'kj'),/重新查看/);assert.equal(s.events.length,0);
});

test('1-5: identity distinguishes both acknowledgements on every physical edge',()=>{
  const s=seed();
  const scenarios=[
    ['yg',school('yg'),hub('杨浦'),'本校发出',0],
    ['kj',school('yg'),hub('杨浦'),'分拣校接收',1],
    ['kj',hub('杨浦'),hub('徐汇'),'跨区交接 · 发出',2],
    ['zg',hub('杨浦'),hub('徐汇'),'跨区交接 · 接收',3],
    ['zg',hub('徐汇'),school('wy'),'分拣校下发',4],
    ['wy',hub('徐汇'),school('wy'),'本校接收',5]
  ];
  for(const [actor,from,to,label,index] of scenarios){
    assert.equal(identifyTransfer(s,cmd(from,to),actor).description,label);
    const e=hand(s,actor,from,to).event;
    assert.equal(e.indices.R1,index);assert.ok(e.members.includes('R1'));
    assert.equal(e.transfer.from.id,from);assert.equal(e.transfer.to.id,to);
  }
  assert.ok(view(s).every(x=>x.done));assert.equal(s.events.length,6);
});
test('6: sorting host outbound is eligible without inventing initial progress',()=>{
  const s=seed();assert.ok(view(s,'R2').every(x=>!x.done));
  assert.ok(candidates(s,cmd(hub('杨浦'),hub('徐汇')),'kj').find(x=>x.route==='R2').eligible);
  assert.ok(view(s,'R2').every(x=>!x.done));assert.equal(s.events.length,0);
  const e=hand(s,'kj',hub('杨浦'),hub('徐汇')).event;
  assert.deepEqual(e.members,['R2']);assert.equal(s.events.length,1);
  assert.equal(view(s,'R2')[0].source,'系统推断');assert.equal(view(s,'R2')[0].date,null);
  assert.deepEqual(view(s,'R2')[0].evidence,[e.id]);
  apply(s,{action:'retract',target:e.id},'kj');assert.ok(view(s,'R2').every(x=>!x.done));
});
test('6: sorting host can dispatch its own same-district mail directly',()=>{
  const s=seed();apply(s,{action:'addRoute',from:'kj',to:'yg'},'admin');
  const r=s.routes.at(-1);const e=hand(s,'kj',hub('杨浦'),school('yg')).event;
  assert.ok(e.members.includes(r.id));assert.equal(project(s,r)[0].source,'系统推断');
  assert.ok(!project(s,r).at(-1).done); // Receiver still acknowledges real handoff.
});
test('7: receiving local mail at its destination host folds final roles',()=>{
  const s=seed();const e=hand(s,'kj',school('yg'),hub('杨浦')).event;
  const p=view(s,'R4');assert.ok(p.every(x=>x.done));assert.equal(p[3].source,'系统推断');
  assert.equal(p[3].date,null);assert.deepEqual(p[3].evidence,[e.id]);
  assert.equal(s.events.length,1);apply(s,{action:'retract',target:e.id},'kj');
  assert.ok(view(s,'R4').every(x=>!x.done));
});
test('7: receiving external mail at its destination host folds final roles',()=>{
  const s=seed();apply(s,{action:'addRoute',from:'wy',to:'kj'},'admin');
  const r=s.routes.at(-1);const e=hand(s,'kj',hub('徐汇'),hub('杨浦'),{reportMissing:true}).event;
  const p=project(s,r);assert.ok(p.every(x=>x.done));assert.equal(p[5].source,'系统推断');
  assert.deepEqual(p[5].evidence,[e.id]);assert.equal(e.indices[r.id],3);
  apply(s,{action:'retract',target:e.id},'kj');assert.ok(project(s,r).every(x=>!x.done));
});
test('8: bulk excludes exceptions, untouched ordinary mail, and future routes',()=>{
  const s=seed();hand(s,'kj',school('yg'),hub('杨浦'));
  apply(s,{action:'addRoute',from:'nm',to:'yg'},'admin');
  // No all-district barrier: currently eligible mail can leave immediately.
  const e=hand(s,'kj',hub('杨浦'),hub('徐汇'),{exclude:['R3']}).event;
  assert.deepEqual(e.members,['R1','R2']);assert.ok(!view(s,'R3')[2].done);
  apply(s,{action:'addRoute',from:'yg',to:'zg'},'admin');
  assert.ok(project(s,s.routes.at(-1)).every(x=>!x.done));
  assert.deepEqual(e.members,['R1','R2']);
});
test('9: second batch does not borrow first-batch receipts or roll back arrival',()=>{
  const s=seed();hand(s,'wy',hub('徐汇'),school('wy'),{reportMissing:true});
  const before=view(s);const second={batch:'补寄第二批'};
  const initial=candidates(s,cmd(hub('杨浦'),hub('徐汇'),second),'kj');
  assert.equal(initial.find(x=>x.route==='R1').eligible,false);
  hand(s,'yg',school('yg'),hub('杨浦'),second);
  hand(s,'kj',school('yg'),hub('杨浦'),second);
  const e=hand(s,'kj',hub('杨浦'),hub('徐汇'),{...second,exclude:['R2','R3']}).event;
  assert.deepEqual(e.members,['R1']);assert.deepEqual(view(s),before);
  assert.equal(view(s,'R1','补寄第二批')[2].done,true);
  assert.equal(view(s,'R1','补寄第二批')[5].done,false);
});
test('10: illegal pairs, impersonated node roles, wrong cycle, self-handoff rejected',()=>{
  const s=seed();
  const invalid=[['yg',school('yg'),hub('徐汇')],['yg',hub('杨浦'),hub('徐汇')],['wy',school('yg'),hub('杨浦')],['kj',school('yg'),school('kj')],['kj',school('kj'),hub('杨浦')],['kj',hub('杨浦'),school('kj')],['public',school('yg'),hub('杨浦')]];
  for(const [actor,from,to] of invalid){assert.throws(()=>hand(s,actor,from,to));assert.throws(()=>candidates(s,cmd(from,to),actor));}
  assert.throws(()=>hand(s,'yg',school('yg'),hub('杨浦'),{cycle:'2025'}),/届次/);
  assert.throws(()=>hand(s,'yg',{id:school('yg'),hostSchool:'yg'},hub('杨浦')),/节点/);
  assert.equal(s.events.length,0);
});
test('ordinary school choices contain only its own school and current local hub',()=>{
  const s=seed(),pairs=transferChoices(s,'yg');assert.equal(pairs.length,2);
  assert.deepEqual(new Set(pairs.flatMap(p=>[p.from.id,p.to.id])),new Set([school('yg'),hub('杨浦')]));
  const hubPairs=transferChoices(s,'kj');assert.ok(hubPairs.some(p=>p.description==='分拣校接收'));
  assert.ok(hubPairs.some(p=>p.description==='跨区交接 · 接收'));
  assert.ok(hubPairs.every(p=>p.from.hostSchool!==p.to.hostSchool));
  assert.ok(!hubPairs.some(p=>p.from.id===school('wy')||p.to.id===school('wy')));
  assert.notEqual(logisticsNodes(s).find(x=>x.id===school('kj')).type,logisticsNodes(s).find(x=>x.id===hub('杨浦')).type);
});
test('backend derives scope and action and rechecks current hub configuration',()=>{
  const s=seed();const e=hand(s,'yg',school('yg'),hub('杨浦'),{scope:'district',kind:'receive',related:'wy',fromDistrict:'徐汇'}).event;
  assert.equal(e.scope,'origin');assert.equal(e.kind,'send');assert.equal(e.related,'yg');
  s.hubs['杨浦']='yg';assert.throws(()=>hand(s,'kj',hub('杨浦'),hub('徐汇')),/权限/);
});
test('single route exception keeps authorization and disallows fictitious folded steps',()=>{
  const s=seed();assert.deepEqual(foldedIndices(s,route(s,'R2')),[0,1]);
  const c={action:'fact',cycle:'2026',scope:'route',route:'R1',index:5,kind:'receive',occurred_at:'2026-09-08'};
  assert.throws(()=>apply(s,c,'yg'),/无权限/);apply(s,c,'wy');assert.ok(view(s)[5].done);
  assert.throws(()=>apply(s,{...c,route:'R2',index:0,kind:'send'},'kj'),/无权限/);
});
test('node submit idempotency, partial exclusion, and independent evidence survive',()=>{
  const s=seed();const c=cmd(school('yg'),hub('杨浦'),{requestId:'same',expectedRevision:0});
  const e=apply(s,c,'kj').event;apply(s,c,'kj');assert.equal(activeFacts(s).length,1);
  apply(s,{action:'exclude',target:e.id,exclude:['R4']},'kj');assert.ok(!view(s,'R4').at(-1).done);
  hand(s,'wy',hub('徐汇'),school('wy'),{reportMissing:true});
  const replacement=activeFacts(s).find(x=>x.supersedes===e.id);
  apply(s,{action:'retract',target:replacement.id},'admin');assert.ok(view(s).at(-1).done);
});
