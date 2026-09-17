import React,{useState,useEffect,useRef} from 'react';
import {identifyTransfer,foldedIndices,transferContext} from '../lib/logistics.mjs';
import {workbenchOptions} from './workbench-options.mjs';

const routeName=(s,r)=>`${s.schools.find(x=>x.id===r.from)?.name} → ${s.schools.find(x=>x.id===r.to)?.name}`;
function Select({label,value,onChange,options}){return <label>{label}<select value={value} onChange={e=>onChange(e.target.value)}><option value="">请选择</option>{options.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;}

export default function Workbench({s,actor,run,api,EventLog,routeFocus}){
  const [operation,setOperation]=useState(routeFocus?'route':''),[direction,setDirection]=useState('send'),[object,setObject]=useState('');
  const exception=operation==='route';
  const [route,setRoute]=useState(routeFocus||''),[index,setIndex]=useState('');
  const [batch,setBatch]=useState('首批'),[date,setDate]=useState(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())),[note,setNote]=useState('');
  const [reportMissing,setReportMissing]=useState(false),[preview,setPreview]=useState(null),[exclude,setExclude]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [forceInclude,setForceInclude]=useState([]),[overrideConfirmed,setOverrideConfirmed]=useState(false);
  const {isHub,operations,objects,objectLabel,needsObject,from,to}=workbenchOptions(s,actor,operation,direction,object);
  const validSteps=r=>(s.projections[r.id]?.[0]?.steps||[]).filter(x=>(actor==='admin'||x.school===actor)&&!foldedIndices(s,r).includes(x.index));
  const routes=s.routes.filter(r=>r.active&&r.cycle===s.cycle&&validSteps(r).length);
  const selected=routes.find(r=>r.id===route),allowed=selected?validSteps(selected):[];
  const step=allowed.find(x=>String(x.index)===index);
  let identified=null,invalid='';
  if(!exception&&from&&to){try{identified=identifyTransfer(s,{cycle:s.cycle,fromNode:from,toNode:to},actor);}catch(e){invalid=e.message;}}
  const valid=exception?!!step:!!identified;
  const command={action:'fact',cycle:s.cycle,batch,occurred_at:date,note,reportMissing,
    ...(exception?{scope:'route',route,index,kind:step?.kind}:{fromNode:from,toNode:to}),expectedRevision:s.events.length,expectedContext:transferContext(s)};
  const signature=JSON.stringify([command,operation,direction,object]),current=useRef(signature);current.current=signature;
  useEffect(()=>{setPreview(null);setExclude([]);setForceInclude([]);setOverrideConfirmed(false);setError('');},[signature,actor]);
  useEffect(()=>{setOperation(routeFocus?'route':'');setObject('');setDirection('send');setIndex('');setReportMissing(false);},[actor,s.cycle]);
  const receiving=exception?step?.kind==='receive':identified?.kind==='receive';
  async function prepare(){
    const snapshot=signature;
    try{setError('');const rows=await api('preview',{actor,command});if(current.current===snapshot)setPreview({rows,requestId:crypto.randomUUID()});}
    catch(e){if(current.current===snapshot)setError(e.message);}
  }
  async function submit(){
    if(!preview)return;setBusy(true);
    try{const result=await run({...command,exclude,forceInclude,overrideConfirmed,requestId:preview.requestId});if(result)setPreview(null);}finally{setBusy(false);}
  }
  const rows=preview?.rows||[],eligible=rows.filter(x=>x.eligible),excluded=eligible.filter(x=>exclude.includes(x.route));
  return <><h1>交接记录</h1><p className="muted">记录实际完成的交接。默认覆盖符合条件的邮路，只需排除少数例外。</p>
    {actor==='public'?<p className="notice">请在上方切换为学校身份后操作。</p>:<>
      {isHub&&<p className="muted">本校承办本届区分拣节点。自身寄件请直接记录真实外发或本区下发；自身收件根据实际接收自动折叠，无需自己交给自己。</p>}
      {actor==='admin'&&!exception&&<p className="notice">常规交接请切换到实际学校身份；管理员可使用单邮路异常处理。</p>}
      <div className="formgrid">
        <Select label="操作范围" value={operations.some(x=>x.id===operation)?operation:''} onChange={id=>{setOperation(id);setObject('');setIndex('');setReportMissing(false);}} options={operations}/>
        {exception?<><Select label="邮路" value={selected?route:''} onChange={id=>{setRoute(id);setIndex('');}} options={routes.map(r=>({id:r.id,name:routeName(s,r)}))}/><Select label="实际交接节点" value={step?index:''} onChange={setIndex} options={allowed.map(x=>({id:String(x.index),name:x.label}))}/></>:<>
          {operation==='district'&&isHub&&<Select label="交接方向" value={direction} onChange={id=>{setDirection(id);setObject('');setReportMissing(false);}} options={[{id:'send',name:'发出'},{id:'receive',name:'接收'}]}/>}
          {needsObject&&operations.some(x=>x.id===operation)&&<Select label={objectLabel} value={objects.some(x=>x.id===object)?object:''} onChange={setObject} options={objects}/>}
        </>}
        <label>批次名称<input value={batch} onChange={e=>setBatch(e.target.value)} placeholder="首批 / 补寄一"/></label>
        <label>实际发生日期<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
        <label>备注<input value={note} onChange={e=>setNote(e.target.value)} placeholder="可选：补录或异常说明"/></label>
      </div>
      <p className="muted" role="status">系统识别：{exception?(step?`单邮路处理 · ${step.label}`:'请选择本校有权限的实际交接节点'):(identified?.description||(operation?(needsObject?'请选择本次交接对象':'本校尚无有效的本届交接节点配置'):'请选择操作范围'))}</p>
      {exception&&routeFocus&&!routes.some(r=>r.id===routeFocus)&&<p className="notice">这条邮路没有本校可人工确认的交接节点。</p>}
      <button className="secondary" disabled={!valid||busy} onClick={prepare}>查看本次影响范围</button>
      {(error||invalid)&&<p role="alert" className="notice">{error||invalid}</p>}
      {preview&&<section className="preview"><h2>本次交接清单</h2>
        <p>匹配 {rows.length} 条邮路；自动纳入 {eligible.length-excluded.length} 条；人工纳入 {forceInclude.length} 条；人工排除 {excluded.length} 条。本次将更新 {eligible.length-excluded.length+forceInclude.length} 条。</p>
        <p>默认覆盖符合条件的邮路，请取消勾选未实际随本批交接的少数例外。</p>
        {[
          ['自动纳入',rows.filter(x=>x.eligible&&!exclude.includes(x.route))],
          ['前置不足，可人工纳入',rows.filter(x=>x.overrideable)],
          ['已人工排除',rows.filter(x=>x.eligible&&exclude.includes(x.route))],
          ['已确认，不重复更新',rows.filter(x=>!x.eligible&&!x.overrideable)]
        ].filter(([,items])=>items.length).map(([title,items])=><div key={title}><h3>{title}</h3>{items.map(x=><label className="check" key={x.route}><input type="checkbox" disabled={(!x.eligible&&!x.overrideable)||busy} checked={x.eligible?!exclude.includes(x.route):forceInclude.includes(x.route)} onChange={e=>{
          setOverrideConfirmed(false);
          if(x.eligible)setExclude(e.target.checked?exclude.filter(r=>r!==x.route):[...exclude,x.route]);
          else setForceInclude(e.target.checked?[...forceInclude,x.route]:forceInclude.filter(r=>r!==x.route));
        }}/><span>{routeName(s,s.routes.find(r=>r.id===x.route))}</span><small>{forceInclude.includes(x.route)?'人工纳入 · 实际交接确认':exclude.includes(x.route)?'人工排除':x.eligible?'自动符合':x.reason}{x.overrideable&&`；缺少记录：${x.missingPrerequisites.map(p=>p.label).join('、')}`}</small></label>)}</div>)}
        {forceInclude.length>0&&<label className="check"><input type="checkbox" checked={overrideConfirmed} disabled={busy} onChange={e=>setOverrideConfirmed(e.target.checked)}/>我确认人工纳入的 {forceInclude.length} 条邮路实际随本批交接；缺失前序将依据本次事实显示为系统推断。</label>}
        {!rows.length&&<p>没有匹配的有效邮路。</p>}
        <button disabled={busy||!valid||eligible.length-excluded.length+forceInclude.length===0||(forceInclude.length>0&&!overrideConfirmed)} onClick={submit}>{busy?'正在记录…':'确认交接'}</button>
      </section>}
    </>}
    <EventLog s={s} actor={actor} run={run}/>
  </>;
}
