// Single deterministic route resolver. No graph search, facts or persistence.
export function sortingNodes(s){
  const ordinary=Object.entries(s.hubs).map(([district,hostSchool])=>({id:`sorting:${s.cycle}:${district}`,district,hostSchool}));
  const special=s.pudongTopology;
  if(special&&(special.cycle!==s.cycle||Object.hasOwn(s.hubs,'浦东新区')))throw Error('分拣拓扑配置无效');
  const nodes=[...ordinary,...(special?.nodes||[])];
  if(new Set(nodes.map(n=>n.id)).size!==nodes.length)throw Error('分拣节点身份重复');
  return nodes.map(n=>{
    const host=s.schools.find(x=>x.id===n.hostSchool&&x.district===n.district);
    if(!host)throw Error('分拣节点学校无效');
    const districtName=s.districts?.find(x=>x.id===n.district)?.name||n.district;
    return {...n,type:'sorting',cycle:s.cycle,name:`${districtName}分拣节点（${host.name}）`};
  });
}

export function resolveRoutePath(s,r){
  const a=s.schools.find(x=>x.id===r.from),b=s.schools.find(x=>x.id===r.to);
  if(!a||!b)throw Error('邮路学校不存在');
  // Legacy Demo snapshots intentionally include incomplete hub fixtures. Preserve
  // their old read-only placeholder paths, never infer a formal Pudong mapping.
  if(!s.pudongTopology){
    const legacy=school=>({id:`sorting:${s.cycle}:${school.district}`,district:school.district,hostSchool:s.hubs[school.district]});
    const from=legacy(a),to=legacy(b);
    // The old schema represented one role per physical host, even in malformed
    // fixtures. Alias that legacy role before identity-based adjacent folding.
    if(from.hostSchool===to.hostSchool)to.id=from.id;
    return [from,to].filter((n,i,all)=>i===0||n.id!==all[i-1].id);
  }
  const nodes=sortingNodes(s),special=s.pudongTopology;
  const assigned=school=>{
    const id=special&&school.district==='浦东新区'?special.assignment[school.id]:`sorting:${s.cycle}:${school.district}`;
    const node=nodes.find(n=>n.id===id&&n.district===school.district);
    if(!node)throw Error('学校分拣归属未配置');return node;
  };
  const from=assigned(a),to=assigned(b);let path=[from,to];
  if(special&&a.district!=='浦东新区'&&b.district==='浦东新区'){
    const ingress=nodes.find(n=>n.id===special.ingress[a.district]&&n.district==='浦东新区');
    if(!ingress)throw Error('浦东入口未配置');path=[from,ingress,to];
  }
  return path.filter((n,i)=>i===0||n.id!==path[i-1].id);
}

export const schoolSortingNode=(s,id)=>resolveRoutePath(s,{from:id,to:id})[0];
export function sortingEdgeAllowed(s,from,to){
  if(from.id===to.id)return false;
  const path=resolveRoutePath(s,{from:from.hostSchool,to:to.hostSchool});
  return path.some((n,i)=>n.id===from.id&&path[i+1]?.id===to.id);
}

// Explicit non-sensitive DTO; no events, credentials or arbitrary state fields.
export function topologyDTO(s){
  const t=s.pudongTopology;if(!t)return {};
  return {pudongTopology:{cycle:t.cycle,nodes:t.nodes.map(({id,district,hostSchool})=>({id,district,hostSchool})),assignment:{...t.assignment},ingress:{...t.ingress}}};
}
