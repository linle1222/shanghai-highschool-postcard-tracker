import React,{useState} from 'react';
import {useSchoolReview} from './SchoolOperationReview.jsx';

function RegistrationRow({route,s,save,busy}){
  const [edit,setEdit]=useState(null),[confirm,setConfirm]=useState(false);
  const facts=s.routeFacts[route.id];
  const receiver=s.schools.find(x=>x.id===route.to)?.name||'学校资料缺失';
  const snapshot=()=>({active:route.active,declaredCount:route.declaredCount??null});
  return <li>
    <div className="school-registration-info"><h3>{s.schools.find(x=>x.id===route.from)?.name} → {receiver}</h3>
      <p>当前申报：{route.declaredCount===undefined?'未申报':`${route.declaredCount} 张`} · {route.active?'登记有效':'登记已停用'}</p>
      <small>有效物流事实：{facts.hasEffective?'有':'无'}{!facts.hasEffective&&facts.hasHistory?'（有历史事实，现已撤销）':''}</small>
      <a href={`/?route=${encodeURIComponent(route.id)}`} target="_blank" rel="noreferrer">查看邮路</a>
    </div>
    <div className="school-registration-actions">
      {edit?<form onSubmit={async e=>{e.preventDefault();if(edit.value==='')return;const ok=await save({action:'updateCount',route:route.id,declaredCount:Number(edit.value),expectedRecord:edit.expected});if(ok)setEdit(null);}}>
        <label>申报张数 · {receiver}<input type="number" required min="0" step="1" value={edit.value} disabled={busy} onChange={e=>setEdit({...edit,value:e.target.value})}/></label>
        <button disabled={busy}>保存张数</button><button className="secondary" type="button" disabled={busy} onClick={()=>setEdit(null)}>取消</button>
      </form>:<button className="secondary" disabled={busy} onClick={()=>setEdit({value:route.declaredCount===undefined?'':String(route.declaredCount),expected:snapshot()})}>修改张数</button>}
      {route.active&&(confirm?<div className="school-stop-confirm"><p>确认停用寄往{receiver}的登记？不删除历史、不撤销物流事实，后续交接将按现有规则排除此邮路。</p>
        <button disabled={busy} onClick={async()=>{if(await save({action:'deactivate',route:route.id,confirmed:true,expectedRecord:snapshot()}))setConfirm(false);}}>确认停用</button>
        <button className="secondary" disabled={busy} onClick={()=>setConfirm(false)}>暂不停用</button>
      </div>:<button className="secondary" disabled={busy} onClick={()=>setConfirm(true)}>停用误登记</button>)}
      {!route.active&&<button className="secondary" disabled={busy} onClick={()=>save({action:'reactivate',route:route.id,confirmed:true,expectedRecord:snapshot()})}>重新启用登记</button>}
    </div>
  </li>;
}

export default function RouteMaintenance({s,actor,api,reload}){
  const review=useSchoolReview(api,reload);
  const [to,setTo]=useState(''),[count,setCount]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  const school=s.schools.find(x=>x.id===actor);
  const routes=s.routes.filter(r=>r.cycle===s.cycle&&r.from===actor);
  const targets=s.schools.filter(x=>x.id!==actor&&!routes.some(r=>r.to===x.id));
  async function save(command){
    setBusy(true);setMessage('');setError('');
    try{const result=await review.save('route-maintenance',{...command,cycle:s.cycle});if(!result)return false;setMessage(result.message||'操作已完成');return true;}
    catch(e){setError(e.message);return false;}finally{setBusy(false);}
  }
  if(!school)return <p className="notice">请使用学校账号登录；本入口仅维护本校寄出的登记。</p>;
  return <div className="school-maintenance"><h1>本届邮路维护</h1>
    {review.dialog}
    <p className="muted">{school.name} · {s.cycle} 届 · 本校寄出登记</p>
    <p className="school-note">申报张数仅为当前登记资料，不代表已分装、已发出或已接收。寄往本校的邮路由寄件学校登记，本校只读查看。误登记统一停用，不物理删除。</p>
    {message&&<p role="status" className="notice">{message}</p>}{error&&<p role="alert" className="notice">{error}</p>}
    <section aria-label="新增寄出邮路"><h2>新增寄出邮路</h2>
      <form className="school-registration-form" onSubmit={async e=>{e.preventDefault();if(count==='')return;if(await save({action:'create',to,declaredCount:Number(count)})){setTo('');setCount('');}}}>
        <label>目标学校<select required value={targets.some(x=>x.id===to)?to:''} disabled={busy} onChange={e=>setTo(e.target.value)}><option value="">请选择</option>{targets.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label>
        <label>当前申报张数<input type="number" required min="0" step="1" value={count} disabled={busy} onChange={e=>setCount(e.target.value)}/></label>
        <button disabled={busy||!targets.length}>{busy?'正在保存…':'添加邮路'}</button>
      </form>{!targets.length&&<small>当前名单中没有尚未登记的目标学校；已停用登记也不会重复创建。</small>}
    </section>
    <section aria-label="本校本届全部寄出登记"><h2>本校本届全部寄出登记 · {routes.length} 条</h2>
      {!routes.length?<p className="school-empty">尚无寄出登记。</p>:<ul className="school-registration-list">{routes.map(r=><RegistrationRow key={r.id} route={r} s={s} busy={busy} save={save}/>)}</ul>}
    </section>
  </div>;
}
