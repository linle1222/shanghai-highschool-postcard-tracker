// Request-local presentation selection only. Keep the complete engine input.
import {publicState,batches,project} from '../engine.mjs';
import {resolveRoutePath,sortingNodes} from '../route-path.mjs';
import {requestPathLookup} from '../route-read-scope.mjs';

export function workbenchProjectionRoutes(state,actor){
  // Ambiguous/incomplete reference data cannot establish a safe subset.
  if(!Array.isArray(state.schools)||!Array.isArray(state.routes)||!state.hubs||typeof state.hubs!=='object'||Array.isArray(state.hubs))return null;
  if(new Set(state.schools.map(s=>s.id)).size!==state.schools.length||new Set(state.routes.map(r=>r.id)).size!==state.routes.length)return null;
  const school=state.schools.find(s=>s.id===actor);
  if(!school)return null;
  const ids=new Set(state.schools.map(s=>s.id));
  if(state.routes.some(r=>!ids.has(r.from)||!ids.has(r.to)))return null;
  if(!state.pudongTopology&&state.schools.some(s=>!Object.hasOwn(state.hubs,s.district)||!state.schools.some(h=>h.id===state.hubs[s.district]&&h.district===s.district)))return null;
  try{for(const s of state.schools)resolveRoutePath(state,{from:s.id,to:s.id});}catch{return null;}
  const isHub=state.pudongTopology?sortingNodes(state).some(n=>n.hostSchool===actor):Object.entries(state.hubs).some(([district,host])=>host===actor&&school.district===district);
  try{
    const path=isHub?requestPathLookup(state):null;
    return state.routes.filter(r=>r.cycle===state.cycle&&(r.from===actor||r.to===actor||(isHub&&path(r).some(n=>n.hostSchool===actor))));
  }catch{return null;}
}

export function workbenchState(state,actor){
  const routes=workbenchProjectionRoutes(state,actor);
  if(routes===null)return publicState(state);
  return {...state,projections:Object.fromEntries(routes.map(r=>[r.id,batches(state,r).map(batch=>({batch,steps:project(state,r,batch)}))]))};
}
