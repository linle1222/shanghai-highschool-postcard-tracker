import React,{useEffect,useState} from 'react';
import SchoolPicker from './SchoolPicker.jsx';
import NodeHandoff from './NodeHandoff.jsx';

export default function AdminDirection({catalog,api,reload}){
 const [actor,setActor]=useState(''),[nodeCatalog,setNodeCatalog]=useState(null),[error,setError]=useState('');
 useEffect(()=>{setNodeCatalog(null);setError('');if(!actor)return;let live=true;api('admin/node-catalog?'+new URLSearchParams({school:actor})).then(v=>{if(live)setNodeCatalog(v);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[actor]);
 return <section><p className="muted">用于补记已经实际发生、但尚未登记的交接。由当前管理员操作，记录实际交接学校、原因和依据。</p><SchoolPicker label="实际交接学校" value={actor} onChange={setActor} items={catalog.schools}/>{error&&<p role="alert">{error}</p>}{nodeCatalog&&<NodeHandoff key={actor} s={nodeCatalog} api={api} reload={reload} administrator/>}</section>;
}
