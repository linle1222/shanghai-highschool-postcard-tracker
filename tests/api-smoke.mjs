// Read-only smoke checks against the running local Demo. No facts are submitted.
import assert from 'node:assert/strict';
const base='http://127.0.0.1:5173';
const before=await (await fetch(`${base}/api/state`)).json();
const cycle=before.cycle,school=id=>`school:${cycle}:${id}`,hub=id=>`sorting:${cycle}:${id}`;
async function preview(actor,command){const r=await fetch(`${base}/api/preview`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({actor,command:{action:'fact',cycle,batch:'首批',...command}})});return {status:r.status,body:await r.json()};}
for(const [actor,fromNode,toNode,index] of [
  ['yg',school('yg'),hub('杨浦'),0],['kj',school('yg'),hub('杨浦'),1],
  ['kj',hub('杨浦'),hub('徐汇'),2],['zg',hub('杨浦'),hub('徐汇'),3],
  ['zg',hub('徐汇'),school('wy'),4],['wy',hub('徐汇'),school('wy'),5]
]){const r=await preview(actor,{fromNode,toNode});assert.equal(r.status,200);assert.equal(r.body.find(x=>x.route==='R1').index,index);}
for(const [actor,command] of [
  ['yg',{fromNode:hub('杨浦'),toNode:hub('徐汇')}],
  ['yg',{fromNode:school('yg'),toNode:hub('徐汇')}],
  ['kj',{fromNode:school('kj'),toNode:hub('杨浦')}],
  ['kj',{fromNode:hub('杨浦'),toNode:school('kj')}],
  ['yg',{cycle:'1900',fromNode:school('yg'),toNode:hub('杨浦')}],
  ['public',{fromNode:school('yg'),toNode:hub('杨浦')}],
  ['yg',{scope:'origin',related:'yg',kind:'send'}],
  ['yg',{scope:'route',route:'R1',index:5,kind:'receive'}]
]){const r=await preview(actor,command);assert.ok(r.status===400||(r.status===200&&r.body.length===0));}
const forged=await preview('yg',{fromNode:school('yg'),toNode:hub('杨浦'),scope:'district',kind:'receive'});
assert.equal(forged.body.find(x=>x.route==='R1').index,0);
const after=await (await fetch(`${base}/api/state`)).json();
assert.deepEqual(after.events,before.events);assert.deepEqual(after.routes,before.routes);
console.log('API smoke: 6 legal handoffs, 8 rejected/unauthorized requests, forged scope ignored; existing facts unchanged.');
