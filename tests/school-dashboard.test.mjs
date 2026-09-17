import test from 'node:test';
import assert from 'node:assert/strict';
import {seed,apply,publicState,candidates} from '../lib/engine.mjs';
import {transferChoices} from '../lib/logistics.mjs';
import {deriveSchoolDashboard,existingRouteFacts,dashboardFilters,matchesDashboardFilter} from '../src/derive-school-dashboard.mjs';
const fact=(s,index,extra={})=>apply(s,{action:'fact',scope:'route',route:'R1',index,kind:index%2?'receive':'send',occurred_at:'2026-09-12',...extra},'admin').event;
const dashboard=(s,actor='yg')=>deriveSchoolDashboard(publicState(s),actor);
const row=(s,actor='yg',area='outgoing',id='R1')=>dashboard(s,actor)[area].find(x=>x.routeId===id);
function freeze(v){if(v&&typeof v==='object'){Object.freeze(v);for(const x of Object.values(v))freeze(x);}return v;}

test('outgoing: existing progress groups waiting, departed, transit and complete',()=>{
  const s=seed();assert.equal(row(s).group.key,'waiting');
  fact(s,0);assert.equal(row(s).group.key,'departed');
  fact(s,1);assert.equal(row(s).group.key,'departed');
  fact(s,2);assert.equal(row(s).group.key,'transit');
  fact(s,5);assert.equal(row(s).group.key,'complete');
  assert.equal(row(s).currentLabel,publicState(s).projections.R1[0].steps.at(-1).label);
});
test('incoming: distinguishes unknown, transit, destination hub, sent and received',()=>{
  const s=seed();assert.equal(row(s,'wy','incoming').group.key,'unknown');
  fact(s,0);assert.equal(row(s,'wy','incoming').group.key,'transit');
  fact(s,3);assert.equal(row(s,'wy','incoming').group.key,'local');
  fact(s,4);assert.equal(row(s,'wy','incoming').group.key,'dispatched');
  fact(s,5);assert.equal(row(s,'wy','incoming').group.key,'complete');
});
test('same-district route consumes engine folding without adding self-handoffs',()=>{
  const s=seed();fact(s,1,{route:'R4'});
  const r=row(s,'kj','incoming','R4');assert.equal(r.group.key,'complete');assert.equal(r.hasInference,true);
  assert.equal(dashboard(s,'kj').sorting.some(x=>x.routeId==='R4'),false);
  assert.equal(s.events.length,1);
});
test('system inference is low-weight information, not an automatic exception',()=>{
  const s=seed();const e=fact(s,3);
  const r=row(s);assert.equal(r.hasInference,true);assert.equal(r.group.key,'transit');
  assert.equal(r.latestEvidenceAt,e.recorded_at);
});
test('retraction-generated projection reclassifies and drops obsolete update time',()=>{
  const s=seed();const e=fact(s,3);assert.equal(row(s).group.key,'transit');
  apply(s,{action:'retract',target:e.id},'admin');
  assert.equal(row(s).group.key,'waiting');assert.equal(row(s).latestEvidenceAt,null);
  assert.deepEqual(existingRouteFacts(publicState(s),'R1'),{hasHistory:true,hasEffective:false});
});
test('sorting suggestions reflect existing receiving and sending stages only',()=>{
  const s=seed();fact(s,1);
  assert.equal(row(s,'kj','sorting').group.key,'district');
  fact(s,3);assert.equal(row(s,'zg','sorting').group.key,'local');
  assert.equal(row(s,'kj','sorting'),undefined);
  fact(s,5);assert.equal(row(s,'zg','sorting'),undefined);
});
test('sorting host as sender stays waiting until the engine supplies real progress',()=>{
  const s=seed();assert.equal(row(s,'kj','outgoing','R2').group.key,'waiting');
  apply(s,{action:'fact',cycle:s.cycle,fromNode:'sorting:2026:杨浦',toNode:'sorting:2026:徐汇',occurred_at:'2026-09-12'},'kj');
  assert.equal(row(s,'kj','outgoing','R2').group.key,'transit');
  assert.equal(row(s,'kj','outgoing','R2').hasInference,true);
});
test('multiple batches stay separate, with action-relevant entries before complete ones',()=>{
  const s=seed();fact(s,5);fact(s,0,{batch:'补寄一'});
  const rows=dashboard(s).outgoing.filter(r=>r.routeId==='R1');
  assert.equal(rows.length,2);assert.equal(rows[0].batch,'补寄一');assert.equal(rows[1].batch,'首批');
});
test('only the engine conflict flag triggers a conflict view',()=>{
  const s=seed();apply(s,{action:'fact',scope:'origin',related:'yg',kind:'receive',occurred_at:'2026-09-12'},'kj');
  apply(s,{action:'fact',scope:'district',fromDistrict:'杨浦',toDistrict:'徐汇',kind:'send',exclude:['R1'],occurred_at:'2026-09-12'},'kj');
  fact(s,5);assert.equal(row(s).group.key,'attention');assert.equal(row(s).currentLabel,'目标学校已接收');
});
test('derived view has no mutations, no persisted statuses, and hides internal identifiers',()=>{
  const s=seed();fact(s,3);const input=publicState(s),before=structuredClone(input);freeze(input);
  const result=deriveSchoolDashboard(input,'yg');assert.deepEqual(input,before);
  assert.equal(JSON.stringify(result).includes(s.events[0].id),false);
  assert.ok(result.outgoing.every(r=>!('evidence' in r)&&!('index' in r)));
  assert.equal(deriveSchoolDashboard(input,'public').school,null);assert.equal(dashboard(s,'yg').isHub,false);
});
test('inactive registration keeps existing projection visible without claiming logistics cancellation',()=>{
  const s=seed();fact(s,5);s.routes[0].active=false;
  assert.equal(row(s).inactive,true);assert.equal(row(s).group.key,'complete');
});

test('only the next real role can have a todo, not any missing downstream checkpoint',()=>{
  const s=seed();
  assert.equal(row(s,'wy','incoming').action,null);
  assert.equal(row(s,'zg','sorting'),undefined);
  assert.equal(row(s).action.key,'own_send');
  fact(s,0);
  assert.equal(row(s).action,null);
  assert.equal(row(s,'kj','sorting').action.key,'sorting_receive');
  assert.equal(row(s,'zg','sorting'),undefined);
  fact(s,1);
  assert.equal(row(s,'kj','sorting').action.key,'district_send');
  fact(s,2);
  assert.equal(row(s,'kj','sorting'),undefined);
  assert.equal(row(s,'zg','sorting').action.key,'district_receive');
  fact(s,3);
  assert.equal(row(s,'zg','sorting').action.key,'sorting_send');
  assert.equal(row(s,'wy','incoming').action,null);
  fact(s,4);
  assert.equal(row(s,'zg','sorting'),undefined);
  assert.equal(row(s,'wy','incoming').action.key,'own_receive');
  fact(s,5);
  assert.equal(row(s,'wy','incoming').action,null);
});

test('initial sorting-host dispatch is a real todo, with no fake own-role progress',()=>{
  const s=seed();const own=row(s,'kj','outgoing','R2');
  assert.equal(own.action.key,'district_send');
  assert.equal(own.currentLabel,'暂无已确认进度');
  assert.equal(own.hasInference,false);
  assert.equal(row(s,'kj','sorting','R2').group.key,'district');
  assert.equal(s.events.length,0);
});

test('same-district ordinary destination and sorting-host sender keep real next actions',()=>{
  const s=seed();
  apply(s,{action:'addRoute',from:'kj',to:'yg'},'admin');const r=s.routes.at(-1);
  assert.equal(row(s,'kj','sorting',r.id).action.key,'sorting_send');
  apply(s,{action:'fact',scope:'destination',related:'yg',kind:'send',occurred_at:'2026-09-12'},'kj');
  assert.equal(row(s,'yg','incoming',r.id).action.key,'own_receive');
  assert.equal(row(s,'kj','sorting',r.id),undefined);
});

test('no-progress incoming is not attention and only explicit engine conflicts are attention',()=>{
  const s=seed(),view=dashboard(s,'zg');
  assert.equal(view.summary.find(x=>x.key==='attention').count,0);
  assert.ok(view.summary.find(x=>x.key==='unknown').count>0);
  assert.equal(view.sorting.length,0);
  const input=publicState(s);delete input.projections.R1;
  assert.equal(deriveSchoolDashboard(input,'yg').outgoing.find(x=>x.routeId==='R1').group.key,'unknown');
});

test('summary deduplicates school and sorting roles and aggregates batches conservatively',()=>{
  const s=seed();fact(s,5,{route:'R2'});fact(s,5);
  const before=dashboard(s,'kj');
  assert.equal(before.summary.find(x=>x.key==='all').count,new Set(before.related.map(x=>x.routeId)).size);
  assert.equal(before.related.filter(x=>x.routeId==='R2').length,1);
  assert.equal(before.summary.find(x=>x.key==='complete').routeIds.includes('R2'),true);
  fact(s,0,{batch:'补寄一'});
  const after=dashboard(s,'kj');
  assert.equal(after.summary.find(x=>x.key==='complete').routeIds.includes('R1'),false);
  assert.equal(after.summary.find(x=>x.key==='pending').routeIds.includes('R1'),true);
  assert.equal(after.summary.find(x=>x.key==='all').count,before.summary.find(x=>x.key==='all').count);
});

test('inferred completion is not a compulsory backfill todo; retraction restores the real next role',()=>{
  const s=seed(),e=fact(s,3);
  assert.equal(row(s,'kj','sorting'),undefined);
  assert.equal(row(s,'zg','sorting').action.key,'sorting_send');
  apply(s,{action:'retract',target:e.id},'admin');
  assert.equal(row(s,'zg','sorting'),undefined);
  assert.equal(row(s).action.key,'own_send');
});

test('inactive routes and invalid current-cycle topology never become todos',()=>{
  const s=seed();fact(s,1);s.routes[0].active=false;
  assert.equal(row(s,'kj','sorting'),undefined);
  assert.equal(dashboard(s,'kj').summary.find(x=>x.key==='pending').routeIds.includes('R1'),false);
  const input=publicState(seed());input.hubs['杨浦']='yg';
  assert.equal(deriveSchoolDashboard(input,'kj').isHub,false);
  assert.equal(deriveSchoolDashboard(input,'kj').sorting.length,0);
  assert.equal(deriveSchoolDashboard(input,'kj').outgoing.find(x=>x.routeId==='R2').action,null);
});

test('every displayed todo is eligible under the unchanged core, not an optional inferred backfill',()=>{
  const s=seed();
  const descriptions={own_send:'本校发出',own_receive:'本校接收',sorting_receive:'分拣校接收',sorting_send:'分拣校下发',district_send:'跨区交接 · 发出',district_receive:'跨区交接 · 接收'};
  for(let stage=-1;stage<6;stage++){
    if(stage>=0)fact(s,stage);
    for(const school of s.schools){
      for(const r of dashboard(s,school.id).related.filter(x=>x.action)){
        const choices=transferChoices(s,school.id).filter(x=>x.description===descriptions[r.action.key]);
        assert.ok(choices.some(pair=>candidates(s,{cycle:s.cycle,fromNode:pair.from.id,toNode:pair.to.id,batch:r.batch},school.id).some(c=>c.route===r.routeId&&c.eligible&&!publicState(s).projections[r.routeId].find(v=>v.batch===r.batch).steps[c.index].done)),`${school.id} ${r.routeId} ${r.action.key}`);
      }
    }
  }
});

test('fixed perspective filters distinguish receiving todos, sending todos and zero-count groups',()=>{
  const s=seed();fact(s,0);
  const work=dashboard(s,'kj').sorting;
  assert.ok(work.some(x=>x.action.key==='sorting_receive'&&matchesDashboardFilter(x,'pending')));
  assert.equal(work.find(x=>x.routeId==='R1').group.key,'receive');
  assert.equal(matchesDashboardFilter(work.find(x=>x.routeId==='R1'),'district'),false);
  assert.equal(work.filter(x=>matchesDashboardFilter(x,'attention')).length,0);
  assert.deepEqual(dashboardFilters.sorting.map(x=>x[0]),['pending','district','local','attention']);
  assert.ok(dashboardFilters.incoming.some(x=>x[0]==='unknown'));
});

test('a completed first batch plus an unstarted batch is not a completed route',()=>{
  const s=seed();fact(s,2,{batch:'补寄一'});fact(s,5,{batch:'补寄一'});
  const view=dashboard(s,'wy');
  assert.equal(view.summary.find(x=>x.key==='complete').routeIds.includes('R1'),false);
  assert.equal(view.summary.find(x=>x.key==='unknown').routeIds.includes('R1'),true);
  assert.equal(view.summary.find(x=>x.key==='attention').routeIds.includes('R1'),false);
});
