import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Coordinator} from '../lib/operations/coordinator.mjs';
import {fixture,plan} from './helpers/c1-fixture.mjs';
test('C1 request retry after process replacement reuses durable allocation; changed plan forbidden',async t=>{
 let now=Date.now();const f=fixture(t,{now:()=>now}),p=plan({action:'create',to:'jp',declaredCount:1}),id=randomUUID(),first=f.c.preview(p,f.account,'session',{requestId:id});await f.c.close();now+=590000;
 const c=new Coordinator({...f,concurrency:'full',now:()=>now});const retry=c.preview(p,f.account,'session',{requestId:id});assert.equal(retry.items[0].route.id,first.items[0].route.id);assert.equal(retry.expiresAt,first.expiresAt);
 const changed=plan({action:'create',to:'jp',declaredCount:2});assert.throws(()=>c.preview(changed,f.account,'session',{requestId:id}));await c.close();
});
test('C1 20 allocation plans/minute limit does not charge identical request retries',t=>{
 const f=fixture(t),p=plan({action:'create',to:'jp',declaredCount:1}),id=randomUUID();for(let i=0;i<25;i++)f.c.preview(p,f.account,'session',{requestId:id});
 for(let i=0;i<19;i++)f.c.preview(p,f.account,'session',{requestId:randomUUID()});assert.throws(()=>f.c.preview(p,f.account,'session',{requestId:randomUUID()}),e=>e.code==='RESERVATION_LIMIT');assert.equal(f.c.health().sequence,0);
});
test('C1 outstanding reservation count capped at 200, including multi-item plans',t=>{
 const f=fixture(t,{prepare:s=>{for(let i=0;i<100;i++)s.schools.push({id:`T${i}`,name:`Synthetic ${i}`,district:'徐汇'});}}),p={reason:'Synthetic',items:Array.from({length:100},(_,i)=>plan({action:'create',to:`T${i}`,declaredCount:1}).items[0])};
 f.c.preview(p,f.account,'session');f.c.preview(p,f.account,'session');assert.throws(()=>f.c.preview(plan({action:'create',to:'jp',declaredCount:1}),f.account,'session'),e=>e.code==='RESERVATION_LIMIT');
});
test('C1 maximum number boundary reports exhaustion instead of wrapping',t=>{
 const f=fixture(t,{prepare:s=>s.routes.push({id:'R999999999',code:'SH26-999999999',from:'yg',to:'zg',cycle:'2026',active:true})});
 assert.throws(()=>f.c.preview(plan({action:'create',to:'jp',declaredCount:1}),f.account,'session'),e=>e.code==='NUMBER_EXHAUSTED');
});
test('C1 switching back to strict keeps schema and reservations without number reuse',async t=>{
 const f=fixture(t),p=plan({action:'create',to:'jp',declaredCount:1});f.c.preview(p,f.account,'session');await f.c.close();
 const strict=new Coordinator({...f,concurrency:'strict'}),proof=strict.preview(p,f.account,'session');assert.equal(proof.items[0].route.id,'R8');await strict.close();
});
