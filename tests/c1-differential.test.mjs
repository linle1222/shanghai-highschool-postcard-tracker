import test from 'node:test';
import assert from 'node:assert/strict';
import {seed,publicState} from '../lib/engine.mjs';
import {evaluatePlan,hash} from '../lib/operations/plan.mjs';
import {proveDependencies,POLICY_VERSION,RULE_VERSION,impactContract} from '../lib/operations/dependency-policy.mjs';
import {mergeValidatedDelta} from '../lib/operations/validated-delta.mjs';
const account={id:'synthetic',role:'organizer_admin'},options={mode:'shadow',policyVersion:POLICY_VERSION,ruleVersion:RULE_VERSION};
const count=(route,n)=>({reason:'Synthetic',items:[{type:'route',command:{cycle:'2026',action:'updateCount',route,declaredCount:n}}]});
const fact=(route,school)=>({reason:'Synthetic',evidence:'Synthetic',items:[{type:'fact',businessSchool:school,command:{cycle:'2026',action:'fact',scope:'route',route,index:0,kind:'send',batch:'首批',occurred_at:'2026-09-24'}}]});
function normalized(state){const ids=new Map(state.events.map((e,i)=>[e.id,`event-${i}`]));return JSON.parse(JSON.stringify(state,(key,value)=>key==='recorded_at'?undefined:typeof value==='string'&&ids.has(value)?ids.get(value):value));}
test('C1 seeded randomized differential: independent delta equals original engine serial result',()=>{
 let value=71431,accepted=0;const random=()=>{value=(Math.imul(value,1664525)+1013904223)>>>0;return value;};
 for(let i=0;i<150;i++){
  const base=seed(),p=random()%2?count('R1',random()%100):fact('R1','yg'),other=random()%2?count('R5',random()%100):fact('R5','wy');
  const current=evaluatePlan(base,other,account,{requestId:'other'}).state;
  const proof=proveDependencies(base,current,p,account,[current],options);assert.equal(proof.accepted,true);
  const old=evaluatePlan(base,p,account,{requestId:'same'}),merged=mergeValidatedDelta(base,old,current,p),serial=evaluatePlan(current,p,account,{requestId:'same'});
  assert.deepEqual(impactContract(merged),impactContract(serial));assert.deepEqual(normalized(publicState(merged.state)),normalized(publicState(serial.state)));accepted++;
 }
 console.log('C1_DIFFERENTIAL '+JSON.stringify({cases:150,accepted,unsafeAccept:0}));
});
