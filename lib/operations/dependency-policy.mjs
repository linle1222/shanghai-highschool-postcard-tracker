import {activeFacts,candidates} from '../engine.mjs';
import {hash} from './plan.mjs';

export const POLICY_VERSION='c1-dependencies-1';
export const RULE_VERSION='c1-logistics-1';
export const MODES=['strict','shadow','counts','metadata','logistics','registration','full'];
const same=(a,b)=>hash(a)===hash(b);
const topology=s=>Object.fromEntries(Object.entries(s).filter(([key])=>!['routes','events','attempts'].includes(key)));
const withoutCount=r=>{const {declaredCount,...rest}=r;return rest;};

// Explicit read domains, including the full candidate predicate (not just members).
// Re-evaluate on EVERY committed intermediate snapshot to reject ABA.
export function dependencies(state,plan,account){
  const reads=[];
  for(const item of plan.items){
    const c=item.command,actor=account.role==='school'?account.school_id:item.businessSchool;
    if(item.type==='route'){
      if(c.action==='create')reads.push({type:'create',cycle:c.cycle,from:actor,to:c.to,matches:state.routes.filter(r=>r.cycle===c.cycle&&r.from===actor&&r.to===c.to)});
      else if(['updateCount','deactivate','reactivate'].includes(c.action))reads.push({type:c.action,route:state.routes.find(r=>r.id===c.route)||null});
      else throw Error('Unsupported route dependency');
    }else if(item.type==='fact'){
      const rows=candidates(state,c,actor),ids=new Set(rows.map(r=>r.route)),batch=c.batch?.trim()||'首批';
      reads.push({type:'fact',rows,routes:state.routes.filter(r=>ids.has(r.id)).map(withoutCount),facts:activeFacts(state).filter(e=>e.batch===batch&&(e.members.some(id=>ids.has(id))||e.excluded?.some(id=>ids.has(id))))});
    }else if(['retract','exclude'].includes(item.type)){
      const target=activeFacts(state).find(e=>e.id===c.target),ids=new Set(target?.members||[]);
      reads.push({type:item.type,target:target||null,routes:state.routes.filter(r=>ids.has(r.id)).map(withoutCount),facts:activeFacts(state).filter(e=>e.batch===target?.batch&&(e.members.some(id=>ids.has(id))||e.excluded?.some(id=>ids.has(id))))});
    }else throw Error('Unsupported dependency category');
  }
  return {policyVersion:POLICY_VERSION,ruleVersion:RULE_VERSION,topology:topology(state),reads};
}

export function covered(plan,mode){
  if(!MODES.includes(mode)||mode==='strict')return false;
  if(mode==='shadow'||mode==='full')return plan.items.every(i=>['fact','retract','exclude'].includes(i.type)||i.type==='route'&&['create','updateCount','deactivate','reactivate'].includes(i.command.action));
  if(plan.items.length!==1)return false;
  const i=plan.items[0];
  if(mode==='counts')return i.type==='route'&&i.command.action==='updateCount';
  if(mode==='metadata')return i.type==='fact'||i.type==='route'&&i.command.action==='updateCount';
  return ['fact','retract','exclude'].includes(i.type)||i.type==='route'&&(i.command.action!=='create'||mode==='registration');
}

export function proveDependencies(base,current,plan,account,chain,{mode,policyVersion,ruleVersion}){
  if(policyVersion!==POLICY_VERSION||ruleVersion!==RULE_VERSION||!covered(plan,mode))return {accepted:false,reason:'unsupported-policy'};
  try{
    const expected=dependencies(base,plan,account);
    for(const state of [...chain,current]){
      if(!same(expected,dependencies(state,plan,account)))return {accepted:false,reason:'related-change'};
      if(mode==='metadata'){
        const strip=s=>({...s,routes:s.routes.map(withoutCount)});
        if(!same(strip(base),strip(state)))return {accepted:false,reason:'category-not-open'};
      }
    }
    return {accepted:true,reason:'independent-changes',fingerprint:hash(expected)};
  }catch{return {accepted:false,reason:'unprovable'};}
}

// Only nondeterministic output identifiers/timestamps are abstracted; business
// dates, scope, indices, candidates and manual prerequisite snapshots remain.
export function impactContract(result){
  return result.results.map(r=>({type:r.type,command:r.command,businessSchool:r.businessSchool,rows:r.rows,
    beforeRoute:r.type==='route'?r.beforeRoute:null,route:r.route,members:r.members.map(m=>({...m,inclusion:m.inclusion?{...m.inclusion,manual:m.inclusion.manual.map(({recorded_at,...x})=>x)}:m.inclusion}))}));
}
