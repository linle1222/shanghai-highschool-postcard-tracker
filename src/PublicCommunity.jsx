import React,{useEffect,useState} from 'react';
import './community.css';
export function Announcements({api}){
 const [items,setItems]=useState([]),[all,setAll]=useState(false),[error,setError]=useState(''),[more,setMore]=useState(false),[busy,setBusy]=useState(false);
 async function load(offset=0){setBusy(true);try{const r=await api('public/announcements?limit=50&offset='+offset);setItems(v=>offset?[...v,...r.items]:r.items);setMore(r.items.length===50);setError('');}catch{setError('公告暂时无法读取');}finally{setBusy(false);}}
 useEffect(()=>{load();},[]);
 if(!items.length&&!error)return null;
 return <section className="community announcements" aria-label="系统公告"><h2>系统公告</h2>{error&&<p role="status">{error}</p>}{(all?items:items.slice(0,3)).map(a=><details key={a.id}><summary>{a.pinned?'置顶 · ':''}{a.title}</summary><p className="plain-text">{a.body}</p><small>{new Date(a.published_at).toLocaleString('zh-CN')}</small><p>想说些什么嘛？</p><Feedback api={api}/></details>)}<button className="secondary" onClick={()=>setAll(!all)}>{all?'收起公告':'查看全部公告'}</button>{all&&more&&<button className="secondary" disabled={busy} onClick={()=>load(items.length)}>加载更多公告</button>}</section>;
}
export function Feedback({api}){
 const [open,setOpen]=useState(false),[category,setCategory]=useState('bug'),[body,setBody]=useState(''),[contact,setContact]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[received,setReceived]=useState(false);
 async function submit(e){e.preventDefault();setBusy(true);setError('');setReceived(false);try{await api('public/feedback',{category,body,contact});setReceived(true);setBody('');setContact('');}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <section className="community"><button className="secondary" onClick={()=>setOpen(!open)} aria-expanded={open}>给开发者留言</button>{open&&<form onSubmit={submit}><h2>给开发者留言 / 意见反馈</h2><p className="muted">留言不会公开，仅指定的开发者反馈负责人可查看。请勿填写密码。</p><label>类型<select value={category} onChange={e=>setCategory(e.target.value)}>{[['bug','Bug反馈'],['suggestion','功能建议'],['question','使用疑问'],['other','其他']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label>正文<textarea required value={body} onChange={e=>setBody(e.target.value)} rows={6}/></label><small>{Array.from(body).length} / 10000字符</small><label>联系方式（可选）<input value={contact} onChange={e=>setContact(e.target.value)}/></label>{error&&<p role="alert">{error}</p>}{received&&<p role="status">留言已收到，谢谢你的反馈。</p>}<button disabled={busy||!body.trim()||Array.from(body).length>10000||Array.from(contact).length>200}>{busy?'正在提交…':'提交留言'}</button></form>}</section>;
}
