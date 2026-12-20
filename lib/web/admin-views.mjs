import {batches,project,activeFacts} from '../engine.mjs';
import {topologyDTO} from '../route-path.mjs';
import {existingRouteFacts} from '../../src/derive-school-dashboard.mjs';
import {isFormalRouteMode} from '../production/effective-route.mjs';

export function adminCatalog(state){
  return {cycle:state.cycle,schools:state.schools.map(s=>({id:s.id,name:s.name,district:s.district})),hubs:{...state.hubs},...topologyDTO(state),...(isFormalRouteMode(state)?{defaultEligible:true}:{})};
}
const routeDTO=r=>({id:r.id,code:r.code,from:r.from,to:r.to,cycle:r.cycle,active:r.active,declaredCount:r.declaredCount});
function factDTO(e,effective){return {id:e.id,type:e.type,cycle:e.cycle,batch:e.batch,actor:e.actor,actor_account:e.actor_account||null,kind:e.kind,scope:e.scope,members:e.members?[...e.members]:[],excluded:e.excluded?[...e.excluded]:[],target:e.target,supersedes:e.supersedes,corrected_by:e.corrected_by,occurred_at:e.occurred_at,recorded_at:e.recorded_at,note:e.note,effective:effective.has(e.id),inclusion:e.inclusion?{automatic:[...e.inclusion.automatic],excluded:[...e.inclusion.excluded],manual:e.inclusion.manual.map(m=>({route:m.route,actor:m.actor,recorded_at:m.recorded_at,missingPrerequisites:m.missingPrerequisites.map(p=>({label:p.label,school:p.school}))}))}:null};}
export function adminRead(state,resource,params){
  const cycle=params.get('cycle')||state.cycle,offset=Number(params.get('offset')||0),limit=Number(params.get('limit')||50);
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('分页参数无效');
  if(resource==='routes'){
    const rows=state.routes.filter(r=>r.cycle===cycle&&(!params.get('from')||r.from===params.get('from'))&&(!params.get('to')||r.to===params.get('to'))&&(!params.get('active')||String(r.active)===params.get('active')));
    return {items:rows.slice(offset,offset+limit).map(r=>({...routeDTO(r),...existingRouteFacts(state,r.id)})),total:rows.length,offset,limit};
  }
  const effective=new Set(activeFacts(state).map(e=>e.id));
  let rows;
  if(resource==='facts')rows=state.events.filter(e=>e.cycle===cycle||e.type==='retraction'&&state.events.some(f=>f.id===e.target&&f.cycle===cycle)).filter(e=>(!params.get('school')||e.actor===params.get('school'))&&(!params.get('route')||e.members?.includes(params.get('route')))&&(!params.get('batch')||e.batch===params.get('batch'))).map(e=>factDTO(e,effective)).reverse();
  else if(resource==='batches'){
    const groups=new Map();for(const e of state.events.filter(e=>e.type==='fact'&&e.cycle===cycle)){const group=groups.get(e.batch)||{batch:e.batch,cycle,facts:0,effectiveFacts:0,routeIds:new Set()};group.facts++;if(effective.has(e.id))group.effectiveFacts++;e.members.forEach(id=>group.routeIds.add(id));groups.set(e.batch,group);}
    rows=[...groups.values()].filter(g=>!params.get('batch')||g.batch===params.get('batch')).map(g=>({batch:g.batch,cycle:g.cycle,facts:g.facts,effectiveFacts:g.effectiveFacts,routes:g.routeIds.size}));
  }else throw Error('查询类型不存在');
  return {items:rows.slice(offset,offset+limit),total:rows.length,offset,limit};
}
export function adminDetail(state,resource,id){
  if(resource==='routes'){
    const route=state.routes.find(r=>r.id===id);if(!route)return null;
    return {route:routeDTO(route),projections:batches(state,route).map(batch=>({batch,steps:project(state,route,batch).map(s=>({index:s.index,kind:s.kind,school:s.school,label:s.label,done:s.done,source:s.source,date:s.date,conflict:!!s.conflict,inferenceReason:s.inferenceReason}))})),...existingRouteFacts(state,id)};
  }
  const fact=state.events.find(e=>e.id===id);return fact?factDTO(fact,new Set(activeFacts(state).map(e=>e.id))):null;
}
