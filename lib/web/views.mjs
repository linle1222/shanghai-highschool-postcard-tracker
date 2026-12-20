import {publicState} from '../engine.mjs';
import {topologyDTO} from '../route-path.mjs';
import {workbenchState} from './workbench-projections.mjs';
import {deriveSchoolDashboard,existingRouteFacts} from '../../src/derive-school-dashboard.mjs';
import {isFormalRouteMode} from '../production/effective-route.mjs';

const school=s=>({id:s.id,name:s.name,district:s.district});
const route=r=>({id:r.id,code:r.code,from:r.from,to:r.to,cycle:r.cycle,active:r.active});
const step=x=>({school:x.school,label:x.label,done:x.done,source:x.source,date:x.date,inferenceReason:x.inferenceReason});
const progress=(views,internal=false)=>views.map(v=>({batch:v.batch,steps:v.steps.map(x=>internal?{...step(x),index:x.index,kind:x.kind,conflict:!!x.conflict}:step(x))}));
// Shared whitelist only; both public endpoints use the exact same DTO mapping.
export {school,route,progress,updatedAt};
function updatedAt(s,id){
  const evidence=new Set(s.projections[id].flatMap(v=>v.steps.flatMap(x=>x.evidence)));
  return s.events.filter(e=>evidence.has(e.id)).map(e=>e.recorded_at).filter(d=>Number.isFinite(Date.parse(d))).sort().at(-1)||null;
}
export function publicView(state){
  const s=publicState(state);
  return {cycle:s.cycle,schools:s.schools.map(school),hubs:Object.fromEntries(Object.entries(s.hubs)),...topologyDTO(s),
    routes:s.routes.map(r=>({...route(r),updatedAt:updatedAt(s,r.id)})),
    projections:Object.fromEntries(s.routes.map(r=>[r.id,progress(s.projections[r.id])]))};
}
export function workbenchView(state,actor){
  const s=workbenchState(state,actor),dashboard=deriveSchoolDashboard(s,actor),ids=new Set(dashboard.related.map(r=>r.routeId));
  const routes=s.routes.filter(r=>ids.has(r.id));
  const dead=new Set(s.events.filter(e=>e.type==='retraction').map(e=>e.target));
  return {cycle:s.cycle,schools:s.schools.map(school),hubs:Object.fromEntries(Object.entries(s.hubs)),...topologyDTO(s),...(isFormalRouteMode(state)?{defaultEligible:true}:{}),
    routes:routes.map(r=>({...route(r),...(r.from===actor?{declaredCount:r.declaredCount}: {})})),
    projections:Object.fromEntries(routes.map(r=>[r.id,progress(s.projections[r.id],true)])),dashboard,
    routeFacts:Object.fromEntries(routes.filter(r=>r.from===actor).map(r=>[r.id,existingRouteFacts(s,r.id)])),
    activity:s.events.filter(e=>e.actor===actor&&e.cycle===s.cycle&&e.type==='fact').map(e=>({id:e.id,kind:e.kind,batch:e.batch,occurred_at:e.occurred_at,recorded_at:e.recorded_at,note:e.note,active:!dead.has(e.id),members:e.members.filter(id=>ids.has(id)),
      inclusion:e.inclusion?{automatic:e.inclusion.automatic.filter(id=>ids.has(id)),excluded:e.inclusion.excluded.filter(id=>ids.has(id)),manual:e.inclusion.manual.filter(m=>ids.has(m.route)).map(m=>({route:m.route,recorded_at:m.recorded_at,missingPrerequisites:m.missingPrerequisites.map(p=>({label:p.label}))}))}:null}))};
}
