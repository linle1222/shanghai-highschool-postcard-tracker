import {batches,project} from '../engine.mjs';
import {school,route,progress,updatedAt} from './views.mjs';
import {AuthError} from '../auth/errors.mjs';
import {topologyDTO} from '../route-path.mjs';
import {isFormalRouteMode,resolveEffectiveRoute} from '../production/effective-route.mjs';

export function publicMetadata(state){
 return {cycle:state.cycle,schools:state.schools.map(school),hubs:Object.fromEntries(Object.entries(state.hubs)),...topologyDTO(state),...(isFormalRouteMode(state)?{defaultEligible:true}:{}),defaultRouteId:state.routes[0]?.id??null};
}
export function findPublicRoute(state,selector){
 const found=state.routes.filter(r=>selector.id!==undefined?r.id===selector.id:r.cycle===selector.cycle&&r.from===selector.from_school&&r.to===selector.to_school);
 if(found.length>1)throw new AuthError(409,'ROUTE_AMBIGUOUS','服务暂时不可用，请稍后重试');
 if(!found.length){
  if(selector.id===undefined&&selector.cycle===state.cycle){const effective=resolveEffectiveRoute(state,selector.from_school,selector.to_school);if(effective&&!effective.materialized)return effective.route;}
  throw new AuthError(404,'ROUTE_NOT_FOUND','系统中尚未创建此邮路。若你确认该邮路应存在，请联系本校外联部或活动管理员。');
 }
 return found[0];
}
export function publicRouteView(state,selector){
 const r=findPublicRoute(state,selector);
 // Keep the entire original engine input, including all facts and references.
 const views=batches(state,r).map(batch=>({batch,steps:project(state,r,batch)}));
 if(r.id===null)return {cycle:state.cycle,schools:state.schools.map(school),hubs:{...state.hubs},...topologyDTO(state),
  routes:[{...route(r),materialized:false,updatedAt:null}],projections:{},virtualProjection:progress(views)};
 const context={...state,projections:{[r.id]:views}};
 return {cycle:state.cycle,schools:state.schools.map(school),hubs:Object.fromEntries(Object.entries(state.hubs)),...topologyDTO(state),
  routes:[{...route(r),updatedAt:updatedAt(context,r.id)}],projections:{[r.id]:progress(views)}};
}
