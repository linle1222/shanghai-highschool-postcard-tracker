import {apply,candidates} from '../engine.mjs';
import {identifyTransfer} from '../logistics.mjs';
import {requestPathLookup} from '../route-read-scope.mjs';
import {isFormalRouteMode,materializeFirstRoute} from '../production/effective-route.mjs';
import {AuthError} from '../auth/errors.mjs';
import {COMPOUND_2026} from './compound-policy.mjs';

const reject=message=>new AuthError(409,'COMPOUND_REJECTED',message);
export const compoundPairKey=(from,to)=>`${from}>${to}`;
const fields=(value,allowed)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))throw reject('交接范围字段无效');};
const text=(value,max)=>{if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f]/.test(value))throw reject('请填写有效交接资料');};
const list=value=>{if(!Array.isArray(value)||new Set(value).size!==value.length||value.some(k=>typeof k!=='string'))throw reject('异常方向清单无效');return value;};

// This resolver has no allocation, clocks, event IDs or persistent side effects.
// Temporary pair keys exist only in the read-only Engine input, never in Fact IDs.
export function resolveCompound(state,plan,account){
  fields(plan,['items','reason','evidence']);text(plan.reason,2000);
  if(plan.evidence!==undefined)text(plan.evidence,4000);
  if(!isFormalRouteMode(state)||plan.items?.length!==1||plan.items[0]?.type!=='compound_node')throw reject('节点交接只适用于正式2026独立计划');
  const item=plan.items[0];fields(item,['type','businessSchool','command']);
  const admin=account.role==='organizer_admin';
  if(!admin&&account.role!=='school')throw reject('无交接权限');
  const actor=admin?item.businessSchool:account.school_id;
  if(!state.schools.some(s=>s.id===actor)||!admin&&item.businessSchool!==undefined&&item.businessSchool!==actor)throw reject('交接主体无效');
  if(admin)text(plan.evidence,4000);
  const c=item.command;
  fields(c,['cycle','fromNode','toNode','scope','batch','occurred_at','note','reportMissing','forceInclude','exclude','overrideConfirmed','scopeConfirmed']);
  if(c.cycle!==state.cycle||c.scopeConfirmed!==true)throw reject('请明确确认本次现实交接的业务范围');
  text(c.batch,200);text(c.occurred_at,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(c.occurred_at)||Number.isNaN(Date.parse(c.occurred_at))||new Date(c.occurred_at).toISOString().slice(0,10)!==c.occurred_at)throw reject('实际发生日期无效');
  if(c.note!==undefined&&c.note!=='')text(c.note,2000);
  for(const key of ['reportMissing','overrideConfirmed'])if(c[key]!==undefined&&typeof c[key]!=='boolean')throw reject('人工确认标记无效');
  const scope=c.scope;fields(scope,['type','school','district','node','from','to']);
  const shapes={edge:['type'],origin:['type','school'],destination:['type','school'],originDistrict:['type','district'],destinationAssignment:['type','node'],pair:['type','from','to']};
  if(!shapes[scope.type]||Object.keys(scope).sort().join()!==shapes[scope.type].sort().join())throw reject('请选择明确的交接范围');
  if(['origin','destination'].includes(scope.type)&&!state.schools.some(s=>s.id===scope.school))throw reject('范围学校无效');
  if(scope.type==='originDistrict'&&!state.schools.some(s=>s.district===scope.district))throw reject('来源区无效');
  if(scope.type==='pair'&&(scope.from===scope.to||![scope.from,scope.to].every(id=>state.schools.some(s=>s.id===id))))throw reject('邮路方向无效');
  let mapping;try{mapping=identifyTransfer(state,c,actor);}catch(e){throw reject(e.message);}
  const pathFor=requestPathLookup(state),pairs=[],byPair=new Map();
  for(const r of state.routes.filter(r=>r.cycle===state.cycle)){
    const key=compoundPairKey(r.from,r.to);if(byPair.has(key))throw reject('既存邮路组合重复，须核查');byPair.set(key,r);
  }
  let union=0;
  for(const from of state.schools)for(const to of state.schools){
    if(from.id===to.id)continue;
    const pair={from:from.id,to:to.id},path=pathFor(pair);
    if(from.id===actor||to.id===actor||path.some(n=>n.hostSchool===actor))union++;
    const onEdge=mapping.scope==='origin'?from.id===mapping.related:mapping.scope==='destination'?to.id===mapping.related:path.some((n,i)=>n.id===mapping.fromNode.id&&path[i+1]?.id===mapping.toNode.id);
    if(!onEdge)continue;
    const selected=scope.type==='edge'||scope.type==='origin'&&from.id===scope.school||scope.type==='destination'&&to.id===scope.school||scope.type==='originDistrict'&&from.district===scope.district||scope.type==='destinationAssignment'&&path.at(-1).id===scope.node||scope.type==='pair'&&from.id===scope.from&&to.id===scope.to;
    if(!selected)continue;
    const key=compoundPairKey(from.id,to.id),existing=byPair.get(key);
    pairs.push({key,...pair,existing:existing||null,route:existing||{...pair,id:`virtual:${key}`,cycle:state.cycle,active:true}});
  }
  if(!pairs.length)throw reject('所选范围不经过该真实交接边');
  const engineCommand={action:'fact',cycle:c.cycle,fromNode:c.fromNode,toNode:c.toNode,batch:c.batch.trim(),occurred_at:c.occurred_at,note:c.note,reportMissing:c.reportMissing};
  // Narrowed context is used ONLY to ask the original Engine about candidates.
  const raw=candidates({...state,routes:pairs.map(p=>p.route)},engineCommand,actor),byId=new Map(raw.map(r=>[r.route,r]));
  const rows=pairs.map(p=>({key:p.key,from:p.from,to:p.to,routeId:p.existing?.id??null,materialized:!!p.existing,inactive:p.route.active!==true,...(byId.get(p.route.id)||{eligible:false,overrideable:false,reason:p.route.active!==true?'邮路已停用':'本校无此节点操作职责',missingPrerequisites:[]})}));
  const excluded=list(c.exclude||[]),forced=list(c.forceInclude||[]);
  if(excluded.some(k=>!rows.some(r=>r.key===k&&(r.eligible||r.overrideable)))||forced.some(k=>!rows.some(r=>r.key===k&&r.overrideable)||excluded.includes(k)))throw reject('异常选择不属于本次有权限的候选方向');
  if(forced.length&&c.overrideConfirmed!==true)throw reject('请明确确认前置不足的方向实际随本批交接');
  const final=rows.filter(r=>(r.eligible||forced.includes(r.key))&&!excluded.includes(r.key));
  if(final.length>COMPOUND_2026.maxMembers)throw reject('本次范围超过2026已审核成员上限');
  const missing=final.filter(r=>!r.materialized);
  if(missing.length>COMPOUND_2026.maxNewRoutes)throw reject('新增邮路超过2026已审核上限');
  return {actor,scope,description:mapping.description,engineCommand,rows,final,missing,union,
    theoreticalCount:pairs.length,existingCount:final.length-missing.length,newCount:missing.length,memberCount:final.length};
}

export function evaluateCompound(state,plan,account,{allocations={},requestId='preview'}={}){
  const resolved=resolveCompound(state,plan,account);
  if(!resolved.memberCount)throw reject('本次没有可确认成员，请核对前置条件和人工纳入选择');
  const next=structuredClone(state),ids=new Map(next.routes.filter(r=>r.cycle===state.cycle).map(r=>[compoundPairKey(r.from,r.to),r.id]));
  if(Object.keys(allocations).length!==resolved.newCount)throw reject('持久号码预留与新增成员不一致');
  for(const [i,row] of resolved.missing.entries())ids.set(row.key,materializeFirstRoute(next,row.from,row.to,allocations[i]).id);
  const members=resolved.final.map(r=>ids.get(r.key)),wanted=new Set(members);
  // Final authorization and apply see the entire real state, not a narrowed view.
  const command={...resolved.engineCommand,overrideConfirmed:plan.items[0].command.overrideConfirmed,
    forceInclude:(plan.items[0].command.forceInclude||[]).map(key=>ids.get(key)),expectedRevision:next.events.length,requestId:`compound:${account.id}:${requestId}`};
  const options=candidates(next,command,resolved.actor);
  command.exclude=options.filter(r=>!wanted.has(r.route)).map(r=>r.route);
  const result=apply(next,command,resolved.actor);
  if(!result.event||result.event.members.length!==members.length||result.event.members.some(id=>!wanted.has(id)))throw reject('Engine实际成员与确认范围不一致，未提交');
  // Scope fencing uses Engine exclusions during validation, but an unrelated
  // existing route was NOT reported absent from this physical shipment. Keep
  // only real in-scope exclusions/indices in the new Fact's member snapshot;
  // otherwise later evidence could falsely flag an out-of-scope route conflict.
  const scopeIds=new Set(resolved.rows.map(row=>ids.get(row.key)).filter(Boolean));
  result.event.indices=Object.fromEntries(Object.entries(result.event.indices).filter(([id])=>scopeIds.has(id)));
  result.event.excluded=result.event.excluded.filter(id=>scopeIds.has(id));
  result.event.inclusion.excluded=[...result.event.excluded];
  result.event.actor_account=account.id;
  return {state:next,resolved,event:result.event,message:result.message};
}
