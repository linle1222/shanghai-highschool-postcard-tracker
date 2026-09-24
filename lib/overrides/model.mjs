// Pure display-layer rules. Never writes state, applies Facts or alters Projection.
import {activeFacts,batches,project,steps} from '../engine.mjs';
import {hash,canonical} from '../operations/plan.mjs';
import {AuthError} from '../auth/errors.mjs';
import {randomUUID} from 'node:crypto';

export const targetKey=(cycle,route,batch)=>JSON.stringify([cycle,route,batch]);
const reject=message=>new AuthError(409,'OVERRIDE_REJECTED',message);
const fields=(v,allowed)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))throw reject('人工调整字段无效');};
const text=v=>{if(typeof v!=='string'||!v.trim()||v.length>4000||/[\u0000-\u001f]/.test(v))throw reject('请填写调整原因和核实依据');};
const ordered=a=>[...new Map(a.map(v=>[hash(v),v])).entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,v])=>v);
export function evidenceFor(state,routeId,batch){
  const route=state.routes.find(r=>r.id===routeId);if(!route)return {missing:true};
  const path=steps(state,route).map(s=>({school:s.school,kind:s.kind}));
  const facts=activeFacts(state).filter(e=>e.cycle===route.cycle&&e.batch===batch&&(e.members.includes(routeId)||e.excluded?.includes(routeId)));
  return {cycle:route.cycle,from:route.from,to:route.to,path,known:batches(state,route).includes(batch),
    members:ordered(facts.filter(e=>e.members.includes(routeId)).map(e=>({index:e.indices[routeId],kind:e.kind,actor:e.actor,date:e.occurred_at}))),
    excluded:ordered(facts.filter(e=>e.excluded?.includes(routeId)).map(e=>({index:e.indices[routeId],kind:e.kind,actor:e.actor,date:e.occurred_at}))),
    conflicts:project(state,route,batch).filter(s=>s.conflict).map(s=>s.index),
    references:facts.map(e=>e.id).sort()};
}
export function reviewReasons(row,current){
  const base=row.baseline,out=[];
  if(current.missing||hash(current.path)!==hash(base.path)||current.from!==base.from||current.to!==base.to)return ['物流目标或节点路径已变化'];
  if(base.known&&!current.known)out.push('逻辑批次暂时不再存在有效依据');
  const memberSet=new Set(current.members.map(hash)),baseSet=new Set(base.members.map(hash));
  if(base.members.some(m=>!memberSet.has(hash(m))))out.push('已核实的物流依据被撤销、排除或实质替代');
  if(current.members.some(m=>m.index>row.stage&&!baseSet.has(hash(m))))out.push('出现此前未核实的下游物流进展');
  const exclusions=new Set(base.excluded.map(hash));
  if(current.excluded.some(m=>m.index<=row.stage&&!exclusions.has(hash(m))))out.push('出现影响人工结论的排除记录');
  if(current.conflicts.some(i=>!base.conflicts.includes(i)))out.push('系统记录出现新的明确矛盾');
  return out;
}
export function checkOverrides(state,rows,{operationId,now=new Date().toISOString()}={}){
  const next=structuredClone(rows),history=[];
  for(const row of next){
    if(!['active','needs_review'].includes(row.status)||row.cycle!==state.cycle)continue;
    const reasons=reviewReasons(row,evidenceFor(state,row.route,row.batch));
    if(row.status==='active'&&reasons.length){row.status='needs_review';row.revision++;row.reviewReasons=reasons;history.push({id:randomUUID(),key:row.key,overrideId:row.overrideId,action:'needs_review',actor:'system',at:now,operationId,reasons});}
  }
  return {rows:next,records:[],history,changed:hash(next)!==hash(rows)};
}
export function isOverridePlan(plan){return Array.isArray(plan?.items)&&plan.items.some(i=>i?.type==='override');}
export function targetVersions(plan,rows){
  const keys=[...new Set((plan.items||[]).flatMap(i=>(i.command?.targets||[]).map(t=>targetKey(i.command.cycle,t.route,t.batch))))].sort();
  return keys.map(key=>({key,revision:rows.find(r=>r.key===key)?.revision||0,overrideId:rows.find(r=>r.key===key)?.overrideId||null}));
}
export function evaluateOverrides(state,rows,plan,account,{operationId,logisticsVersion,now=new Date().toISOString()}={}){
  if(account.role!=='organizer_admin')throw new AuthError(403,'FORBIDDEN','仅组织管理员可以人工调整展示');
  fields(plan,['items','reason','evidence']);text(plan.reason);text(plan.evidence);
  if(!Array.isArray(plan.items)||!plan.items.length||plan.items.length>100)throw reject('每个计划须为 1–100 个项目');
  const next=structuredClone(rows),records=[],history=[],results=[],seen=new Set();
  for(const item of plan.items){
    fields(item,['type','command']);if(item.type!=='override')throw reject('物流操作与人工调整必须分别提交');
    const c=item.command;fields(c,['action','cycle','scope','targets']);
    if(c.cycle!==state.cycle||!['route','batch'].includes(c.scope)||!['create','replace','reconfirm','revoke'].includes(c.action))throw reject('只允许当前届次的有效调整操作');
    if(!Array.isArray(c.targets)||!c.targets.length||c.targets.length>1000)throw reject('请明确列出逻辑批次目标');
    if(c.scope==='route'&&new Set(c.targets.map(t=>t.route)).size!==1)throw reject('邮路范围只能选择一条邮路');
    const id=randomUUID(),record={id,operationId,account:account.id,cycle:state.cycle,scope:c.scope,reason:plan.reason,evidence:plan.evidence,at:now,logisticsVersion,targets:[]};
    for(const t of c.targets){
      fields(t,['route','batch','stage']);if(typeof t.batch!=='string'||!t.batch||typeof t.route!=='string')throw reject('逻辑批次目标无效');
      const key=targetKey(c.cycle,t.route,t.batch);if(seen.has(key))throw reject('同一计划不能重复操作同一逻辑批次');seen.add(key);
      const route=state.routes.find(r=>r.id===t.route&&r.cycle===c.cycle);if(!route)throw reject('邮路不在当前届次');
      const old=next.find(r=>r.key===key),live=old&&['active','needs_review'].includes(old.status);
      if(c.action==='create'&&live)throw reject('目标已有调整，请明确替代');
      if(c.action!=='create'&&!live)throw reject('目标没有可复核、撤销或替代的调整');
      const basis=evidenceFor(state,t.route,t.batch),stage=c.action==='reconfirm'||c.action==='revoke'?old.stage:t.stage;
      if(c.action==='create'&&!basis.known)throw reject('只能为当前已知逻辑批次创建调整');
      const path=steps(state,route);
      if(!Number.isInteger(stage)||stage< -1||stage>=path.length)throw reject('请选择既有路径中的展示阶段');
      if(old)history.push({id:randomUUID(),operationId,key,overrideId:old.overrideId,action:c.action==='replace'?'superseded':c.action==='revoke'?'revoked':'reconfirmed',actor:account.id,at:now,reason:plan.reason});
      const row={key,cycle:c.cycle,route:t.route,batch:t.batch,overrideId:c.action==='reconfirm'||c.action==='revoke'?old.overrideId:id,
        stage,label:stage===-1?'暂无已核实进度':path[stage].label,status:c.action==='revoke'?'revoked':'active',revision:(old?.revision||0)+1,
        baseline:c.action==='revoke'?old.baseline:basis,logisticsVersion,reviewReasons:[],confirmedAt:now};
      const at=next.findIndex(r=>r.key===key);if(at<0)next.push(row);else next[at]=row;
      record.targets.push({...t,stage,key,before:old||null,after:row});
      if(c.action==='create'||c.action==='replace')history.push({id:randomUUID(),operationId,key,overrideId:id,action:'created',actor:account.id,at:now,reason:plan.reason});
      results.push({index:results.length,type:'override',message:`${route.id} · 逻辑批次 ${t.batch}：${c.action==='revoke'?'撤销人工调整，恢复系统计算':row.label}`,rows:[],members:[],target:{route:t.route,batch:t.batch},system:project(state,route,t.batch).map(s=>({label:s.label,done:s.done,source:s.source})),before:old?{label:old.label,status:old.status}:null,after:{label:row.label,status:row.status}});
    }
    records.push(record);
  }
  next.sort((a,b)=>a.key.localeCompare(b.key));return {rows:next,records,history,results,changed:hash(canonical(next))!==hash(canonical(rows))};
}
export function effectiveDisplay(rows,routeIds,{verified=true}={}){
  const allowed=new Set(routeIds);
  return rows.filter(r=>allowed.has(r.route)).map(r=>({route:r.route,batch:r.batch,state:verified?r.status:'unverified',
    label:!verified||r.status==='needs_review'?'进度待核实':r.status==='revoked'?'人工调整已撤销，显示系统计算':r.label,
    source:r.status==='revoked'?'system':'administrative',confirmedAt:r.confirmedAt}));
}
