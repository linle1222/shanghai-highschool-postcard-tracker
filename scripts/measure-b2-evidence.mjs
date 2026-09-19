// Memory-only synthetic evidence sizing. Never reads production/logistics files.
import {gzipSync} from 'node:zlib';
import {seed,apply} from '../lib/engine.mjs';
const state=seed();state.schools.forEach((s,i)=>s.name=`Synthetic school ${i}`);
for(let i=0;i<1000;i++)apply(state,{action:'fact',cycle:state.cycle,scope:'route',route:'R1',index:0,kind:'send',batch:`Synthetic batch ${i}`,occurred_at:'2026-09-18',requestId:`synthetic-${i}`,note:'Synthetic evidence sizing only'},'yg');
const raw=Buffer.from(JSON.stringify(state,null,2)),gzip=gzipSync(raw);
console.log(JSON.stringify({syntheticFacts:1000,rawBytes:raw.length,gzipBytes:gzip.length,ratio:gzip.length/raw.length,at1000CommitsPerDay:{independentRawBeforeAfterBytes:2*raw.length*1000,deduplicatedGzipApproxBytes:gzip.length*1000},limitations:'Synthetic compression ratio only; full-state history grows with both state size and commit count; no production size inferred.'},null,2));
