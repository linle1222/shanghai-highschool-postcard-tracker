const own=label=>label==='本校发出'||label==='本校接收'||label.startsWith('本校自身邮件');
export const actionNames={ownSend:'本校寄出明信片',ownReceive:'本校收到明信片',schoolReceive:'收取其他学校交来的明信片',schoolSend:'向其他学校派发明信片',nodeSend:'向其他分拣节点发出明信片',nodeReceive:'接收其他分拣节点交来的明信片'};
export function handoffChoices(catalog){
 return catalog.operations.map((op,index)=>{
  const receive=op.label.includes('接收'),self=own(op.label);
  const action=self?(receive?'ownReceive':'ownSend'):op.fromNode.startsWith('school:')?'schoolReceive':op.toNode.startsWith('school:')?'schoolSend':receive?'nodeReceive':'nodeSend';
  return {...op,key:String(index),action,object:receive?op.fromName:op.toName,objectId:receive?op.fromNode:op.toNode};
 });
}
export function scopeForHandoff(op,actor,mode,value){
 if(mode==='all')return op.scope;
 if(!value)return null;
 if(op.action==='ownSend')return {type:'pair',from:actor,to:value};
 if(op.action==='ownReceive')return {type:'pair',from:value,to:actor};
 if(op.action==='schoolReceive')return {type:'pair',from:op.fromNode.split(':').at(-1),to:value};
 if(op.action==='schoolSend')return {type:'pair',from:value,to:op.toNode.split(':').at(-1)};
 return {type:mode==='origin'?'origin':'destination',school:value};
}
export function handoffSummary(op,school,date){return `${school}已于${date}${({ownSend:'寄出',ownReceive:'收到',schoolReceive:'收到',schoolSend:'派发',nodeSend:'发出',nodeReceive:'收到'})[op.action]}${op.object}相关的明信片。`;}
