import {createHash} from 'node:crypto';
import {apply,activeFacts} from '../engine.mjs';
import {candidateView as candidates} from '../candidate-view.mjs';
import {maintainSchoolRoute} from '../route-maintenance.mjs';
import {AuthError} from '../auth/errors.mjs';
import {validSortingTarget} from '../production/sorting-2026.mjs';
import {isFormalRouteMode,materializeFirstRoute} from '../production/effective-route.mjs';
import {evaluateCompound} from './compound-resolver.mjs';

export const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
export const hash=v=>createHash('sha256').update(typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(canonical(v))).digest('hex');
const reject=message=>new AuthError(409,'PLAN_REJECTED',message);
const fields=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw reject('计划字段无效');};
const str=(v,max=200)=>{if(typeof v!=='string'||!v.trim().length||v.length>max||/[\u0000-\u001f]/.test(v))throw reject('请填写有效文字字段');};
const ids=v=>{if(!Array.isArray(v)||new Set(v).size!==v.length||v.some(x=>typeof x!=='string'))throw reject('邮路清单无效');};

export function registration(state,c,school,allocation){
  if(c.action!=='reactivate')return maintainSchoolRoute(state,c,school,allocation);
  if(c.confirmed!==true)throw reject('请确认重新启用登记');
  // Reuse ALL original ownership/cycle/optimistic checks on an isolated clone.
  const checked=maintainSchoolRoute(state,{...c,action:'deactivate',confirmed:true},school);
  const route=checked.state.routes.find(r=>r.id===c.route);
  if(state.routes.filter(r=>r.cycle===state.cycle&&r.from===route.from&&r.to===route.to).length!==1)throw reject('登记组合重复，请先核查');
  if(!state.schools.some(s=>s.id===route.to))throw reject('收件学校不存在');
  route.active=true;
  return {state:checked.state,result:{message:'登记已重新启用，历史事实及批次保留',route}};
}

export function evaluatePlan(state,plan,account,{requestId='preview',allocations={}}={}){
  if(plan?.items?.some(i=>i?.type==='compound_node')){
    const out=evaluateCompound(state,plan,account,{requestId,allocations}),r=out.resolved;
    return {state:out.state,changed:true,results:[{index:0,type:'compound_node',command:structuredClone(plan.items[0].command),businessSchool:r.actor,message:out.message,
      rows:r.rows,eventIds:[out.event.id],members:[{members:out.event.members,excluded:out.event.excluded,inclusion:out.event.inclusion}],route:null,
      summary:{theoretical:r.theoreticalCount,final:r.memberCount,existing:r.existingCount,missing:r.newCount},memberDigest:hash(r.final.map(row=>[row.key,row.index]))}]};
  }
  fields(plan,['items','reason','evidence']);str(plan.reason,2000);
  if(plan.evidence!==undefined)str(plan.evidence,4000);
  if(!Array.isArray(plan.items)||plan.items.length<1||plan.items.length>100)throw reject('每次计划须为 1–100 项');
  if(!['school','organizer_admin'].includes(account.role))throw reject('无业务权限');
  if(account.role==='organizer_admin'&&plan.items.some(i=>['fact','first_fact'].includes(i.type)))str(plan.evidence,4000);
  let next=structuredClone(state);const results=[],known=new Set(state.routes.map(r=>r.id)),corrected=new Set();
  for(const [i,item] of plan.items.entries()){
    fields(item,['type','businessSchool','command']);const c=item.command;
    const admin=account.role==='organizer_admin',subject=admin?item.businessSchool:account.school_id;
    if(!admin&&item.businessSchool!==undefined&&item.businessSchool!==subject)throw reject('不得冒充其他学校');
    if(!c||c.cycle!==state.cycle)throw reject('只允许当前届次操作');
    let result,rows=[],start=next.events.length;
    const beforeRoute=c.route?structuredClone(next.routes.find(r=>r.id===c.route)||null):null;
    if(item.type==='first_fact'){
      fields(c,['cycle','fromSchool','toSchool','fact']);
      if(plan.items.length!==1)throw reject('首次事实须独立预览和确认');
      fields(c.fact,['action','cycle','batch','occurred_at','note','scope','index','kind']);
      if(c.fact?.cycle!==c.cycle||c.fact?.scope!=='route'||c.fact?.action!=='fact')throw reject('首次事实须指定单邮路真实节点');
      const route=materializeFirstRoute(next,c.fromSchool,c.toSchool,allocations[i]);
      const evaluated=evaluatePlan(next,{reason:plan.reason,...(plan.evidence===undefined?{}:{evidence:plan.evidence}),items:[{type:'fact',...(item.businessSchool===undefined?{}:{businessSchool:item.businessSchool}),command:{...c.fact,route:route.id}}]},account,{requestId});
      const fact=evaluated.state.events.slice(start).filter(e=>e.type==='fact');
      if(fact.length!==1||fact[0].members.length!==1||fact[0].members[0]!==route.id)throw reject('首次确认未产生该邮路的真实事实，未创建邮路');
      next=evaluated.state;rows=evaluated.results[0].rows;
      result={route,message:'邮路已按需建立，并同时记录首次物流事实'};
    }else if(item.type==='fact'){
      fields(c,['action','cycle','batch','occurred_at','note','reportMissing','fromNode','toNode','scope','route','index','kind','exclude','forceInclude','overrideConfirmed']);
      if(c.action!=='fact'||!next.schools.some(s=>s.id===subject))throw reject('无效补录主体');
      str(c.batch);str(c.occurred_at);if(c.note!==undefined&&c.note!=='')str(c.note,2000);
      if(c.scope!==undefined&&c.scope!=='route')throw reject('不能直接指定批量业务范围');
      if(c.scope==='route'&&(c.fromNode!==undefined||c.toNode!==undefined))throw reject('不能混用单邮路和节点操作');
      if(c.reportMissing!==undefined&&typeof c.reportMissing!=='boolean')throw reject('补录标记无效');
      if(c.overrideConfirmed!==undefined&&typeof c.overrideConfirmed!=='boolean')throw reject('人工确认标记无效');
      if(c.scope==='route'){if(!known.has(c.route)||!['string','number'].includes(typeof c.index)||!Number.isInteger(Number(c.index)))throw reject('只能补录预览前已存在的邮路');}
      else if(!c.fromNode||!c.toNode)throw reject('交接必须指定合法物流节点');
      for(const key of ['exclude','forceInclude'])if(c[key]!==undefined)ids(c[key]);
      rows=candidates(next,c,subject);
      if((c.exclude||[]).some(id=>!rows.some(r=>r.route===id&&r.eligible)))throw reject('排除项不在合格候选中');
      if(rows.some(r=>!known.has(r.route)))throw reject('不能在同一计划中登记新邮路后立即补录');
      const attemptStart=next.attempts.length;
      result=apply(next,{...c,expectedRevision:next.events.length,requestId:`b2:${account.id}:${requestId}:${i}`},subject);
      // No-effect requests get durable idempotency in operation_audit, not a
      // metadata-only JSON rewrite that invalidates every other school preview.
      if(next.events.length===start)next.attempts.length=attemptStart;
    }else if(['retract','exclude'].includes(item.type)){
      fields(c,['action','cycle','target','exclude','note']);if(c.action!==item.type)throw reject('纠错类型不一致');
      const target=activeFacts(next).find(e=>e.id===c.target&&e.cycle===state.cycle);
      if(!target||corrected.has(c.target))throw reject('目标无效或同一计划重复纠错');corrected.add(c.target);
      if(!admin&&target.actor!==subject)throw reject('只能纠正本校记录');
      if(item.type==='exclude'){ids(c.exclude);if(!c.exclude.length)throw reject('请选择排除邮路');}
      result=apply(next,{...c,note:plan.reason},admin?'admin':subject);
    }else if(item.type==='sorting_config'){
      fields(c,['action','cycle','district','school']);
      if(!admin||plan.items.length!==1||item.businessSchool!==undefined||c.action!=='setSortingHost')throw reject('仅管理员可单独配置当届分拣校');
      if(next.events.length)throw reject('本届已产生物流记录，当前版本不能直接更改分拣配置。请联系系统管理员处理。');
      if(!validSortingTarget(next,c.district,c.school))throw reject('请选择本区2026正式名单中的学校');
      const previous=next.hubs[c.district];
      result=apply(next,{action:'configure',configType:'hub',district:c.district,school:c.school},'admin');
      result.message=`分拣校配置：${c.district}，${previous} → ${c.school}`;
    }else if(item.type==='route'){
      fields(c,['action','cycle','to','route','declaredCount','confirmed','expectedRecord']);
      if(!['create','updateCount','deactivate','reactivate'].includes(c.action))throw reject('不支持的登记操作');
      if(!admin&&c.action==='create'&&isFormalRouteMode(next))throw reject('2026届邮路默认启用，无需手动创建。');
      if(c.expectedRecord!==undefined)fields(c.expectedRecord,['active','declaredCount']);
      if(c.action!=='create'&&!known.has(c.route))throw reject('本计划不能引用新建邮路');
      const school=admin&&c.action!=='create'?next.routes.find(r=>r.id===c.route)?.from:subject;
      const changed=registration(next,c,school,allocations[i]);next=changed.state;result=changed.result;
    }else throw reject('操作类型未开放');
    const created=next.events.slice(start);
    for(const e of created)if(e.type==='fact')e.actor_account=account.id;
    results.push({index:i,type:item.type,command:structuredClone(c),beforeRoute,businessSchool:['fact','first_fact'].includes(item.type)?subject:item.type==='route'?(result.route?.from||subject):(state.events.find(e=>e.id===c.target)?.actor||subject),message:result.message,rows,
      eventIds:created.map(e=>e.id),members:created.filter(e=>e.type==='fact').map(e=>({members:e.members,excluded:e.excluded,inclusion:e.inclusion})),route:result.route?{...result.route}:null});
  }
  return {state:next,results,changed:hash(next)!==hash(state)};
}
