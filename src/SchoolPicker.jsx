import React,{useId,useState} from 'react';

// Typed text is never a node ID; only permitted caller-supplied objects are selected.
export default function SchoolPicker({label,value,onChange,items,disabled=false}){
 const id=useId(),[query,setQuery]=useState(''),[open,setOpen]=useState(false);
 const selected=items.find(x=>x.id===value),matches=items.filter(x=>(x.name+' '+(x.district||'')).includes(query.trim()));
 return <div className="school-picker"><label htmlFor={id}>{label}</label><input id={id} disabled={disabled} value={open?query:selected?.name||''} placeholder="输入名称搜索，或点击选择" autoComplete="off" aria-expanded={open} aria-controls={id+'-choices'} onFocus={()=>{setQuery('');setOpen(true);}} onChange={e=>{setQuery(e.target.value);setOpen(true);}} onKeyDown={e=>{if(e.key==='Escape')setOpen(false);}}/>
  {open&&!disabled&&<div className="school-picker-options" id={id+'-choices'}><button type="button" className="secondary" onClick={()=>setOpen(false)}>收起选择</button>{matches.map(x=><button type="button" key={x.id} aria-pressed={value===x.id} onClick={()=>{onChange(x.id);setOpen(false);setQuery('');}}>{x.name}{x.district&&<small>{x.district}</small>}</button>)}{!matches.length&&<p>没有匹配的学校或分拣节点</p>}</div>}
 </div>;
}
