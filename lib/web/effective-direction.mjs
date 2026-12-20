import {resolveEffectiveRoute,isRouteEligible} from '../production/effective-route.mjs';
import {steps,candidates} from '../engine.mjs';
import {AuthError} from '../auth/errors.mjs';

export function directionView(state,from,to,actor){
 if(!isRouteEligible(state,from,to))throw new AuthError(409,'PAIR_INELIGIBLE','请选择正式2026名单中的两所不同学校');
 const effective=resolveEffectiveRoute(state,from,to),r=effective.route;
 const context=effective.materialized?state:{...state,routes:[...state.routes,r]};
 const actions=steps(context,r).flatMap((step,index)=>{
  const rows=candidates(context,{cycle:state.cycle,scope:'route',route:r.id,index,kind:step.kind,batch:'首批'},actor);
  return rows.length?[{index,kind:step.kind,label:step.label,school:step.school}]:[];
 });
 if(!actions.length)throw new AuthError(403,'PAIR_FORBIDDEN','本校无权处理此方向的节点');
 return {cycle:state.cycle,from,to,routeId:r.id,materialized:effective.materialized,actions};
}
