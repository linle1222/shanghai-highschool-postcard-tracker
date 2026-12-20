import {dashboardTransferChoices} from '../../src/dashboard-transfer-choices.mjs';
import {school,progress} from './views.mjs';
import {topologyDTO,sortingNodes,resolveRoutePath} from '../route-path.mjs';
import {isFormalRouteMode,resolveEffectiveRoute} from '../production/effective-route.mjs';
import {resolveCompound} from '../operations/compound-resolver.mjs';
import {steps,candidates,batches,project} from '../engine.mjs';
import {AuthError} from '../auth/errors.mjs';

export function nodeWorkbenchCatalog(state,actor){
  if(!isFormalRouteMode(state)||!state.schools.some(s=>s.id===actor))throw new AuthError(403,'NODE_WORKBENCH_UNAVAILABLE','本届未启用节点交接');
  const ownNodes=sortingNodes(state).filter(n=>n.hostSchool===actor),operations=[];
  for(const choice of dashboardTransferChoices(state,actor)){
    const {from,to,description}=choice,edge={fromNode:from.id,toNode:to.id};
    if(from.type==='school'&&from.schoolId===actor||to.type==='school'&&to.schoolId===actor)operations.push({...edge,group:'own',label:description,fromName:from.name,toName:to.name,scope:{type:'edge'}});
    else {
      operations.push({...edge,group:'sorting',label:description,fromName:from.name,toName:to.name,scope:{type:'edge'}});
      if(from.hostSchool===actor)operations.push({...edge,group:'own',label:'本校自身邮件 · 寄出',fromName:from.name,toName:to.name,scope:{type:'origin',school:actor}});
      if(to.hostSchool===actor)operations.push({...edge,group:'own',label:'本校自身邮件 · 接收',fromName:from.name,toName:to.name,scope:{type:'destination',school:actor}});
    }
  }
  return {nodeCatalog:true,defaultEligible:true,cycle:state.cycle,schools:state.schools.map(school),hubs:{...state.hubs},...topologyDTO(state),actor,ownNodes,operations};
}

export function schoolCompoundPlan(command){return {reason:command.note||'学校确认现实节点交接',items:[{type:'compound_node',command}]};}
export function compoundCandidatePage(state,plan,account,offset=0,limit=50){
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new AuthError(400,'INVALID_PAGE','分页参数无效');
  const r=resolveCompound(state,plan,account);
  return {description:r.description,total:r.rows.length,offset,limit,summary:{theoretical:r.theoreticalCount,final:r.memberCount,existing:r.existingCount,missing:r.newCount},
    rows:r.rows.slice(offset,offset+limit).map(({key,from,to,routeId,materialized,inactive,index,eligible,overrideable,reason,missingPrerequisites})=>({key,from,to,routeId,materialized,inactive,index,eligible,overrideable,reason,missingPrerequisites}))};
}

export function nodePairView(state,from,to,actor){
  const effective=resolveEffectiveRoute(state,from,to);
  if(!effective)throw new AuthError(404,'ROUTE_NOT_FOUND','邮路不存在');
  const r=effective.route,path=resolveRoutePath(state,r);
  if(r.from!==actor&&r.to!==actor&&!path.some(n=>n.hostSchool===actor))throw new AuthError(403,'PAIR_FORBIDDEN','此方向不属于本校交接职责');
  const context=effective.materialized?state:{...state,routes:[...state.routes,r]};
  const actions=steps(context,r).flatMap((step,index)=>candidates(context,{cycle:state.cycle,scope:'route',route:r.id,index,kind:step.kind,batch:'首批'},actor).length?[{index,kind:step.kind,label:step.label,school:step.school}]:[]);
  const dead=new Set(state.events.filter(e=>e.type==='retraction').map(e=>e.target));
  return {cycle:state.cycle,from,to,routeId:r.id,code:r.code??null,active:r.active,materialized:effective.materialized,actions,
    views:progress(batches(context,r).map(batch=>({batch,steps:project(context,r,batch)})),true),
    history:effective.materialized?state.events.filter(e=>e.type==='fact'&&e.cycle===state.cycle&&e.actor===actor&&e.members.includes(r.id)).map(e=>({id:e.id,kind:e.kind,batch:e.batch,occurred_at:e.occurred_at,recorded_at:e.recorded_at,active:!dead.has(e.id)})):[]};
}
