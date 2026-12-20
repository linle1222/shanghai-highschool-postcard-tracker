import React,{useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import QRCode from 'qrcode';
import SchoolWorkspace from './SchoolWorkspace.jsx';
import AdminWorkspace from './AdminWorkspace.jsx';
import {useSchoolReview} from './SchoolOperationReview.jsx';
import './style.css';
import EffectiveDisplay from './EffectiveDisplay.jsx';
import {createPublicRouteSource} from './public-route-source.mjs';
import {publicDistricts,schoolDistrict,districtSchools} from './public-school-selection.mjs';
import {Announcements,Feedback} from './PublicCommunity.jsx';
import {resolveRoutePath} from '../lib/route-path.mjs';

async function api(path,body){const r=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const value=await r.json();if(!r.ok){const error=Error(value.error);error.status=r.status;error.code=value.code;throw error;}return value;}
const names=(s,id)=>s.schools.find(x=>x.id===id)?.name||id;
const routeName=(s,r)=>`${names(s,r.from)} → ${names(s,r.to)}`;
function Select({label,value,onChange,options}){return <label>{label}<select value={value} onChange={e=>onChange(e.target.value)}>{options.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;}
function Timeline({s,rows}){return <ol className="timeline">{rows.map((x,i)=><li key={i} className={x.done?'done':''}><span className="dot">{x.done?'✓':i+1}</span><div><strong>{x.label}</strong><small>{names(s,x.school)} · {x.date|| (x.done?'日期未知':'等待记录')}</small>{x.source==='系统推断'&&<small>{x.inferenceReason||'根据后续节点状态推定，仅供参考'}</small>}</div><span className="tag">{x.source}</span></li>)}</ol>;}
function Query({s:metadata,actor,onOpen,onError}){
 const [s,setS]=useState(()=>metadata.routes?metadata:{...metadata,routes:[],projections:{},effectiveDisplay:[]});
 const linked=new URLSearchParams(location.search).get('route');const initial=s.routes.find(r=>r.id===linked)||s.routes[0]||{from:s.schools[0]?.id||'',to:s.schools[1]?.id||s.schools[0]?.id||''};
 const [from,setFrom]=useState(initial.from),[to,setTo]=useState(initial.to),[result,setResult]=useState(initial),[qr,setQr]=useState('');
 const [pending,setPending]=useState(!metadata.routes),source=useRef(null),request=useRef(0);
 const [initialLoading,setInitialLoading]=useState(!metadata.routes);
 const [fromDistrict,setFromDistrict]=useState(()=>schoolDistrict(s.schools,initial.from)),[toDistrict,setToDistrict]=useState(()=>schoolDistrict(s.schools,initial.to));
 if(!source.current)source.current=createPublicRouteSource(api,location.search,metadata.routes?initial:null);
 useEffect(()=>()=>{request.current++;source.current.cancel();},[]);
 useEffect(()=>{if(metadata.routes)return;source.current.refresh(metadata).then(value=>{if(value){setS(value.state);if(value.result)setResult(value.result);if(value.initial){setFrom(value.result.from);setTo(value.result.to);setFromDistrict(schoolDistrict(value.state.schools,value.result.from));setToDistrict(schoolDistrict(value.state.schools,value.result.to));setPending(false);setInitialLoading(false);}}}).catch(onError);},[metadata]);
 useEffect(()=>{if(result?.id)QRCode.toDataURL(`${location.origin}/?route=${result.id}`,{width:160,margin:2}).then(setQr);else setQr('');},[result?.id]);
 const views=result?.id?s.projections[result.id]:result?.materialized===false?s.virtualProjection:null;
 const rows=views?.[0]?.steps||[];const computed=rows.filter(x=>x.done).at(-1);
 const adjustment=(s.effectiveDisplay||[]).find(x=>x.route===result.id&&x.batch===(views?.[0]?.batch||'首批')&&x.state!=='revoked');
 const last=s.displayVerified===false?{label:'进度待核实'}:adjustment?{label:adjustment.label}:computed||(result.materialized===false?{label:'该邮路已启用，暂无物流记录。'}:null);
 const additional=views?.slice(1)||[];
 const aggregate=additional.length ? (views.every(v=>v.steps.every(x=>x.done))?'所有已登记批次已到达':`首批${rows.every(x=>x.done)?'已到达':'流转中'}；另有 ${additional.length} 个补寄批次${additional.every(v=>v.steps.every(x=>x.done))?'已到达':'流转中'}`) : null;
 async function query(e){e.preventDefault();if(!pending&&s.routes.some(r=>r.id===result.id&&r.from===from&&r.to===to))return;const ticket=++request.current;setPending(true);try{const value=await source.current.query(metadata,{from,to});if(value&&ticket===request.current){setS(value.state);setResult(value.result);}}catch(error){if(ticket===request.current)onError(error);}finally{if(ticket===request.current)setPending(false);}}
 if(initialLoading)return <p role="status">正在加载邮路…</p>;
 return <><form className="query" onSubmit={query}><Select label="寄件区" value={fromDistrict} onChange={d=>{setFromDistrict(d);setFrom(districtSchools(s.schools,d)[0]?.id||'');}} options={publicDistricts}/><Select label="寄件学校" value={from} onChange={setFrom} options={districtSchools(s.schools,fromDistrict)}/><Select label="收件区" value={toDistrict} onChange={d=>{setToDistrict(d);setTo(districtSchools(s.schools,d)[0]?.id||'');}} options={publicDistricts}/><Select label="收件学校" value={to} onChange={setTo} options={districtSchools(s.schools,toDistrict)}/><button>查询邮路</button></form>{pending?<p role="status">正在加载邮路…</p>:<div className="result"><section className="summary"><p>{routeName(s,result)} · {s.cycle}</p><p className="muted">当前状态</p><h1>{last?.label||'暂无已确认进度'}</h1>{aggregate&&<p className="notice">{aggregate}。批次进度仅代表已登记运输，不能确定单张明信片所在批次。</p>}{views&&<p>首批 · 有进度依据 {rows.filter(x=>x.done).length} / {rows.length} 个阶段</p>}<EffectiveDisplay s={result.id?s:{...s,effectiveDisplay:[]}} route={result.id}/><hr/><p>当前显示的是邮路状态，不是单张明信片的逐件签收证明。</p>{!views&&<p className="notice">理论邮路：{[result.from,...resolveRoutePath(s,result).map(n=>n.hostSchool),result.to].filter((x,i,a)=>i===0||x!==a[i-1]).map(x=>names(s,x)).join(' → ')}。系统推断，仅供参考；没有证据证明此学校组合实际参与本次运输。</p>}<p className="muted">最后更新时间：{s.routes.find(r=>r.id===result.id)?.updatedAt&&new Date(s.routes.find(r=>r.id===result.id).updatedAt).toLocaleString('zh-CN')||'暂无记录'}</p>{qr&&<details><summary>分装袋二维码 / 短编号</summary><a href={`/?route=${result.id}`}><img width="160" height="160" src={qr} alt="本邮路二维码"/></a><p>{result.code} · {result.id}</p><small>二维码打开当前本地地址；其他设备需可访问此地址。本 Demo 仅监听本机。</small></details>}{result.id&&actor!=='public'&&<button className="secondary" onClick={()=>onOpen(result.id)}>处理这条邮路</button>}</section><section className="records">{views?views.map(v=><React.Fragment key={v.batch}><h2>{v.batch==='首批'?'系统流转记录 · 首批':`系统流转记录 · 逻辑批次 ${v.batch}`}</h2><Timeline s={s} rows={v.steps}/></React.Fragment>):<p>系统中尚未创建此邮路。若你确认该邮路应存在，请联系本校外联部或活动管理员。</p>}</section></div>}</>;
}
function EventLog({s,run}){return <section className="log"><h2>本校最近操作</h2>{!s.activity.length?<p className="muted">尚无操作记录</p>:s.activity.slice().reverse().map(e=><div className="logrow" key={e.id}><div><strong>{e.kind==='send'?'已发出':'已接收'} · {e.batch}{!e.active?' · 已撤销或替代':''}</strong><small>实际：{e.occurred_at} / 录入：{new Date(e.recorded_at).toLocaleString('zh-CN')} · {e.members.join('、')}</small><small>{e.note}</small>{e.inclusion&&<><small>自动符合：{e.inclusion.automatic.join('、')||'无'}；人工排除：{e.inclusion.excluded.join('、')||'无'}</small>{e.inclusion.manual.map(m=><small key={m.route}>人工纳入：{m.route}；原缺少：{m.missingPrerequisites.map(p=>p.label).join('、')}</small>)}</>}</div>{e.active&&<div><button className="secondary" onClick={()=>run({action:'retract',cycle:s.cycle,target:e.id})}>撤销</button><details><summary>排除部分邮路</summary>{e.members.map(id=><button className="secondary" key={id} onClick={()=>run({action:'exclude',cycle:s.cycle,target:e.id,exclude:[id]})}>排除 {id}</button>)}</details></div>}</div>)}</section>;}
function App(){
 const [s,setS]=useState(null),[work,setWork]=useState(null),[account,setAccount]=useState(null),[tab,setTab]=useState(location.pathname==='/admin'?'admin':location.pathname==='/workbench'?'work':'query'),[message,setMessage]=useState(''),[focus,setFocus]=useState(null);
 const generation=useRef(0),loading=useRef(false),identity=useRef(null);
 const publicReady=useRef(false);
 const clearPrivate=()=>{generation.current++;identity.current=null;setAccount(null);setWork(null);setFocus(null);};
 const publicError=e=>{clearPrivate();publicReady.current=false;setS(null);setMessage(e.message);};
 async function reload(){
   if(loading.current)return;loading.current=true;const version=generation.current;
   try{
     const [metadata,me]=await Promise.all([api('public/metadata'),api('auth/me')]);
     let pub=metadata;
     if(!publicReady.current){const initial=await createPublicRouteSource(api,location.search).refresh(metadata);pub={...metadata,...initial.state};}
     if(version!==generation.current)return;
     publicReady.current=true;
     setS(pub);
     const a=me.account&&!me.account.must_change_password?me.account:null;
     if(identity.current!==a?.id){setWork(null);setFocus(null);identity.current=a?.id;}
     setAccount(a);
     if(a?.role==='school'){
       const data=await api('workbench/node-catalog');
       if(version===generation.current&&identity.current===a.id)setWork(data);
     }else setWork(null);
   }catch(e){if(version===generation.current)publicError(e);}
   finally{loading.current=false;}
 }
 useEffect(()=>{reload();const timer=setInterval(reload,3000);return()=>{clearInterval(timer);generation.current++;};},[]);
 async function staffApi(path,body){try{return await api(path,body);}catch(e){if(e.status===401||e.code==='PASSWORD_CHANGE_REQUIRED'){clearPrivate();setTab('query');}throw e;}}
 const review=useSchoolReview(staffApi,reload);
 useEffect(()=>{review.cancel();},[account?.id]);
 async function run(command,receipt={}){
   if(command.action!=='fact'){const result=await review.save('action',command);if(result)setMessage(result.message||'操作已完成');return result;}
   try{const r=await staffApi('action',{command,...receipt});setMessage(r.message);await reload();return r;}
   catch(e){
     if(receipt.requestId&&(!e.status||e.status>=500)){
       try{const result=await staffApi('requests/'+receipt.requestId);if(result.status==='recorded'){setMessage('已核实此前请求已记录，未重复提交。');await reload();return result;}}catch{}
     }
     setMessage(e.message);return null;
   }
 }
 async function logout(){try{await api('auth/logout',{});}catch(e){setMessage(e.message);}finally{clearPrivate();setTab('query');}}
 if(!s)return <main><p role="status">{message||'正在加载邮路…'}</p></main>;
 return <><header><strong>上海高中明信片邮路追踪</strong><nav><button className={tab==='query'?'active':''} onClick={()=>setTab('query')}>邮路查询</button>{account?.role==='school'&&<button className={tab==='work'?'active':''} onClick={()=>setTab('work')}>学校工作台</button>}{account?.role==='organizer_admin'&&<><button className={tab==='admin'?'active':''} onClick={()=>setTab('admin')}>管理员工作台</button><a href="/admin/accounts">账号管理</a></>}</nav></header><main><div className="identity"><span>{s.cycle} 届</span>{account?<span>{account.username} · {account.role==='school'?names(s,account.school_id):'组织管理员'} <a href="/change-password">修改密码</a> <button className="secondary" onClick={logout}>退出登录</button></span>:<a href="/login">工作人员登录</a>}</div>{message&&<div role="status" className="notice">{message}<button className="dismiss" onClick={()=>setMessage('')}>关闭</button></div>}{account?.role==='school'&&review.dialog}{tab==='admin'&&account?.role==='organizer_admin'?<AdminWorkspace key={account.id} api={staffApi}/>:tab==='query'?<><Announcements api={api}/><Query s={s} onError={publicError} actor={account?.role==='school'?account.school_id:'public'} onOpen={id=>{setFocus(id);setTab('work');}}/></>:work&&account?.role==='school'?<SchoolWorkspace key={account.id+':'+(focus||'all')} s={work} actor={account.school_id} run={run} api={staffApi} EventLog={EventLog} routeFocus={focus} reload={reload}/>:<p className="notice">{account?'正在加载本校工作台…':'请先登录学校账号。'} <a href="/login">前往登录</a></p>}</main><footer>SHHS Post · 邮路进度仅供参考<span className="footer-credit">Designed &amp; Developed by linle_1222</span><a className="icp-link" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">沪ICP备2026049485号</a></footer></>;
}
createRoot(document.getElementById('root')).render(<App/>);
