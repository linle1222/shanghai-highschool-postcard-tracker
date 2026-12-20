// Read-only presentation. No Fact/Projection or persistence mutations.
import {activeFacts,steps} from '../engine.mjs';

const page=(params)=>{const offset=Number(params.get('offset')||0),limit=Number(params.get('limit')||50);if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('分页参数无效');return {offset,limit};};
const schoolName=(s,id)=>s.schools.find(x=>x.id===id)?.name||id;
function summary(s,event,effective,routeMap){
 const objects=new Set();
 for(const id of event.members){const route=routeMap.get(id),index=event.indices?.[id];if(!route||!Number.isInteger(index))continue;const path=steps(s,route),other=path[event.kind==='send'?index+1:index-1];if(other)objects.add(schoolName(s,other.school));}
 return {id:event.id,cycle:event.cycle,actor:event.actor,actorName:schoolName(s,event.actor),kind:event.kind,action:event.kind==='send'?'发出明信片':'收到明信片',counterparty:objects.size===1?[...objects][0]:objects.size?`涉及 ${objects.size} 所学校或分拣节点`:'具体交接对象见详情',counterparties:[...objects],occurred_at:event.occurred_at,recorded_at:event.recorded_at,batch:event.batch,effective:effective.has(event.id),memberCount:event.members.length,excludedCount:event.excluded?.length||0};
}
export function handoffRecords(s,params){
 const {offset,limit}=page(params),effective=new Set(activeFacts(s).map(e=>e.id)),routes=new Map(s.routes.map(r=>[r.id,r]));
 const rows=s.events.filter(e=>e.type==='fact'&&e.cycle===(params.get('cycle')||s.cycle)&&(!params.get('school')||e.actor===params.get('school'))&&(!params.get('batch')||e.batch===params.get('batch'))).slice().reverse();
 return {items:rows.slice(offset,offset+limit).map(e=>summary(s,e,effective,routes)),total:rows.length,offset,limit};
}
export function handoffRecordDetail(s,id,params){
 const e=s.events.find(e=>e.id===id&&e.type==='fact');if(!e)return null;
 const {offset,limit}=page(params),effective=new Set(activeFacts(s).map(e=>e.id)),routes=new Map(s.routes.map(r=>[r.id,r])),query=(params.get('q')||'').trim();
 const members=e.members.map(id=>{const r=routes.get(id);return {id,from:r?.from??null,to:r?.to??null,fromName:r?schoolName(s,r.from):'历史学校未知',toName:r?schoolName(s,r.to):'历史学校未知',code:r?.code??null};}).filter(r=>!query||`${r.fromName} ${r.toName} ${r.id} ${r.code||''}`.includes(query));
 return {...summary(s,e,effective,routes),note:e.note,actor_account:e.actor_account||null,memberPage:{items:members.slice(offset,offset+limit),total:members.length,offset,limit},excluded:e.excluded||[],corrections:s.events.filter(x=>x.target===id||x.supersedes===id).map(x=>({id:x.id,type:x.type,recorded_at:x.recorded_at,note:x.note})),technical:{scope:e.scope,indices:e.indices,supersedes:e.supersedes||null}};
}
