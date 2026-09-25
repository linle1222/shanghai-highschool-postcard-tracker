import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {fixture,plan,commit} from './helpers/c1-fixture.mjs';
for(const size of [10,50])test(`C1 ${size} independent schools keep one preview each`,async t=>{
 const f=fixture(t,{prepare:s=>{for(let i=0;i<size;i++){s.schools.push({id:`S${i}`,name:`Synthetic ${i}`,district:'杨浦'});s.routes.push({id:`R${100+i}`,code:`SH26-${100+i}`,cycle:'2026',active:true,from:`S${i}`,to:'wy'});}}}),auth=new AuthStorage(f.database),work=[];
 for(let i=0;i<size;i++){const a={id:randomUUID(),role:'school',school_id:`S${i}`};auth.createAccount({...a,username:a.id,password_hash:'synthetic',created_at:0});const p=plan({action:'updateCount',route:`R${100+i}`,declaredCount:i});work.push({a,p,proof:f.c.preview(p,a,'session')});}auth.close();
 const start=Date.now(),times=[];await Promise.all(work.map(async x=>{const began=Date.now();await f.c.commit({...x.proof,plan:x.p,confirmed:true},()=>x.a,'session');times.push(Date.now()-began);}));times.sort((a,b)=>a-b);
 assert.equal(f.c.health().sequence,size);console.log('C1_LOAD '+JSON.stringify({schools:size,previews:size,success:size,stale:0,elapsedMs:Date.now()-start,p50:times[Math.floor(size*.5)],p95:times[Math.min(size-1,Math.floor(size*.95))],maximum:times.at(-1)}));
});
for(const seconds of [3,30,120])test(`C1 actual ${seconds}s wait does not stale an independent preview`,{concurrency:true},async t=>{
 const f=fixture(t),p=plan({action:'updateCount',route:'R1',declaredCount:20}),proof=f.c.preview(p,f.account,'session'),start=Date.now();
 await commit(f,plan({action:'updateCount',route:'R5',declaredCount:10}),f.admin);
 await new Promise(resolve=>setTimeout(resolve,seconds*1000));await f.c.commit({...proof,plan:p,confirmed:true},()=>f.account,'session');
 assert.equal(f.c.health().sequence,2);console.log('C1_WAIT '+JSON.stringify({seconds,previews:2,success:2,stale:0,elapsedMs:Date.now()-start}));
});
