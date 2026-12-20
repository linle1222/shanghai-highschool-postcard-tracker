import {SCHOOLS_2026} from './schools-2026.mjs';

export const ROUTE_ELIGIBILITY_2026='formal-2026-all-pairs-v1';
export function isFormalRouteMode(state){
  return state.cycle==='2026'&&state.routeEligibility===ROUTE_ELIGIBILITY_2026&&
    state.schools.length===SCHOOLS_2026.length&&new Set(state.schools.map(s=>s.id)).size===SCHOOLS_2026.length&&
    SCHOOLS_2026.every(expected=>state.schools.some(s=>s.id===expected.id&&s.name===expected.name&&s.district===expected.district));
}
export function isRouteEligible(state,from,to){
  return isFormalRouteMode(state)&&from!==to&&SCHOOLS_2026.some(s=>s.id===from)&&SCHOOLS_2026.some(s=>s.id===to);
}
export function resolveEffectiveRoute(state,from,to){
  const matches=state.routes.filter(r=>r.cycle===state.cycle&&r.from===from&&r.to===to);
  if(matches.length>1)throw Error('邮路组合重复，须核查');
  if(matches.length)return {materialized:true,route:matches[0]};
  if(!isRouteEligible(state,from,to))return null;
  return {materialized:false,route:{id:null,from,to,cycle:state.cycle,active:true}};
}
// Only an allocation supplied by the existing durable server allocator is accepted.
// Count is intentionally absent, not zero or a sentinel.
export function materializeFirstRoute(state,from,to,allocation){
  if(!isRouteEligible(state,from,to))throw Error('请选择正式2026名单中的两所不同学校');
  if(state.routes.some(r=>r.cycle===state.cycle&&r.from===from&&r.to===to))throw Error('该邮路已产生业务记录，请重新预览现有邮路');
  const {id,code}=allocation||{};
  if(!/^R[1-9][0-9]{0,8}$/.test(id)||code!==`SH26-${id.slice(1).padStart(3,'0')}`)throw Error('首次事实需要服务器持久编号预留');
  if(state.routes.some(r=>r.id===id||r.code===code))throw Error('预留编号冲突');
  const route={id,code,from,to,cycle:state.cycle,active:true};
  state.routes.push(route);
  return route;
}
