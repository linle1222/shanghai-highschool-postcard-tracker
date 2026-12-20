// Read-only presentation. Reuse existing topology/folding metadata, never project or apply facts.
import {foldedIndices} from '../lib/logistics.mjs';
import {resolveRoutePath,sortingNodes} from '../lib/route-path.mjs';
import {dashboardTransferChoices as transferChoices} from './dashboard-transfer-choices.mjs';
const category=(key,label,priority=1)=>({key,label,priority});
const attention=category('attention','需关注',0);
const unknown=category('unknown','暂无进度',2);
const missing=steps=>!Array.isArray(steps)||steps.length===0;
const conflict=steps=>steps.some(x=>x.conflict);
const latestPosition=steps=>steps.reduce((last,x,i)=>x.done?i:last,-1);

export function classifyOutgoingRoute(route,projection){
  const p=projection?.steps;
  if(missing(p))return unknown;
  if(conflict(p))return attention;
  if(p.at(-1).done)return category('complete','已到达',3);
  const last=latestPosition(p);
  if(last<0)return category('waiting','待发出',0);
  if(last<=1)return category('departed','已发往 / 已交本区分拣节点');
  return category('transit','经转 / 运输中');
}
export function classifyIncomingRoute(route,projection){
  const p=projection?.steps;
  if(missing(p))return unknown;
  if(conflict(p))return attention;
  if(p.at(-1).done)return category('complete','本校已接收',3);
  if(p.at(-2)?.done)return category('dispatched','已向本校发出',0);
  if(p.at(-3)?.done)return category('local','已到本区分拣环节');
  if(latestPosition(p)<0)return unknown;
  return category('transit','运输中');
}
export function classifySortingRoute(route,projection,action){
  const p=projection?.steps;
  if(!missing(p)&&conflict(p))return attention;
  if(action?.key==='district_send')return category('district','待跨区发出',0);
  if(action?.key==='sorting_send')return category('local','待向本区学校发出',0);
  if(action?.sorting)return category('receive','待接收确认',0);
  return null; // In-transit, unstarted and completed routes are not sorting work.
}

// This does not decide eligibility for manual overrides or optional backfills.
// Only the FIRST unfinished, non-folded role can be a normal next-step todo.
export function deriveNextSchoolAction(state,route,projection,actor,choices=transferChoices(state,actor)){
  const p=projection?.steps;
  if(!route.active||route.cycle!==state.cycle||missing(p)||conflict(p)||p.at(-1).done)return null;
  const a=state.schools.find(x=>x.id===route.from),b=state.schools.find(x=>x.id===route.to);
  if(!a||!b||p[0].school!==route.from||p.at(-1).school!==route.to)return null;
  let path;try{path=resolveRoutePath(state,route);}catch{return null;}
  // Fail closed for a stale Projection after a configuration change.
  if(p.length!==2*path.length+2||path.some((n,j)=>p[2*j+1].school!==n.hostSchool||p[2*j+2].school!==n.hostSchool))return null;
  const folded=new Set(foldedIndices(state,route));
  const i=p.findIndex((step,index)=>!step.done&&!folded.has(index));
  if(i<0||p[i].school!==actor||p.slice(i+1).some(x=>x.done))return null;
  if(!p.slice(0,i).every((step,index)=>step.done||folded.has(index)))return null;
  const schoolNode=id=>`school:${state.cycle}:${id}`;
  let from,to,key,label;
  if(i<2){
    from=schoolNode(route.from);to=path[0].id;
    key=i===0?'own_send':'sorting_receive';label=i===0?'待本校发出':'待接收本区学校来件';
  }else if(i>=p.length-2){
    from=path.at(-1).id;to=schoolNode(route.to);
    key=i===p.length-2?'sorting_send':'own_receive';label=i===p.length-2?'待向本区学校发出':'待本校接收确认';
  }else{
    const edge=Math.floor((i-2)/2);
    from=path[edge].id;to=path[edge+1].id;
    key=i%2===0?'district_send':'district_receive';label=i%2===0?'待跨区发出':'待接收外区来件';
  }
  // Existing node authority must also allow this real handoff; no self-handoffs.
  if(!choices.some(pair=>pair.from.id===from&&pair.to.id===to))return null;
  return {key,label,sorting:!key.startsWith('own_')};
}

export const dashboardFilters={
  outgoing:[['all','全部'],['waiting','待发出'],['departed','已发往 / 已交本区分拣节点'],['transit','经转 / 运输中'],['complete','已到达'],['attention','需关注'],['unknown','暂无进度']],
  incoming:[['all','全部'],['transit','运输中'],['local','已到本区分拣环节'],['dispatched','已向本校发出'],['complete','本校已接收'],['attention','需关注'],['unknown','暂无进度']],
  sorting:[['pending','待本校处理'],['district','待跨区发出'],['local','待向本区学校发出'],['attention','需关注']]
};

export const matchesDashboardFilter=(row,key)=>key==='all'||(key==='pending'?!!row.action:row.group.key===key);

function summarize(rows){
  const groups=new Map();
  for(const row of rows){const entries=groups.get(row.routeId)||[];entries.push(row);groups.set(row.routeId,entries);}
  const items=[['all','与本校有关的邮路'],['pending','待本校处理'],['transit','流转中'],['complete','已完成'],['attention','需关注'],['unknown','暂无进度'],['inactive','已停用登记']].map(([key,label])=>({key,label,routeIds:[],count:0}));
  for(const [id,entries] of groups){
    const key=entries[0].inactive?'inactive':entries.some(x=>x.group.key==='attention')?'attention':entries.some(x=>x.action)?'pending':entries.every(x=>x.complete)?'complete':entries.some(x=>x.hasProgress&&!x.complete)?'transit':'unknown';
    items[0].routeIds.push(id);items.find(x=>x.key===key).routeIds.push(id);
  }
  return items.map(x=>({...x,count:x.routeIds.length}));
}

export function existingRouteFacts(state,routeId){
  const events=state.events||[],retracted=new Set(events.filter(e=>e.type==='retraction').map(e=>e.target));
  const history=events.filter(e=>e.type==='fact'&&e.members?.includes(routeId));
  return {hasHistory:history.length>0,hasEffective:history.some(e=>!retracted.has(e.id))};
}

export function deriveSchoolDashboard(state,actor){
  const school=state.schools.find(x=>x.id===actor);
  const hubDistricts=school?(state.pudongTopology?sortingNodes(state).filter(n=>n.hostSchool===actor).map(n=>n.district):Object.entries(state.hubs).filter(([district,host])=>host===actor&&school.district===district).map(([district])=>district)):[];
  const result={school:school?{id:school.id,name:school.name}:null,isHub:hubDistricts.length>0,outgoing:[],incoming:[],sorting:[],related:[],summary:summarize([])};
  if(!school)return result;
  const eventMap=new Map((state.events||[]).map(e=>[e.id,e]));
  const choices=transferChoices(state,actor);
  const build=(route,projection,group,action)=>{
    const p=projection?.steps||[],last=p.filter(x=>x.done).at(-1);
    // Evidence IDs are only used to resolve current support timestamps, never displayed.
    const dates=p.flatMap(x=>x.evidence||[]).map(id=>eventMap.get(id)?.recorded_at).filter(d=>typeof d==='string'&&Number.isFinite(Date.parse(d)));
    const latest=dates.length?dates.reduce((a,b)=>Date.parse(a)>=Date.parse(b)?a:b):null;
    return {routeId:route.id,fromName:state.schools.find(x=>x.id===route.from)?.name||'学校资料缺失',toName:state.schools.find(x=>x.id===route.to)?.name||'学校资料缺失',batch:projection?.batch||'批次资料缺失',group,
      currentLabel:last?.label||(p.length?'暂无已确认进度':'暂无可用进度资料'),hasInference:p.some(x=>x.source==='系统推断'),latestEvidenceAt:latest,inactive:route.active===false,
      action,hasProgress:!!last,complete:!!p.at(-1)?.done};
  };
  for(const route of state.routes.filter(r=>r.cycle===state.cycle)){
    const views=state.projections?.[route.id]?.length?state.projections[route.id]:[null];
    for(const view of views){
      const outgoing=route.from===actor,incoming=route.to===actor;
      const sorting=result.isHub&&view?.steps?.slice(1,-1).some(x=>x.school===actor);
      if(!outgoing&&!incoming&&!sorting)continue;
      const action=deriveNextSchoolAction(state,route,view,actor,choices);
      const outgoingGroup=classifyOutgoingRoute(route,view),incomingGroup=classifyIncomingRoute(route,view);
      const sortingGroup=sorting?classifySortingRoute(route,view,action):null;
      if(outgoing)result.outgoing.push(build(route,view,outgoingGroup,action));
      if(incoming)result.incoming.push(build(route,view,incomingGroup,action));
      if(sortingGroup&&route.active)result.sorting.push(build(route,view,sortingGroup,action));
      const group=sortingGroup||(outgoing?outgoingGroup:incoming?incomingGroup:view?.steps?.at(-1)?.done?category('complete','已完成',3):view?.steps?.some(x=>x.done)?category('transit','流转中'):unknown);
      result.related.push(build(route,view,group,action));
    }
  }
  const compare=(a,b)=>(Number(a.inactive)-Number(b.inactive))||(Number(!!b.action)-Number(!!a.action))||(a.group.priority-b.group.priority)||a.fromName.localeCompare(b.fromName,'zh-CN')||a.toName.localeCompare(b.toName,'zh-CN')||a.batch.localeCompare(b.batch,'zh-CN');
  for(const key of ['outgoing','incoming','sorting','related'])result[key].sort(compare);
  result.summary=summarize(result.related);
  return result;
}
