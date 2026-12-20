import React,{useEffect,useState,useRef} from 'react';
import {workbenchOptions} from './workbench-options.mjs';
import {foldedIndices} from '../lib/logistics.mjs';
import './school-dashboard.css';
import AdminOverrides from './AdminOverrides.jsx';
import AdminCommunity from './AdminCommunity.jsx';
import AdminSorting from './AdminSorting.jsx';
import AdminDirection from './AdminDirection.jsx';
import AdminHandoffs from './AdminHandoffs.jsx';

const names=(s,id)=>s.schools.find(x=>x.id===id)?.name||id||'历史归属未知';
const titles={fact:'补录交接',retract:'撤销事实',exclude:'排除邮路',create:'新增登记',updateCount:'修改张数',deactivate:'停用登记',reactivate:'重新启用'};
function Select({label,value,onChange,items}){return <label>{label}<select value={value} onChange={e=>onChange(e.target.value)}><option value="">请选择</option>{items.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;}

export default function AdminWorkspace({api}){
  const [catalog,setCatalog]=useState(null),[page,setPage]=useState('overview'),[rows,setRows]=useState([]),[total,setTotal]=useState(0),[offset,setOffset]=useState(0),[filter,setFilter]=useState(''),[cycle,setCycle]=useState(''),[batch,setBatch]=useState('');
  const [items,setItems]=useState([]),[reason,setReason]=useState(''),[evidence,setEvidence]=useState(''),[proof,setProof]=useState(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[revision,setRevision]=useState(0),[detail,setDetail]=useState(null),[recovery,setRecovery]=useState(null);
  const plan={items,reason,evidence: evidence||undefined};
  const previewRequest=useRef(null);
  const [feedbackAccess,setFeedbackAccess]=useState(false);
  useEffect(()=>{let live=true;api('admin/auxiliary').then(r=>{if(live)setFeedbackAccess(r.feedbackAccess);}).catch(()=>{if(live)setFeedbackAccess(false);});return()=>{live=false;};},[revision]);
  useEffect(()=>{let live=true;api('admin/workbench').then(x=>{if(live)setCatalog(x);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[revision]);
  useEffect(()=>{
    if(!['routes','batches','operations'].includes(page))return;
    let live=true;setRows([]);setDetail(null);
    const q=new URLSearchParams({offset,limit:50});if(page!=='operations'){if(cycle)q.set('cycle',cycle);if(filter)q.set(page==='routes'?'from':'school',filter);if(batch&&page!=='routes')q.set('batch',batch);}
    api('admin/'+page+'?'+q).then(x=>{if(live){setRows(x.items);setTotal(x.total??x.items.length);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};
  },[page,filter,cycle,batch,offset,revision]);
  useEffect(()=>{setProof(null);setConfirmed(false);previewRequest.current=null;},[JSON.stringify(plan)]);
  const add=item=>{if(items.length>=100){setError('每次最多 100 项');return;}setItems(v=>[...v,item]);setMessage('已加入待提交计划，尚未写入物流事实。');};
  async function prepare(){setBusy(true);setError('');previewRequest.current ||= crypto.randomUUID();try{setProof(await api('admin/operations/preview',{plan,requestId:previewRequest.current}));setConfirmed(false);}catch(e){setProof(null);setError(e.message);if(e.status===409)previewRequest.current=null;}finally{setBusy(false);}}
  async function submit(){
    setBusy(true);setError('');
    try{const result=await api('admin/operations/commit',{plan,previewToken:proof.previewToken,requestId:proof.requestId,confirmed});setMessage(result.message);setItems([]);setProof(null);setRevision(v=>v+1);}
    catch(e){setError(e.message);if(e.status===409){setProof(null);previewRequest.current=null;}}
    finally{setBusy(false);}
  }
  async function inspect(resource,id){try{setDetail(await api('admin/'+resource+'/'+id));}catch(e){setError(e.message);}}
  if(!catalog)return <p role="status">{error||'正在加载管理员工作台…'}</p>;
  const writable=catalog.health.writable;
  return <div className="school-workspace"><h1>组织管理员工作台</h1><p className="school-note">实际操作账号保持管理员身份；补录明确记录业务学校。只允许修改 {catalog.cycle} 届，历史记录只读。人工调整只改变展示。</p>
    <nav className="school-subnav" aria-label="管理员工作台导航">{[['overview','全站概览'],['facts','交接记录'],['routes','邮路查询与维护'],['overrides','人工展示调整'],['advanced','高级功能'],['operations','操作审计'],['sorting','当届分拣校'],['announcements','公告管理'],...(feedbackAccess?[['feedback','开发者反馈']]:[])].map(([id,label])=><button key={id} disabled={busy} className={page===id?'active':''} onClick={()=>{setPage(id);setOffset(0);setDetail(null);if(id==='facts')setBatch('');}}>{label}</button>)}<a href="/admin/accounts">账号管理</a></nav>
    {page==='overrides'&&<AdminOverrides api={api} catalog={catalog} cycle={catalog.cycle} writable={writable}/>}
    {page==='sorting'&&<AdminSorting api={api}/>}
    {page==='advanced'&&<section><h2>高级功能</h2><button className="secondary" onClick={()=>setPage('record')}>补记交接记录</button><button className="secondary" onClick={()=>setPage('batches')}>查询历史批次</button></section>}
    {catalog.defaultEligible&&page==='record'&&<AdminDirection catalog={catalog} api={api} reload={async()=>setRevision(v=>v+1)}/>}
    {(page==='announcements'||page==='feedback'&&feedbackAccess)&&<AdminCommunity key={page} api={api} page={page}/>}
    {!writable&&<p className="notice">物流写入暂停。只读数据为最后已核验提交；请停止服务后使用受限工具核验，不能在网页解锁。</p>}
    {error&&<p role="alert" className="notice">{error}</p>}{message&&<p role="status" className="notice">{message}</p>}
    <button className="secondary" disabled={busy} onClick={()=>setRevision(v=>v+1)}>刷新只读信息</button>
    {page==='overview'&&<section><h2>本届全站概览</h2><p>邮路 {catalog.counts.routes} 条 · 事实 {catalog.counts.facts} 条 · {writable?'物流写入可用':'物流写入已暂停'}</p><p>严格全局校验：其他学校提交也可能使预览失效。失效后必须重新查看并确认，不自动提交。</p><button className="secondary" onClick={async()=>{try{setRecovery(await api('admin/recovery'));}catch(e){setError(e.message);}}}>查看提交与恢复诊断</button>{recovery&&<p>{recovery.instructions} 当前{recovery.pending?'存在未决提交':'没有未决提交'}；压缩恢复证据约 {(recovery.evidenceStorage.compressedBytes/1024/1024).toFixed(2)} MB。</p>}</section>}
    {['routes','batches'].includes(page)&&<div className="formgrid"><label>查询届次<input value={cycle} placeholder={catalog.cycle} onChange={e=>{setCycle(e.target.value);setOffset(0);}}/></label>{page!=='batches'&&<Select label="寄件学校筛选" value={filter} onChange={x=>{setFilter(x);setOffset(0);}} items={catalog.schools}/>}{page!=='routes'&&<label>批次名称<input value={batch} onChange={e=>{setBatch(e.target.value);setOffset(0);}}/></label>}</div>}
    {page==='routes'&&<>{!catalog.defaultEligible&&<RouteCreate catalog={catalog} add={add} disabled={busy||!writable}/>}<ul className="school-route-list">{rows.map(r=><li key={r.id}><div><h3>{names(catalog,r.from)} → {names(catalog,r.to)}</h3><p>{r.code} · {r.cycle} · {r.active?'登记有效':'已停用'} · 申报 {r.declaredCount??'未填写'} 张</p><small>{r.hasEffective?'有有效物流事实':r.hasHistory?'有历史物流事实':'尚无物流事实'}</small><button className="secondary" onClick={()=>inspect('routes',r.id)}>查看邮路详情</button></div>{r.cycle===catalog.cycle&&<RouteEdit route={r} add={add} disabled={busy||!writable}/>}</li>)}</ul></>}
    {page==='facts'&&<AdminHandoffs api={api} catalog={catalog} writable={writable} batch={batch} cycle={cycle||catalog.cycle}/>}
    {page==='batches'&&<ul className="school-route-list">{rows.map(b=><li key={b.batch}><div><h3>{b.batch}</h3><p>{b.routes} 条邮路 · {b.effectiveFacts} 项有效事实／{b.facts} 项历史事实</p><small>同名批次不等于同一交接事实。纠错必须选择具体记录。</small></div><button className="secondary" onClick={()=>{setBatch(b.batch);setPage('facts');setOffset(0);}}>查看相关事实</button></li>)}</ul>}
    {page==='record'&&!catalog.defaultEligible&&<FactBuilder catalog={catalog} api={api} add={add} items={items} reason={reason} evidence={evidence} disabled={busy||!writable}/>}
    {page==='operations'&&<ul className="school-route-list">{rows.map(o=><li key={o.id}><div><h3>{o.reason}</h3><p>{o.created_at} · {o.status==='committed'?'已完成':o.status==='cancelled'?'核验未应用，已取消':'等待恢复核验'} · {o.category==='display'?'人工展示调整（物流未变）':o.changed?'物流数据变更':'物流无变化'}</p><small>实际账号：{o.account_username||o.account_id}</small></div><button className="secondary" onClick={()=>inspect('operations',o.id)}>审计详情</button></li>)}</ul>}
    {['routes','batches','operations'].includes(page)&&<div className="actions"><button className="secondary" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-50))}>上一页</button><span>共 {total} 条</span><button className="secondary" disabled={offset+50>=total} onClick={()=>setOffset(offset+50)}>下一页</button></div>}
    {detail&&<Detail value={detail} catalog={catalog} onClose={()=>setDetail(null)}/>}
    <section className="preview" hidden={['facts','advanced','overrides','sorting','announcements','feedback'].includes(page)||page==='record'&&catalog.defaultEligible||!items.length}><h2>高级：待提交操作 · {items.length} / 100 项</h2><p>加入操作不代表已提交。全部项目校验成功后一次写入；任一失败则整批不提交。</p>
      <ol>{items.map((item,i)=><li key={i}>{i+1}. {titles[item.command.action]||titles[item.type]} · {names(catalog,item.businessSchool)} {item.command.batch||item.command.route||''} <button className="secondary" disabled={busy} onClick={()=>setItems(items.filter((_,j)=>i!==j))}>移除</button>{i>0&&<button className="secondary" disabled={busy} onClick={()=>{const next=[...items];[next[i-1],next[i]]=[next[i],next[i-1]];setItems(next);}}>上移</button>}</li>)}</ol>
      <div className="formgrid"><label>操作原因（必填）<input value={reason} disabled={busy} onChange={e=>setReason(e.target.value)} maxLength={2000}/></label><label>核实／补录依据（补录必填）<input value={evidence} disabled={busy} onChange={e=>setEvidence(e.target.value)} maxLength={4000}/></label></div>
      <button className="secondary" disabled={busy||!writable||!items.length||!reason.trim()} onClick={prepare}>预览整个计划</button>
      {proof&&<><h3>整批影响预览</h3>{proof.items.map((x,i)=><div key={i}><p>第 {i+1} 项：{x.message}{x.command?.action==='create'&&` · 预留编号 ${x.route.code}（${x.route.id}），取消后不复用`}</p>{x.rows.length>0&&<small>匹配 {x.rows.length} 条；满足前置 {x.rows.filter(r=>r.eligible).length} 条；前置不足 {x.rows.filter(r=>r.overrideable).length} 条</small>}{x.members.map((m,j)=><small key={j}>本项纳入：{m.members.join('、')||'无'}；人工排除：{m.excluded.join('、')||'无'}</small>)}</div>)}<label className="check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>我已核对业务主体、顺序及整批影响，确认实际情况与上述计划一致。</label><button disabled={busy||!confirmed||!writable} onClick={submit}>{busy?'正在提交…':'确认整个计划'}</button></>}
    </section>
  </div>;
}

function RouteCreate({catalog,add,disabled}){
  const [from,setFrom]=useState(''),[to,setTo]=useState(''),[count,setCount]=useState('');
  return <details><summary>登记新邮路</summary><form className="formgrid" onSubmit={e=>{e.preventDefault();add({type:'route',businessSchool:from,command:{action:'create',cycle:catalog.cycle,to,declaredCount:Number(count)}});}}><Select label="寄件学校" value={from} onChange={setFrom} items={catalog.schools}/><Select label="收件学校" value={to} onChange={setTo} items={catalog.schools.filter(s=>s.id!==from)}/><label>申报张数<input type="number" min="0" step="1" required value={count} onChange={e=>setCount(e.target.value)}/></label><button disabled={disabled||!from||!to}>加入登记计划</button></form><p>先提交登记，再单独预览物流补录；不在同一计划中引用新邮路。</p></details>;
}
function RouteEdit({route,add,disabled}){
  const [count,setCount]=useState(String(route.declaredCount??''));
  const command={cycle:route.cycle,route:route.id,expectedRecord:{active:route.active,declaredCount:route.declaredCount??null}};
  const push=c=>add({type:'route',businessSchool:route.from,command:{...command,...c}});
  return <div><label>修改申报张数<input type="number" min="0" step="1" value={count} disabled={disabled} onChange={e=>setCount(e.target.value)}/></label><button className="secondary" disabled={disabled||count===''} onClick={()=>push({action:'updateCount',declaredCount:Number(count)})}>加入张数修改</button><button className="secondary" disabled={disabled} onClick={()=>push({action:route.active?'deactivate':'reactivate',confirmed:true})}>{route.active?'加入停用计划':'加入重新启用'}</button></div>;
}
function Correction({fact,add,disabled}){
  const [excluded,setExcluded]=useState([]);
  const push=type=>add({type,command:{action:type,cycle:fact.cycle,target:fact.id,...(type==='exclude'?{exclude:excluded}:{})}});
  return <div><button className="secondary" disabled={disabled} onClick={()=>push('retract')}>加入撤销计划</button><details><summary>排除部分成员</summary>{fact.members.map(id=><label className="check" key={id}><input type="checkbox" checked={excluded.includes(id)} onChange={e=>setExcluded(e.target.checked?[...excluded,id]:excluded.filter(x=>x!==id))}/>{id}</label>)}<button className="secondary" disabled={disabled||!excluded.length} onClick={()=>push('exclude')}>加入排除计划</button></details></div>;
}
function Detail({value,catalog,onClose}){
  const status=s=>({prepared:'已准备，待核验提交',committed:'已完成',cancelled:'已核验取消'}[s]||s);
  return <section className="preview"><h2>记录详情</h2><button className="secondary" onClick={onClose}>关闭详情</button>
    {value.route&&<p>{names(catalog,value.route.from)} → {names(catalog,value.route.to)} · {value.route.code}</p>}
    {value.projections?.map(p=><div key={p.batch}><h3>{p.batch}</h3><ol>{p.steps.map((s,i)=><li key={i}>{s.label} · {s.source} · {s.date||'无实际日期'}</li>)}</ol></div>)}
    {value.actor&&<><p>业务主体：{names(catalog,value.actor)}；实际账号：{value.actor_account||'历史记录未留账号归属'}</p><p>{value.note}</p><p>成员：{value.members?.join('、')||'无'}；人工排除：{value.excluded?.join('、')||'无'}</p></>}
    {value.reason&&<p>{value.reason} · {status(value.status)}</p>}{value.evidence&&<p>核实依据：{value.evidence}</p>}
    {value.items?.map((x,i)=><div key={i}><p>第 {i+1} 项 · {names(catalog,x.businessSchool)} · {x.message}</p>
      {x.command?.target&&<small>目标事实：{x.command.target}</small>}
      {x.route&&<p>登记：{names(catalog,x.route.from)} → {names(catalog,x.route.to)}；申报 {x.beforeRoute?.declaredCount??'未填写'} → {x.route.declaredCount??'未填写'}；{x.route.active?'有效':'停用'}</p>}
      {x.members?.map((m,j)=><p key={j}>成员：{m.members.join('、')||'无'}；排除：{m.excluded.join('、')||'无'}；人工纳入：{m.inclusion?.manual.map(v=>`${v.route}（原缺：${v.missingPrerequisites.map(p=>p.label).join('、')}）`).join('；')||'无'}</p>)}</div>)}
    {value.transitions?.map((x,i)=><small key={i}>{x.occurred_at} · {status(x.status)} · {x.reason}</small>)}
  </section>;
}

function FactBuilder({catalog,api,add,items,reason,evidence,disabled}){
  const [school,setSchool]=useState(''),[operation,setOperation]=useState(''),[direction,setDirection]=useState('send'),[object,setObject]=useState(''),[routeId,setRouteId]=useState(''),[routeDetail,setRouteDetail]=useState(null),[index,setIndex]=useState(''),[batch,setBatch]=useState('首批'),[date,setDate]=useState(''),[note,setNote]=useState(''),[rows,setRows]=useState(null),[exclude,setExclude]=useState([]),[force,setForce]=useState([]),[confirm,setConfirm]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const options=workbenchOptions(catalog,school,operation,direction,object);
  const steps=(routeDetail?.projections?.[0]?.steps||[]).filter(s=>s.school===school&&!foldedIndices(catalog,routeDetail.route).includes(s.index));
  const step=steps.find(x=>String(x.index)===index);
  const command={action:'fact',cycle:catalog.cycle,batch,occurred_at:date,note,reportMissing:false,...(operation==='route'?{scope:'route',route:routeDetail?.route.id,index,kind:step?.kind}:{fromNode:options.from,toNode:options.to})};
  const signature=JSON.stringify([school,command]);
  const latest=useRef();latest.current=JSON.stringify([signature,items]);
  useEffect(()=>{setRows(null);setExclude([]);setForce([]);setConfirm(false);},[signature,JSON.stringify(items)]);
  const valid=school&&date&&batch&&(operation==='route'?!!step:!!options.from&&!!options.to);
  async function preview(){const snapshot=latest.current;setBusy(true);setError('');try{const r=await api('admin/operations/preview',{plan:{reason:reason||'补录候选预览',evidence,items:[...items,{type:'fact',businessSchool:school,command}]}});if(latest.current===snapshot)setRows(r.items.at(-1).rows);}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <section><h2>应急补录真实交接</h2><p>业务主体是实际执行交接的学校，实际操作账号始终为当前管理员。</p><div className="formgrid"><Select label="业务主体学校" value={school} onChange={x=>{setSchool(x);setOperation('');setObject('');setIndex('');}} items={catalog.schools}/><Select label="现实操作" value={operation} onChange={x=>{setOperation(x);setObject('');setIndex('');}} items={options.operations}/>{operation==='district'&&<Select label="方向" value={direction} onChange={setDirection} items={[{id:'send',name:'发出'},{id:'receive',name:'接收'}]}/>} {options.needsObject&&<Select label={options.objectLabel} value={object} onChange={setObject} items={options.objects}/>} {operation==='route'&&<><label>邮路编号<input value={routeId} onChange={e=>{setRouteId(e.target.value);setRouteDetail(null);setIndex('');}}/></label><button className="secondary" type="button" onClick={async()=>{try{setRouteDetail(await api('admin/routes/'+encodeURIComponent(routeId)));}catch(e){setError(e.message);}}}>读取邮路节点</button><Select label="实际节点" value={index} onChange={setIndex} items={steps.map(x=>({id:String(x.index),name:x.label}))}/></>}<label>批次<input value={batch} onChange={e=>setBatch(e.target.value)}/></label><label>实际发生日期<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>事实备注<input value={note} onChange={e=>setNote(e.target.value)} maxLength={2000}/></label></div>{error&&<p className="notice" role="alert">{error}</p>}<button className="secondary" disabled={disabled||busy||!valid} onClick={preview}>查看本项候选范围</button>
    {rows&&<div className="preview">{rows.map(r=><label className="check" key={r.route}><input type="checkbox" disabled={!r.eligible&&!r.overrideable} checked={r.eligible?!exclude.includes(r.route):force.includes(r.route)} onChange={e=>{setConfirm(false);if(r.eligible)setExclude(e.target.checked?exclude.filter(x=>x!==r.route):[...exclude,r.route]);else setForce(e.target.checked?[...force,r.route]:force.filter(x=>x!==r.route));}}/>{r.route} · {r.eligible?'自动符合':r.reason}{r.overrideable&&`；缺少：${r.missingPrerequisites.map(x=>x.label).join('、')}`}</label>)}{force.length>0&&<label className="check"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>确认人工纳入的邮路实际随本次交接</label>}<button disabled={disabled||force.length>0&&!confirm} onClick={()=>{add({type:'fact',businessSchool:school,command:{...command,exclude,forceInclude:force,overrideConfirmed:confirm}});setRows(null);}}>加入待提交计划</button></div>}
  </section>;
}
