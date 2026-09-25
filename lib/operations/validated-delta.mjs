import {hash} from './plan.mjs';
const equal=(a,b)=>hash({value:a})===hash({value:b});
const reject=()=>{throw Error('Unrecognized or conflicting engine delta; re-preview required');};
const eventKeys={fact:['id','type','cycle','scope','kind','actor','actor_account','batch','related','fromDistrict','toDistrict','members','indices','excluded','occurred_at','recorded_at','source','note','transfer','inclusion','supersedes','corrected_by'],retraction:['id','type','target','actor','recorded_at','note']};

// No generic merge: only append-only engine records, named route fields and
// reservation-backed registrations. Unknown differences fail closed.
export function mergeValidatedDelta(base,evaluated,current,plan,allocations={}){
  const after=evaluated.state,next=structuredClone(current);
  for(const key of new Set([...Object.keys(base),...Object.keys(after)]))if(!['routes','events','attempts'].includes(key)&&!equal(base[key],after[key]))reject();
  for(const key of ['events','attempts']){
    if(after[key].length<base[key].length||!equal(after[key].slice(0,base[key].length),base[key]))reject();
    const added=after[key].slice(base[key].length);
    if(added.length&&!plan.items.some(i=>key==='events'?['fact','retract','exclude'].includes(i.type):i.type==='fact'))reject();
    for(const record of added){
      const allowed=key==='events'?eventKeys[record.type]:['actor','requestId','recorded_at','duplicate'];
      if(!allowed||Object.keys(record).some(k=>!allowed.includes(k)))reject();
      if(key==='events'&&next.events.some(e=>e.id===record.id))reject();
      if(key==='events'&&record.type==='retraction'&&!next.events.some(e=>e.id===record.target&&e.type==='fact'))reject();
      if(key==='attempts'&&next.attempts.some(a=>a.actor===record.actor&&a.requestId===record.requestId))reject();
      next[key].push(structuredClone(record));
    }
  }
  if(after.routes.length<base.routes.length||!equal(after.routes.slice(0,base.routes.length).map(r=>r.id),base.routes.map(r=>r.id)))reject();
  for(const old of base.routes){
    const value=after.routes.find(r=>r.id===old.id),live=next.routes.find(r=>r.id===old.id);if(!value||!live)reject();
    const fields=new Set(plan.items.filter(i=>i.type==='route'&&i.command.route===old.id).map(i=>i.command.action==='updateCount'?'declaredCount':['deactivate','reactivate'].includes(i.command.action)?'active':'invalid'));
    for(const key of new Set([...Object.keys(old),...Object.keys(value)]))if(!equal(old[key],value[key])){
      if(!fields.has(key)||!equal(old[key],live[key]))reject();
      live[key]=structuredClone(value[key]);
    }
  }
  for(const route of after.routes.slice(base.routes.length)){
    if(Object.keys(route).some(k=>!['id','code','from','to','cycle','active','declaredCount'].includes(k)))reject();
    const i=plan.items.findIndex((item,index)=>item.type==='route'&&item.command.action==='create'&&allocations[index]?.id===route.id&&allocations[index]?.code===route.code);
    if(i<0||next.routes.some(r=>r.id===route.id||r.code===route.code||r.cycle===route.cycle&&r.from===route.from&&r.to===route.to))reject();
    next.routes.push(structuredClone(route));
  }
  return {...evaluated,state:next,changed:!equal(current,next)};
}
