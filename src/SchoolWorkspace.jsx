import React,{useState} from 'react';
import Workbench from './Workbench.jsx';
import SchoolDashboard from './SchoolDashboard.jsx';
import RouteMaintenance from './RouteMaintenance.jsx';
import './school-dashboard.css';
import EffectiveDisplay from './EffectiveDisplay.jsx';
import DirectionHandoff from './DirectionHandoff.jsx';
import NodeWorkspace from './NodeWorkspace.jsx';

export default function SchoolWorkspace(props){
  const [page,setPage]=useState(props.routeFocus?'handoff':'overview');
  if(props.s.nodeCatalog)return <NodeWorkspace {...props}/>;
  return <div className="school-workspace">
    <nav className="school-subnav" aria-label="学校工作台导航">
      {[['overview','概览'],...(!props.s.defaultEligible?[['maintenance','本届邮路维护']]:[]),['handoff','交接记录']].map(([key,name])=><button key={key} type="button" className={page===key?'active':''} aria-current={page===key?'page':undefined} onClick={()=>setPage(key)}>{name}</button>)}
    </nav>
    {page==='overview'&&<><EffectiveDisplay s={props.s}/><SchoolDashboard s={props.s} actor={props.actor}/></>}
    {page==='maintenance'&&<RouteMaintenance s={props.s} actor={props.actor} api={props.api} reload={props.reload}/>}
    {/* Keep the existing component mounted while switching local tabs, preserving its form. */}
    <div hidden={page!=='handoff'}>{props.s.defaultEligible&&<DirectionHandoff {...props}/>}<Workbench {...props}/></div>
  </div>;
}
