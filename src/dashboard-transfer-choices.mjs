// Presentation-only candidate narrowing. identifyTransfer remains the authority.
import {logisticsNodes,identifyTransfer,transferChoices} from '../lib/logistics.mjs';

export function dashboardTransferChoices(state,actor){
  const nodes=logisticsNodes(state);
  // Ambiguous IDs use the legacy enumeration, including its first-ID resolution.
  if(new Set(nodes.map(n=>n.id)).size!==nodes.length)return transferChoices(state,actor);
  const schools=[],sorting=[];
  nodes.forEach((node,index)=>(node.type==='school'?schools:sorting).push({node,index}));
  const proposed=[];
  const both=(a,b)=>{proposed.push([a,b],[b,a]);};
  for(const hub of sorting){
    for(const school of schools){
      if(school.node.district===hub.node.district&&(school.node.schoolId===actor||hub.node.hostSchool===actor))both(school,hub);
    }
  }
  for(let i=0;i<sorting.length;i++)for(let j=i+1;j<sorting.length;j++){
    const a=sorting[i],b=sorting[j];
    if(a.node.id!==b.node.id&&(a.node.hostSchool===actor||b.node.hostSchool===actor))both(a,b);
  }
  // Preserve the old outer-from / inner-to order, not merely set equality.
  proposed.sort((a,b)=>a[0].index-b[0].index||a[1].index-b[1].index);
  const pairs=[];
  for(const [a,b] of proposed){
    const from=a.node,to=b.node;
    try{const action=identifyTransfer(state,{cycle:state.cycle,fromNode:from.id,toNode:to.id},actor);pairs.push({from,to,description:action.description});}catch{}
  }
  return pairs;
}
