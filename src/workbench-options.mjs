import {logisticsNodes,transferChoices} from '../lib/logistics.mjs';

// Presentation adapter only: existing node topology remains authoritative.
export function workbenchOptions(s,actor,operation='',direction='send',object=''){
  const isHub=logisticsNodes(s).some(n=>n.type==='sorting'&&n.hostSchool===actor);
  const isSchool=s.schools.some(x=>x.id===actor);
  const operations=[...(isSchool?(isHub?[
    {id:'sorting_receive',name:'分拣校接收（本区其他学校→本区分拣校）'},
    {id:'district',name:'跨区交接（本区分拣校↔其他区分拣校）'},
    {id:'sorting_send',name:'分拣校下发（本区分拣校→本区其他学校）'}
  ]:[{id:'own_send',name:'本校发出（本校→本区分拣校）'},{id:'own_receive',name:'本校接收（本区分拣校→本校）'}]):[]),
    ...(isSchool||actor==='admin'?[{id:'route',name:'单邮路 / QR 异常处理'}]:[])];
  const descriptions={own_send:'本校发出',own_receive:'本校接收',sorting_receive:'分拣校接收',sorting_send:'分拣校下发',district:direction==='send'?'跨区交接 · 发出':'跨区交接 · 接收'};
  const pairs=operations.some(x=>x.id===operation)&&(operation!=='district'||['send','receive'].includes(direction))?transferChoices(s,actor).filter(p=>p.description===descriptions[operation]):[];
  const needsObject=['sorting_receive','sorting_send','district'].includes(operation);
  const counterpart=p=>operation==='sorting_receive'||(operation==='district'&&direction==='receive')?p.from:p.to;
  const objects=pairs.map(p=>{const n=counterpart(p);return {id:n.id,name:operation==='district'&&!s.pudongTopology?(s.districts?.find(d=>d.id===n.district)?.name||n.district):n.name};});
  const pair=needsObject?pairs.find(p=>counterpart(p).id===object):pairs[0];
  const objectLabel=operation==='sorting_receive'?'来自哪所学校':operation==='sorting_send'?'下发至哪所学校':direction==='send'?'发往哪个区':'来自哪个区';
  return {isHub,operations,objects,objectLabel,needsObject,from:pair?.from.id||'',to:pair?.to.id||''};
}
