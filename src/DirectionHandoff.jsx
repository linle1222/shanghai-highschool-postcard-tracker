import React,{useState,useRef} from 'react';
import EffectiveDisplay from './EffectiveDisplay.jsx';

export default function DirectionHandoff({s,actor,api,reload,administrator=false,nodeMode=false}){
 const [from,setFrom]=useState(actor),[to,setTo]=useState(''),[direction,setDirection]=useState(null),[index,setIndex]=useState('');
 const [batch,setBatch]=useState('首批'),[date,setDate]=useState(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())),[note,setNote]=useState('');
 const [proof,setProof]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),ticket=useRef(0),requestId=useRef(null);
 const [reason,setReason]=useState(''),[evidence,setEvidence]=useState('');
 const invalidate=()=>{ticket.current++;setProof(null);requestId.current=null;setError('');};
 const select=(setter,value)=>{invalidate();setDirection(null);setIndex('');setter(value);};
 async function inspect(){invalidate();const version=ticket.current;setBusy(true);try{const v=await api((nodeMode?'workbench/node/pair':(administrator?'admin':'workbench')+'/direction')+'?'+new URLSearchParams({from,to,...(administrator?{businessSchool:actor}:{})}));if(version===ticket.current){setDirection(v);setIndex(String(v.actions[0]?.index??''));}}catch(e){if(version===ticket.current)setError(e.message);}finally{setBusy(false);}}
 const step=direction?.actions.find(x=>String(x.index)===index);
 const fact={action:'fact',cycle:s.cycle,scope:'route',index:step?.index,kind:step?.kind,batch,occurred_at:date,note};
 const command=direction?.materialized?{...fact,route:direction.routeId}:{action:'first_fact',cycle:s.cycle,fromSchool:from,toSchool:to,fact};
 async function preview(){setBusy(true);setError('');requestId.current ||= crypto.randomUUID();try{const {action,...first}=command,plan={reason,evidence,items:[{type:direction.materialized?'fact':'first_fact',businessSchool:actor,command:direction.materialized?command:first}]};const p=await api(administrator?'admin/operations/preview':'workbench/operations/preview',{...(administrator?{plan}:{command}),requestId:requestId.current});setProof({value:p,command:structuredClone(command),plan});}catch(e){setError(e.message);setProof(null);if(e.status===409)requestId.current=null;}finally{setBusy(false);}}
 async function confirm(){setBusy(true);setError('');try{await api(administrator?'admin/operations/commit':'action',{...(administrator?{plan:proof.plan}:{command:proof.command}),previewToken:proof.value.previewToken,requestId:proof.value.requestId,confirmed:true});invalidate();setDirection(null);await reload();}catch(e){
  if(!administrator&&(!e.status||e.status>=500)){try{const receipt=await api('requests/'+proof.value.requestId);if(['recorded','committed'].includes(receipt.status)){invalidate();setDirection(null);await reload();return;}}catch{}}
  setError(e.message);if(e.status===409){setProof(null);setDirection(null);requestId.current=null;}
 }finally{setBusy(false);}}
 return <section className="community"><h2>{nodeMode?'按邮路查询':'按邮路方向登记交接'}</h2><p className="muted">选择寄件和收件学校，查看交接进度。不同参与学校之间的邮路默认启用。</p>
  <div className="formgrid"><SchoolPair label="寄件" s={s} value={from} disabled={busy} onChange={v=>select(setFrom,v)}/><SchoolPair label="收件" s={s} value={to} disabled={busy} onChange={v=>select(setTo,v)}/></div>
  <button disabled={busy||!from||!to||from===to} onClick={inspect}>{nodeMode?'查询邮路':'查看本校可处理节点'}</button>
  {direction&&!direction.materialized&&<p>该邮路已启用，暂无物流记录。</p>}
  {nodeMode&&direction&&<><p>{direction.materialized?`邮路编号：${direction.code} · ${direction.routeId}`:'尚无实际邮路编号'}{direction.active===false?' · 已停用':''}</p><EffectiveDisplay s={{...s,effectiveDisplay:direction.effectiveDisplay,displayVerified:direction.displayVerified}} route={direction.routeId}/>{direction.views?.map(v=><section key={v.batch}><h3>{v.batch==='首批'?'首批交接进度':v.batch+' · 已有交接进度'}</h3><ol>{v.steps.map(step=><li key={step.index}>{step.label} · {['人工确认','批量同步'].includes(step.source)?'实际交接已登记':step.source}{step.conflict?' · 需关注':''}{step.source==='系统推断'?'，仅供参考':''}</li>)}</ol></section>)}<details><summary>本校交接历史</summary>{direction.history?.slice().sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)||a.recorded_at.localeCompare(b.recorded_at)).map(e=><p key={e.id}>{e.occurred_at} · {e.kind==='send'?'发出':'收到'} · {e.active?'有效':'已撤回或更正'}{e.batch==='首批'?'':` · ${e.batch}`}</p>)}</details></>}
  {administrator&&<><label>补录原因<input value={reason} disabled={busy} onChange={e=>{invalidate();setReason(e.target.value);}}/></label><label>核实依据<input value={evidence} disabled={busy} onChange={e=>{invalidate();setEvidence(e.target.value);}}/></label></>}
  {direction&&<><label>实际交接节点<select disabled={busy} value={index} onChange={e=>{invalidate();setIndex(e.target.value);}}>{direction.actions.map(x=><option key={x.index} value={x.index}>{x.label}</option>)}</select></label>
  {administrator&&<details><summary>高级：独立追踪补交</summary><label>批次名称<input disabled={busy} value={batch} onChange={e=>{invalidate();setBatch(e.target.value);}}/></label></details>}<label>实际发生日期<input disabled={busy} type="date" value={date} onChange={e=>{invalidate();setDate(e.target.value);}}/></label><label>备注<input disabled={busy} value={note} onChange={e=>{invalidate();setNote(e.target.value);}}/></label>
  <button disabled={busy||!step||administrator&&(!reason.trim()||!evidence.trim())} onClick={preview}>查看本次影响范围</button></>}
  {proof&&<div className="preview"><p>请核对实际交接节点和批次；确认后记录物流事实。</p>{proof.value.items.map((x,i)=><p key={i}>{x.message}{x.route?.code?` · ${x.route.code}`:''}</p>)}<button disabled={busy} onClick={confirm}>确认交接</button></div>}
  {error&&<p role="alert">{error}</p>}
 </section>;
}
function SchoolPair({label,s,value,onChange,disabled}){
 const district=s.schools.find(x=>x.id===value)?.district||'',districts=[...new Set(s.schools.map(x=>x.district))];
 return <><label>{label}区<select disabled={disabled} value={district} onChange={e=>onChange(s.schools.find(x=>x.district===e.target.value)?.id||'')}><option value="">请选择</option>{districts.map(d=><option key={d}>{d}</option>)}</select></label><label>{label}学校<select disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}><option value="">请选择</option>{s.schools.filter(x=>x.district===district).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label></>;
}
