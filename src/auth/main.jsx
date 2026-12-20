import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../style.css';
import './auth.css';

async function api(path,body){
  const response=await fetch('/api/auth/'+path,{credentials:'same-origin',cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const result=await response.json();
  if(!response.ok){if(response.status===401&&path!=='login')location.replace('/login');if(result.code==='PASSWORD_CHANGE_REQUIRED')location.replace('/change-password');throw Error(result.error||'操作失败，请稍后重试');}
  return result;
}
let phase='A';
const home=account=>account.must_change_password?'/change-password':account.role==='organizer_admin'?(['B2','B3'].includes(phase)?'/admin':'/admin/accounts'):'/account';
function App(){
  const [account,setAccount]=useState(undefined),[displayPhase,setPhase]=useState('A'),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{let live=true;api('me').then(r=>{if(live){setAccount(r.account);setPhase(r.phase);phase=r.phase;}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
  async function logout(){setBusy(true);try{await api('logout',{});location.replace('/login');}catch(e){setError(e.message);setBusy(false);}}
  return <><header><strong>SHHS Post</strong><span>学校账号服务</span><a href="/">返回首页</a>{account&&<button className="secondary" disabled={busy} onClick={logout}>退出登录</button>}</header><main className={location.pathname==='/login'?'auth-main auth-login':'auth-main'}>
    {error&&<p role="alert" className="notice">{error}</p>}
    {account===undefined?<p>正在读取账号信息…</p>:!account?<Credentials/>:location.pathname==='/change-password'||account.must_change_password?<Credentials account={account}/>:location.pathname==='/admin/accounts'&&account.role==='organizer_admin'?<Admin/>:<section className="auth-panel"><h1>账号已就绪</h1><p>{account.username} · {account.role==='school'?'学校账号':'活动管理员'}</p><p>Phase A 仅启用账号服务，尚未接入学校物流工作台。</p><a href="/change-password">修改密码</a>{account.role==='organizer_admin'&&<p><a href="/admin/accounts">管理学校账号</a></p>}</section>}
  </main>{location.pathname!=='/login'&&<footer>{displayPhase==='A'?'Phase A · 独立认证验证环境，不提供物流操作':'B3 · 统一审计与持久人工展示调整；尚未批准生产部署'}</footer>}</>;
}
function Credentials({account}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function submit(event){
    event.preventDefault();const form=event.currentTarget,data=new FormData(form);setError('');
    if(account&&data.get('new_password')!==data.get('confirmation')){setError('两次新密码不一致');return;}
    setBusy(true);
    const body=account?{current_password:data.get('password'),new_password:data.get('new_password')}:{username:data.get('username'),password:data.get('password')};
    form.reset();
    try{const r=await api(account?'change-password':'login',body);location.replace(home(r.account));}catch(e){setError(e.message);setBusy(false);}
  }
  return <section className="auth-panel auth-narrow"><h1>{account?'修改密码':'学校账号登录'}</h1><p className="muted">{account?.must_change_password?'首次登录或密码已重置，请先设置自己的密码。':account?'修改后，其他设备上的登录将失效。':'请使用活动管理员提供的账号。'}</p><form onSubmit={submit}>
    {!account&&<label>用户名<input name="username" autoComplete="username" required maxLength={64}/></label>}
    <label>{account?'当前密码 / 临时密码':'密码'}<input name="password" type="password" autoComplete="current-password" required maxLength={256}/></label>
    {account&&<><label>新密码<input name="new_password" type="password" autoComplete="new-password" required maxLength={256}/><small>12–128 个字符，请勿重复使用临时密码。</small></label><label>再次输入新密码<input name="confirmation" type="password" autoComplete="new-password" required maxLength={256}/></label></>}
    {error&&<p className="notice" role="alert">{error}</p>}<button disabled={busy}>{busy?'正在验证…':account?'确认修改密码':'登录'}</button>
  </form>{account&&!account.must_change_password&&<p><a href={home(account)}>返回</a></p>}</section>;
}
function Admin(){
  const [schools,setSchools]=useState([]),[rows,setRows]=useState([]),[total,setTotal]=useState(0),[filter,setFilter]=useState(''),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[secret,setSecret]=useState(null),[confirmation,setConfirmation]=useState(null);
  useEffect(()=>{let live=true;api('admin/schools').then(r=>{if(live)setSchools(r.schools);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
  useEffect(()=>{let live=true;setRows([]);api('admin/accounts?'+new URLSearchParams({school_id:filter,offset,limit:50})).then(r=>{if(live){setRows(r.accounts);setTotal(r.total);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[filter,offset,revision]);
  useEffect(()=>{const clear=()=>{if(document.hidden)setSecret(null);};document.addEventListener('visibilitychange',clear);const timer=setTimeout(()=>setSecret(null),300000);return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',clear);};},[secret]);
  async function perform(path,body){setBusy(true);setError('');try{const r=await api(path,body);setSecret(r.temporary_password?{username:r.account.username,password:r.temporary_password}:null);setConfirmation(null);setRevision(v=>v+1);}catch(e){setError(e.message);}finally{setBusy(false);}}
  const locked=busy||Boolean(secret);
  return <><div className="auth-title"><h1>学校账号管理</h1><a href="/change-password">修改我的密码</a></div><p className="muted">账号绑定现有学校名单。B2 管理员可在独立工作台办理有审计的业务操作。</p>
    {error&&<p className="notice" role="alert">{error}</p>}
    {secret&&<section className="auth-panel auth-secret" aria-label="一次性临时密码"><h2>请安全交付临时密码</h2><p>账号：{secret.username}</p><p className="auth-password">{secret.password}</p><p>仅本次显示；关闭、离开页面或切换到后台后清除，最多保留 5 分钟。首次登录必须改密。</p><button onClick={()=>setSecret(null)}>已保存，关闭</button></section>}
    <section className="auth-panel"><h2>新增学校账号</h2><form className="auth-create" onSubmit={e=>{e.preventDefault();const f=e.currentTarget,d=new FormData(f);perform('admin/accounts',{username:d.get('username'),school_id:d.get('school_id')});f.reset();}}><label>所属学校<select name="school_id" required disabled={locked}><option value="">请选择学校</option>{schools.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>用户名<input name="username" required maxLength={64} disabled={locked} autoComplete="off"/><small>3–64 位字母、数字、点、下划线或短横线</small></label><button disabled={locked}>创建并生成临时密码</button></form></section>
    <section className="auth-panel"><div className="auth-title"><h2>学校账号清单（{total}）</h2><label>筛选学校<select value={filter} disabled={locked} onChange={e=>{setFilter(e.target.value);setOffset(0);}}><option value="">全部学校</option>{schools.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label></div>
      {confirmation&&<div className="notice"><p>确认{confirmation.action==='reset-password'?'重置密码':confirmation.row.enabled?'停用':'启用'}账号「{confirmation.row.username}」？现有登录不会继续保留。</p><button disabled={busy} onClick={()=>perform(`admin/accounts/${confirmation.row.id}/${confirmation.action}`,confirmation.action==='enabled'?{enabled:!confirmation.row.enabled}:{})}>确认操作</button><button className="secondary" disabled={busy} onClick={()=>setConfirmation(null)}>取消</button></div>}
      <div className="auth-list">{rows.map(row=><article key={row.id}><div><strong>{row.username}</strong><small>{schools.find(s=>s.id===row.school_id)?.name||'学校信息待核对'}</small></div><span>{row.enabled?'已启用':'已停用'}{row.must_change_password?' · 待改密':''}</span><div><button className="secondary" disabled={locked} onClick={()=>setConfirmation({row,action:'enabled'})}>{row.enabled?'停用':'启用'}</button><button className="secondary" disabled={locked} onClick={()=>setConfirmation({row,action:'reset-password'})}>重置密码</button></div></article>)}</div>
      {!rows.length&&<p className="muted">当前没有可显示的账号。</p>}<div className="auth-pages"><button className="secondary" disabled={locked||offset===0} onClick={()=>setOffset(v=>v-50)}>上一页</button><span>第 {Math.floor(offset/50)+1} 页</span><button className="secondary" disabled={locked||offset+50>=total} onClick={()=>setOffset(v=>v+50)}>下一页</button></div>
    </section></>;
}
createRoot(document.getElementById('auth-root')).render(<App/>);
