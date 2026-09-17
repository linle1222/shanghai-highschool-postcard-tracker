import React from 'react';
export default function Tasks({s,actor,onChoose}){
 if(actor==='public'||actor==='admin')return null;
 const options=new Map();
 for(const r of s.routes){const p=s.projections[r.id][0].steps;for(const x of p){
  if(x.school!==actor||x.source==='人工确认'||x.source==='批量同步')continue;
  const a=s.schools.find(v=>v.id===r.from),b=s.schools.find(v=>v.id===r.to);
  let task;
  if(x.index<2)task={scope:'origin',related:r.from,kind:x.index===0?'send':'receive',title:x.index===0?'本校已发出':`接收来自${a.name}`};
  else if(x.index>=p.length-2)task={scope:'destination',related:r.to,kind:x.index===p.length-2?'send':'receive',title:x.index===p.length-2?`下发至${b.name}`:'本校已接收'};
  else task={scope:'district',fromDistrict:a.district,toDistrict:b.district,kind:x.index===2?'send':'receive',title:`${a.district} → ${b.district} · ${x.index===2?'发出':'接收'}`};
  options.set(task.title,task);
 }}
 return <section className="tasks"><h2>本校待关注交接</h2><div className="actions">{[...options.values()].map(t=><button className="secondary" key={t.title} onClick={()=>onChoose(t)}>{t.title}</button>)}</div>{!options.size&&<p className="muted">首批暂无待确认交接。补寄可在下方填写批次名称。</p>}</section>;
}
