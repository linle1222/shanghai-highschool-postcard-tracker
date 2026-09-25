import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../lib/engine.mjs';
import {evaluatePlan,hash} from '../lib/operations/plan.mjs';
import {dependencies,proveDependencies,impactContract,covered,POLICY_VERSION,RULE_VERSION} from '../lib/operations/dependency-policy.mjs';
import {mergeValidatedDelta} from '../lib/operations/validated-delta.mjs';
const admin={id:'synthetic',role:'organizer_admin'};
const plan=(type,command,school='yg')=>({reason:'Synthetic review',evidence:'Synthetic manifest',items:[{type,businessSchool:school,command:{cycle:'2026',...command}}]});
const count=(route,n)=>plan('route',{action:'updateCount',route,declaredCount:n});
const fact=plan('fact',{action:'fact',scope:'route',route:'R1',index:0,kind:'send',batch:'首批',occurred_at:'2026-09-24'});
const options={mode:'shadow',policyVersion:POLICY_VERSION,ruleVersion:RULE_VERSION};
test('C1 shadow proves independent counts; original engine delta merges only declared field',()=>{
 const base=seed(),p=count('R1',10),current=evaluatePlan(base,count('R5',20),admin).state,result=evaluatePlan(base,p,admin);
 assert.equal(proveDependencies(base,current,p,admin,[current],options).accepted,true);
 for(const mode of ['counts','metadata','logistics','registration','full'])assert.equal(proveDependencies(base,current,p,admin,[current],{...options,mode}).accepted,true);
 assert.equal(covered(fact,'counts'),false);assert.equal(covered(fact,'metadata'),true);
 const creation=plan('route',{action:'create',to:'jp',declaredCount:1});assert.equal(covered(creation,'logistics'),false);assert.equal(covered(creation,'registration'),true);
 const multi={...p,items:[...p.items,...count('R5',2).items]};assert.equal(covered(multi,'registration'),false);assert.equal(covered(multi,'full'),true);
 const merged=mergeValidatedDelta(base,result,current,p);assert.equal(merged.state.routes.find(r=>r.id==='R5').declaredCount,20);assert.equal(merged.state.routes[0].declaredCount,10);
 assert.deepEqual(merged.state.events,base.events);assert.deepEqual(impactContract(merged),impactContract(evaluatePlan(current,p,admin)));
});
test('C1 Fact ignores unrelated declared counts but keeps candidate/evidence contract',()=>{
 const base=seed(),current=evaluatePlan(base,count('R5',20),admin).state;
 assert.deepEqual(dependencies(base,fact,admin),dependencies(current,fact,admin));
 const merged=mergeValidatedDelta(base,evaluatePlan(base,fact,admin),current,fact);
 assert.deepEqual(impactContract(merged),impactContract(evaluatePlan(current,fact,admin)));assert.equal(merged.state.routes.find(r=>r.id==='R5').declaredCount,20);
});
test('C1 ABA and real Route/Fact changes reject even with restored final values',()=>{
 const base=evaluatePlan(seed(),count('R1',0),admin).state,p=count('R1',10),changed=evaluatePlan(base,count('R1',1),admin).state,restored=evaluatePlan(changed,count('R1',0),admin).state;
 assert.equal(proveDependencies(base,restored,p,admin,[changed,restored],options).accepted,false);
 const progress=evaluatePlan(base,fact,admin).state;assert.equal(proveDependencies(base,progress,fact,admin,[progress],options).accepted,false);
});
test('C1 unknown policy, unknown operation and hidden delta refuse instead of generic merge',()=>{
 const base=seed(),result=evaluatePlan(base,count('R1',3),admin);
 assert.equal(proveDependencies(base,base,count('R1',3),admin,[],{...options,ruleVersion:'future'}).accepted,false);
 result.state.routes[0].to='jp';assert.throws(()=>mergeValidatedDelta(base,result,base,count('R1',3)),/Unrecognized/);
 result.state.routes[0].to='wy';result.state.extra='unknown';assert.throws(()=>mergeValidatedDelta(base,result,base,count('R1',3)),/Unrecognized/);
});
test('C1 last item of a 100 item plan participates in joint dependencies',()=>{
 const base=seed(),p={reason:'Synthetic',items:Array.from({length:100},(_,i)=>count(i===99?'R5':'R1',i).items[0])},current=evaluatePlan(base,count('R5',2),admin).state;
 assert.equal(proveDependencies(base,current,p,admin,[current],options).accepted,false);
});
