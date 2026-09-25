// Registration metadata only. Never invokes tracking actions or computes projections.
export function maintainSchoolRoute(state, command, actor, allocation) {
  if(!state.schools.some(s=>s.id===actor))throw Error('请选择学校身份；只能维护本校寄出的邮路');
  if(!command||command.cycle!==state.cycle)throw Error('活动届次不匹配，请刷新后重试');
  if(command.from!==undefined&&command.from!==actor)throw Error('不能替其他学校登记邮路');
  const next=structuredClone(state);
  const count=value=>{
    if(!Number.isSafeInteger(value)||value<0)throw Error('申报张数须为非负整数');
    return value;
  };
  if(command.action==='create'){
    if(!state.schools.some(s=>s.id===command.to)||command.to===actor)throw Error('请选择名单中另一所目标学校');
    if(state.routes.some(r=>r.cycle===state.cycle&&r.from===actor&&r.to===command.to))throw Error('本届该邮路已登记（含已停用登记），请勿重复添加');
    const declaredCount=count(command.declaredCount);
    const number=state.routes.length+1,id=allocation?.id??`R${number}`,code=allocation?.code??`SH${String(state.cycle).slice(-2)}-${String(number).padStart(3,'0')}`;
    if(allocation&&(!/^R[1-9][0-9]{0,8}$/.test(id)||code!==`SH${String(state.cycle).slice(-2)}-${id.slice(1).padStart(3,'0')}`))throw Error('无效的服务器预留编号');
    if(state.routes.some(r=>r.id===id||r.code===code))throw Error('现有编号冲突，请主办方核查；未创建登记');
    const route={id,code,from:actor,to:command.to,cycle:state.cycle,active:true,declaredCount};
    next.routes.push(route);
    return {state:next,result:{message:'邮路已登记，未生成物流事实',route}};
  }
  const route=next.routes.find(r=>r.id===command.route&&r.cycle===state.cycle&&r.from===actor);
  if(!route)throw Error('只能维护本校作为寄件学校的本届邮路');
  if(command.expectedRecord!==undefined){
    const expected=command.expectedRecord;
    if(expected.active!==route.active||(expected.declaredCount??null)!==(route.declaredCount??null))throw Error('登记资料已变化，请刷新后重新核对');
  }
  if(command.action==='updateCount'){
    route.declaredCount=count(command.declaredCount);
    return {state:next,result:{message:'申报张数已保存，物流记录未改变',route}};
  }
  if(command.action==='deactivate'){
    if(command.confirmed!==true)throw Error('请确认停用该登记；历史物流记录会保留');
    route.active=false;
    return {state:next,result:{message:'登记已停用，历史物流事实与记录保留',route}};
  }
  throw Error('不支持的邮路维护操作；不提供物理删除');
}
