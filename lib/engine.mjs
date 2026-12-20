import { randomUUID } from 'node:crypto';
import { withReferenceData } from './reference-data.mjs';
import {identifyTransfer,foldedIndices,transferContext} from './logistics.mjs';
import {resolveRoutePath} from './route-path.mjs';

export const cycle = '2026';
export function seed() {
  return withReferenceData({version:1,cycle,schools:[
    {id:'yg',name:'杨浦高级中学',district:'杨浦'}, {id:'kj',name:'控江中学',district:'杨浦'},
    {id:'wy',name:'位育中学',district:'徐汇'}, {id:'zg',name:'中国中学',district:'徐汇'},
    {id:'nm',name:'南洋模范中学',district:'徐汇'}, {id:'jp',name:'建平中学',district:'浦东'},
    {id:'yj',name:'洋泾中学',district:'浦东'}],hubs:{'杨浦':'kj','徐汇':'zg','浦东':'jp'},
    routes:[['yg','wy'],['kj','wy'],['yg','nm'],['yg','kj'],['wy','yg'],['yj','wy']].map(([from,to],i)=>({id:`R${i+1}`,code:`SH26-${String(i+1).padStart(3,'0')}`,from,to,cycle,active:true})),events:[],attempts:[]});
}
export const school = (s,id)=>s.schools.find(x=>x.id===id);
export function steps(s,r){
  const path=resolveRoutePath(s,r),list=[{school:r.from,kind:'send',label:'寄件学校已发出'}];
  path.forEach((node,i)=>{
    const name=school(s,node.hostSchool)?.name;
    list.push({school:node.hostSchool,kind:'receive',label:i===0?'寄件区分拣校已接收':i===path.length-1?'目标区分拣校已接收':`${name}分拣节点已接收`});
    list.push({school:node.hostSchool,kind:'send',label:i===path.length-1?'目标区分拣校已发出':i===0?'寄件区分拣校已发出':`${name}分拣节点已发出`});
  });
  list.push({school:r.to,kind:'receive',label:'目标学校已接收'});
  return list;
}
export function activeFacts(s){const dead=new Set(s.events.filter(e=>e.type==='retraction').map(e=>e.target));return s.events.filter(e=>e.type==='fact'&&!dead.has(e.id));}
export function batches(s,r){return [...new Set(['首批',...activeFacts(s).filter(e=>e.members.includes(r.id)).map(e=>e.batch)])];}
export function project(s,r,batch='首批'){
  const facts=activeFacts(s).filter(e=>e.batch===batch&&e.members.includes(r.id));
  const path=steps(s,r);
  const targetIsHub=r.to===path[path.length-2].school;
  const arrivalIndex=path.length-3;
  return path.map((step,i)=>{
    const direct=facts.filter(e=>e.indices[r.id]===i);
    const later=facts.filter(e=>e.indices[r.id]>i);
    const folded=targetIsHub&&i>arrivalIndex?facts.filter(e=>e.indices[r.id]>=arrivalIndex&&e.indices[r.id]<i):[];
    const evidence=[...direct,...later,...folded];
    const conflict=!direct.length&&activeFacts(s).some(e=>e.batch===batch&&e.excluded?.includes(r.id)&&e.indices[r.id]===i)&&later.length>0;
    return {...step,index:i,done:!!evidence.length,source:direct.length?(direct.at(-1).scope==='route'||direct.at(-1).inclusion?.manual.some(x=>x.route===r.id)?'人工确认':'批量同步'):evidence.length?'系统推断':'暂无记录',date:direct.at(-1)?.occurred_at??null,evidence:evidence.map(e=>e.id),conflict,inferenceReason:folded.length?'同校相邻角色自动折叠，根据实际接收记录推定，仅供参考':undefined};
  });
}
function scoped(s,r,c){
  const a=school(s,r.from),b=school(s,r.to);
  if(c.scope==='route')return c.route===r.id;
  if(c.scope==='origin')return r.from===c.related;
  if(c.scope==='destination')return r.to===c.related;
  if(c.scope==='district'){
    const path=resolveRoutePath(s,r);
    if(c.transfer)return path.some((n,i)=>n.id===c.transfer.from.id&&path[i+1]?.id===c.transfer.to.id);
    // Legacy district-only commands cannot identify either Pudong node.
    if(s.pudongTopology&&(c.fromDistrict==='浦东新区'||c.toDistrict==='浦东新区'))throw Error('请指定明确的分拣节点');
    return a.district===c.fromDistrict&&b.district===c.toDistrict&&path.length>1;
  }
  return false;
}
export function candidates(s,c,actor){
  if(c.fromNode!==undefined||c.toNode!==undefined)c=transferCommand(s,c,actor);
  if(actor!=='admin'&&!school(s,actor))throw Error('请选择有效的模拟身份');
  if(c.cycle!==s.cycle)throw Error('活动届次不匹配');
  const list=[];
  for(const r of s.routes.filter(r=>r.active&&r.cycle===s.cycle&&scoped(s,r,c))){
    const p=steps(s,r);let i;
    if(c.scope==='origin')i=c.kind==='send'?0:1;
    else if(c.scope==='destination')i=c.kind==='send'?p.length-2:p.length-1;
    else if(c.scope==='district'){
      const path=resolveRoutePath(s,r),edge=c.transfer?path.findIndex((n,j)=>n.id===c.transfer.from.id&&path[j+1]?.id===c.transfer.to.id):0;
      i=2*edge+(c.kind==='send'?2:3);
    }
    else i=Number(c.index);
    if(!p[i]||!['send','receive'].includes(c.kind)||p[i].kind!==c.kind)throw Error('无效的节点操作');
    if(actor!=='admin'&&p[i].school!==actor)continue;
    if(foldedIndices(s,r).includes(i))continue;
    const view=project(s,r,c.batch||'首批');
    // Reception is a direct observation and can bridge missing upstream records.
    // Dispatch requires the current hub to have received this route first.
    const observedReceipt=c.kind==='receive'&&(c.scope==='route'||c.scope==='origin'||c.reportMissing===true||view[i-1]?.done||view[i-2]?.done);
    const ownFirstDispatch=c.kind==='send'&&i===2&&r.from===p[1].school;
    const entered=i===0||ownFirstDispatch||observedReceipt||view[i-1]?.done;
    const direct=activeFacts(s).some(e=>e.batch===(c.batch||'首批')&&e.members.includes(r.id)&&e.indices[r.id]===i);
    // A late direct observation may replace an inferred checkpoint, without rolling back later facts.
    list.push({route:r.id,index:i,eligible:entered&&!direct,overrideable:!entered&&!direct,
      missingPrerequisites:view.slice(0,i).filter(x=>!x.done).map(x=>({index:x.index,school:x.school,label:x.label})),
      reason:direct?'此前已人工确认':!entered?'尚未进入当前节点':view[i].done?'可补录本校事实（已有推定）':'可更新'});
  }
  return list;
}
export function apply(s,command,actor){
  if(actor!=='admin'&&!school(s,actor))throw Error('请选择有效的模拟身份');
  const mapped=(command.fromNode!==undefined||command.toNode!==undefined)?transferCommand(s,command,actor):command;
  const c={...mapped,cycle:mapped.cycle||s.cycle,batch:mapped.batch?.trim()||'首批'};
  if(c.action==='retract'){
    const e=activeFacts(s).find(x=>x.id===c.target);if(!e)throw Error('该事实不存在或已撤销');
    if(actor!=='admin'&&e.actor!==actor)throw Error('只能撤销本校操作');
    const later=activeFacts(s).some(x=>x.id!==e.id&&x.batch===e.batch&&x.members.some(r=>e.members.includes(r)&&x.indices[r]>e.indices[r]));
    if(later&&actor!=='admin')throw Error('下游已有确认，请由管理员修正');
    const event={id:randomUUID(),type:'retraction',target:e.id,actor,recorded_at:new Date().toISOString(),note:c.note||'撤销误操作'};
    s.events.push(event);return {message:'已撤销，相关时间线已重算',event};
  }
  if(c.action==='exclude'){
    const e=activeFacts(s).find(x=>x.id===c.target);if(!e)throw Error('找不到有效批量事实');
    if(actor!=='admin'&&actor!==e.actor)throw Error('只能修正本校事实');
    const excluded=c.exclude||[];if(excluded.some(r=>!e.members.includes(r)))throw Error('排除项不属于原操作');
    if(actor!=='admin'&&activeFacts(s).some(x=>x.id!==e.id&&x.batch===e.batch&&excluded.some(r=>x.members.includes(r)&&x.indices[r]>e.indices[r])))throw Error('排除项已有下游确认，请由管理员修正');
    s.events.push({id:randomUUID(),type:'retraction',target:e.id,actor,recorded_at:new Date().toISOString(),note:'局部排除并替代'});
    const replacement={...e,id:randomUUID(),members:e.members.filter(r=>!excluded.includes(r)),excluded:[...new Set([...e.excluded,...excluded])],supersedes:e.id,corrected_by:actor,recorded_at:new Date().toISOString()};
    if(e.inclusion)replacement.inclusion={automatic:e.inclusion.automatic.filter(r=>!excluded.includes(r)),manual:e.inclusion.manual.filter(x=>!excluded.includes(x.route)),excluded:replacement.excluded};
    s.events.push(replacement);return {message:'已局部修正，其余邮路保持不变'};
  }
  if(c.action==='addRoute'){
    if(actor!=='admin')throw Error('仅管理员可补建邮路');
    if(!school(s,c.from)||!school(s,c.to)||c.from===c.to)throw Error('请选择两个不同学校');
    if(s.routes.some(r=>r.from===c.from&&r.to===c.to))throw Error('该邮路已存在');
    const id=`R${s.routes.length+1}`;s.routes.push({id,code:`SH26-${String(s.routes.length+1).padStart(3,'0')}`,from:c.from,to:c.to,cycle:s.cycle,active:true});
    return {message:`已创建 ${id}；历史批次不会自动继承，请按实情单独补录`};
  }
  if(c.action==='configure'){
    if(actor!=='admin')throw Error('仅管理员可调整配置');
    if(s.events.length)throw Error('已有历史事件，请重置演示后再修改配置，避免重解释历史');
    if(s.pudongTopology&&(c.district==='浦东新区'||c.configType==='district'))throw Error('正式拓扑不允许使用单分拣校或学校迁区配置');
    if(!school(s,c.school)||!s.hubs[c.district])throw Error('无效学校或区');
    if(c.configType==='district') school(s,c.school).district=c.district;
    else {if(school(s,c.school).district!==c.district)throw Error('分拣校必须属于对应区');s.hubs[c.district]=c.school;}
    return {message:'本届测试配置已更新'};
  }
  if(c.action!=='fact')throw Error('不支持的操作');
  const attempt={actor,requestId:c.requestId,recorded_at:new Date().toISOString()};
  if(c.requestId&&s.attempts.some(x=>x.requestId===c.requestId&&x.actor===actor)){s.attempts.push({...attempt,duplicate:true});return {message:'此前已确认，本次未重复写入'};}
  if(c.expectedRevision!==undefined&&c.expectedRevision!==s.events.length)throw Error('交接记录已被其他操作更新，请重新查看影响范围后确认');
  if(c.expectedContext!==undefined&&c.expectedContext!==transferContext(s))throw Error('学校、节点配置或邮路清单已变化，请重新查看影响范围后确认');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(c.occurred_at||'')||Number.isNaN(Date.parse(c.occurred_at))||new Date(c.occurred_at).toISOString().slice(0,10)!==c.occurred_at)throw Error('请填写有效的实际发生日期');
  const options=candidates(s,c,actor);if(!options.length)throw Error('无权限操作该节点或没有匹配邮路');
  const forced=c.forceInclude||[];
  if(!Array.isArray(forced)||new Set(forced).size!==forced.length)throw Error('人工纳入清单无效');
  if(forced.length&&c.overrideConfirmed!==true)throw Error('请确认人工纳入的邮路实际随本批交接');
  if(forced.some(id=>!options.some(x=>x.route===id&&x.overrideable)||(c.exclude||[]).includes(id)))throw Error('人工纳入只能覆盖本校有权限且前置不足的邮路，不能重复确认或同时排除');
  const members=options.filter(x=>(x.eligible||forced.includes(x.route))&&!(c.exclude||[]).includes(x.route));
  s.attempts.push(attempt);
  if(!members.length)return {message:'没有可更新项；已确认、前置条件不足或已排除',skipped:options};
  const event={id:randomUUID(),type:'fact',cycle:s.cycle,scope:c.scope,kind:c.kind,actor,actor_account:`demo:${actor}`,batch:c.batch,related:c.related,fromDistrict:c.fromDistrict,toDistrict:c.toDistrict,members:members.map(x=>x.route),indices:Object.fromEntries(options.map(x=>[x.route,x.index])),excluded:c.exclude||[],occurred_at:c.occurred_at,recorded_at:new Date().toISOString(),source:actor==='admin'?'admin_correction':'manual_confirmation',note:c.note||''};
  if(c.transfer)event.transfer=c.transfer;
  // Recompute missing prerequisites on the server, never trust client audit text.
  // Legacy explicit reportMissing submissions receive the same audit treatment.
  const baseline=c.reportMissing?candidates(s,{...c,reportMissing:false},actor):options;
  const manual=members.filter(x=>forced.includes(x.route)||baseline.some(b=>b.route===x.route&&b.overrideable));
  event.inclusion={automatic:members.filter(x=>!manual.includes(x)).map(x=>x.route),
    manual:manual.map(x=>({route:x.route,actor,recorded_at:event.recorded_at,missingPrerequisites:baseline.find(b=>b.route===x.route).missingPrerequisites})),excluded:[...event.excluded]};
  s.events.push(event);return {message:`已更新 ${members.length} 条邮路`,event,skipped:options.filter(x=>!members.includes(x))};
}
function transferCommand(s,c,actor){
  const identified=identifyTransfer(s,c,actor);
  // Derive scope and kind server-side; ignore any client-supplied business type.
  const {fromNode,toNode,...mapping}=identified;
  return {action:'fact',cycle:c.cycle,batch:c.batch,occurred_at:c.occurred_at,note:c.note,exclude:c.exclude,forceInclude:c.forceInclude,overrideConfirmed:c.overrideConfirmed,
    reportMissing:c.reportMissing,expectedRevision:c.expectedRevision,expectedContext:c.expectedContext,requestId:c.requestId,...mapping,transfer:{from:fromNode,to:toNode}};
}
export function publicState(s){return {...s,projections:Object.fromEntries(s.routes.map(r=>[r.id,batches(s,r).map(batch=>({batch,steps:project(s,r,batch)}))]))};}
