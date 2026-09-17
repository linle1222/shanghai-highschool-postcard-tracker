import test from 'node:test';
import assert from 'node:assert/strict';
import {seed,apply,candidates,project} from '../lib/engine.mjs';
const command={action:'fact',cycle:'2026',fromNode:'sorting:2026:杨浦',toNode:'sorting:2026:浦东',occurred_at:'2026-09-08'};
function fixture(){const s=seed();apply(s,{action:'addRoute',from:'yg',to:'yj'},'admin');return s;}
test('manual dispatch projects necessary upstream nodes from one member fact; retract removes inference',()=>{
  const s=fixture(),r=s.routes.at(-1),c={...command,forceInclude:[r.id],overrideConfirmed:true};
  const option=candidates(s,command,'kj')[0];assert.equal(option.eligible,false);assert.equal(option.overrideable,true);
  assert.deepEqual(option.missingPrerequisites.map(x=>x.index),[0,1]);
  const e=apply(s,c,'kj').event,p=project(s,r);
  assert.equal(s.events.length,1);assert.deepEqual(e.members,[r.id]);
  assert.deepEqual(p.slice(0,3).map(x=>x.source),['系统推断','系统推断','人工确认']);
  assert.deepEqual(p[0].evidence,[e.id]);assert.equal(p[0].date,null);
  assert.equal(e.inclusion.manual[0].actor,'kj');assert.equal(e.inclusion.manual[0].recorded_at,e.recorded_at);
  assert.deepEqual(e.inclusion.manual[0].missingPrerequisites,option.missingPrerequisites);
  apply(s,{action:'retract',target:e.id},'kj');assert.ok(project(s,r).every(x=>!x.done));
});
test('confirmation mandatory; wrong scope, excluded, duplicate and self-node cannot be forced',()=>{
  const s=fixture(),r=s.routes.at(-1);
  assert.throws(()=>apply(s,{...command,forceInclude:[r.id]},'kj'),/确认/);
  for(const extra of [{forceInclude:['R5']},{forceInclude:[r.id],exclude:[r.id]},{forceInclude:[r.id,r.id]}])assert.throws(()=>apply(s,{...command,...extra,overrideConfirmed:true},'kj'));
  assert.throws(()=>apply(s,{...command,forceInclude:[r.id],overrideConfirmed:true},'yg'),/权限/);
  assert.throws(()=>apply(s,{...command,scope:'route',fromNode:undefined,toNode:undefined,route:'R2',index:0,kind:'send',forceInclude:['R2'],overrideConfirmed:true},'kj'));
  apply(s,{...command,forceInclude:[r.id],overrideConfirmed:true},'kj');
  assert.throws(()=>apply(s,{...command,forceInclude:[r.id],overrideConfirmed:true},'kj'),/重复/);
});
test('automatic, forced and excluded members are distinct; snapshots do not add future routes',()=>{
  const s=seed(),c={...command,toNode:'sorting:2026:徐汇',forceInclude:['R1'],exclude:['R2'],overrideConfirmed:true};
  const e=apply(s,c,'kj').event;assert.deepEqual(e.members,['R1']);assert.deepEqual(e.inclusion.automatic,[]);
  assert.deepEqual(e.inclusion.excluded,['R2']);assert.ok(!project(s,s.routes[2])[2].done);
  apply(s,{action:'addRoute',from:'yg',to:'zg'},'admin');assert.ok(project(s,s.routes.at(-1)).every(x=>!x.done));
  apply(s,{action:'exclude',target:e.id,exclude:['R1']},'kj');assert.ok(project(s,s.routes[0]).every(x=>!x.done));
});
test('independent downstream evidence survives retraction and override does not affect other batches',()=>{
  const s=fixture(),r=s.routes.at(-1);const e=apply(s,{...command,forceInclude:[r.id],overrideConfirmed:true,batch:'第二批'},'kj').event;
  assert.ok(project(s,r).every(x=>!x.done));
  apply(s,{action:'fact',cycle:'2026',scope:'route',route:r.id,index:5,kind:'receive',occurred_at:'2026-09-08',batch:'第二批'},'yj');
  apply(s,{action:'retract',target:e.id},'admin');assert.ok(project(s,r,'第二批').every(x=>x.done));
});
test('manual receipt also infers unrecorded upstream dispatch',()=>{
  const s=fixture(),r=s.routes.at(-1),e=apply(s,{...command,forceInclude:[r.id],overrideConfirmed:true},'jp').event;
  assert.equal(e.indices[r.id],3);assert.deepEqual(project(s,r).slice(0,4).map(x=>x.source),['系统推断','系统推断','系统推断','人工确认']);
});
