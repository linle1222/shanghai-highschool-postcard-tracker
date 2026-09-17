// Nodes represent roles, not just the physical school hosting a role.
export function transferContext(s){
  return JSON.stringify([s.cycle,s.schools.map(x=>[x.id,x.district]),s.hubs,s.routes.map(r=>[r.id,r.from,r.to,r.cycle,r.active])]);
}

export function logisticsNodes(s) {
  const schools=s.schools.map(x=>({id:`school:${s.cycle}:${x.id}`,type:'school',cycle:s.cycle,schoolId:x.id,hostSchool:x.id,district:x.district,name:x.name}));
  const sorting=Object.entries(s.hubs).flatMap(([district,hostSchool])=>{
    const host=s.schools.find(x=>x.id===hostSchool&&x.district===district);
    if(!host)return [];
    const name=s.districts?.find(x=>x.id===district)?.name||district;
    return [{id:`sorting:${s.cycle}:${district}`,type:'sorting',cycle:s.cycle,district,hostSchool,name:`${name}分拣节点（${host.name}）`}];
  });
  return [...schools,...sorting];
}

export function identifyTransfer(s,c,actor) {
  if(c.cycle!==s.cycle)throw Error('活动届次不匹配，请刷新后重试');
  if(!s.schools.some(x=>x.id===actor))throw Error('请选择当前活动的学校身份');
  const nodes=logisticsNodes(s),from=nodes.find(x=>x.id===c.fromNode),to=nodes.find(x=>x.id===c.toNode);
  if(!from||!to)throw Error('请选择本届有效的信件来源和发送至节点');
  if(from.hostSchool===to.hostSchool)throw Error('同校相邻角色自动折叠，无需确认自己交给自己');
  let result;
  if(from.type==='school'&&to.type==='sorting'&&from.district===to.district){
    if(actor===from.schoolId)result={scope:'origin',related:from.schoolId,kind:'send',description:'本校发出'};
    else if(actor===to.hostSchool)result={scope:'origin',related:from.schoolId,kind:'receive',description:'分拣校接收'};
  }else if(from.type==='sorting'&&to.type==='school'&&from.district===to.district){
    if(actor===from.hostSchool)result={scope:'destination',related:to.schoolId,kind:'send',description:'分拣校下发'};
    else if(actor===to.schoolId)result={scope:'destination',related:to.schoolId,kind:'receive',description:'本校接收'};
  }else if(from.type==='sorting'&&to.type==='sorting'&&from.district!==to.district){
    const common={scope:'district',fromDistrict:from.district,toDistrict:to.district};
    if(actor===from.hostSchool)result={...common,kind:'send',description:'跨区交接 · 发出'};
    else if(actor===to.hostSchool)result={...common,kind:'receive',description:'跨区交接 · 接收'};
  }
  if(!result)throw Error('此交接组合不符合本校权限或物流关系');
  return {...result,fromNode:from,toNode:to};
}

export function transferChoices(s,actor) {
  const nodes=logisticsNodes(s),pairs=[];
  for(const from of nodes)for(const to of nodes){
    try{const action=identifyTransfer(s,{cycle:s.cycle,fromNode:from.id,toNode:to.id},actor);pairs.push({from,to,description:action.description});}catch{}
  }
  return pairs;
}

// Preserve node indices and legacy events. Only the projection folds these roles.
export function foldedIndices(s,r) {
  const a=s.schools.find(x=>x.id===r.from),b=s.schools.find(x=>x.id===r.to);
  const h=s.hubs[a.district],j=s.hubs[b.district],length=h===j?4:6;
  return [...(r.from===h?[0,1]:[]),...(r.to===j?[length-2,length-1]:[])];
}
