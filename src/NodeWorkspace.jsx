import React,{useState,useEffect} from 'react';
import NodeHandoff from './NodeHandoff.jsx';
import DirectionHandoff from './DirectionHandoff.jsx';
import SchoolDashboard from './SchoolDashboard.jsx';
import EffectiveDisplay from './EffectiveDisplay.jsx';

export default function NodeWorkspace(props){
  const [page,setPage]=useState('handoff'),[mode,setMode]=useState(props.routeFocus?'route':'node'),[overview,setOverview]=useState(null),[error,setError]=useState('');
  // The expensive compatibility dashboard is loaded only after the user opens it.
  useEffect(()=>{if(page!=='overview')return;let alive=true;props.api('workbench/state').then(v=>{if(alive)setOverview(v);}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[page,props.s]);
  return <div className="school-workspace"><nav className="school-subnav" aria-label="学校工作台导航"><button className={page==='handoff'?'active':''} onClick={()=>setPage('handoff')}>交接相关</button><button className={page==='overview'?'active':''} onClick={()=>setPage('overview')}>概览</button></nav>
    <div hidden={page!=='handoff'}><nav className="school-subnav"><button className={mode==='node'?'active':''} onClick={()=>setMode('node')}>登记交接</button><button className={mode==='route'?'active':''} onClick={()=>setMode('route')}>按邮路查询</button></nav><div hidden={mode!=='node'}><NodeHandoff {...props}/></div>{mode==='route'&&<DirectionHandoff {...props} nodeMode/>}</div>
    {page==='overview'&&(overview?<><EffectiveDisplay s={overview}/><SchoolDashboard s={overview} actor={props.actor}/></>:<p role="status">{error||'正在加载本校工作台…'}</p>)}
  </div>;
}
