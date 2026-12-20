import {publicView} from './views.mjs';
import {effectiveDisplay} from '../overrides/model.mjs';

const MAX_BYTES=4*1024*1024;
// One application-owned, recomputable string. No journal, database or disk access.
export function createPublicResponseCache(coordinator,build=publicView){
 let entry=null;
 function snapshot(){
  const version=coordinator.version(),display=coordinator.displaySnapshot(),health=coordinator.health();
  const valid=display.verified===true&&!health.pending&&Number.isSafeInteger(display.revision)&&typeof display.checked_head==='string'&&display.checked_head===version.head&&health.sequence===version.sequence;
  return {display,key:valid?JSON.stringify(['public-response-v1',version.sequence,version.head,version.state,display.revision,display.checked_head,health.pending,display.verified]):null};
 }
 return function publicResponse(){
  try{
   const before=snapshot();
   if(before.key!==null&&entry?.key===before.key)return entry.body;
   entry=null;
   const view=build(coordinator.get());
   const body=JSON.stringify({...view,displayVerified:before.display.verified,effectiveDisplay:effectiveDisplay(before.display.rows,view.routes.map(r=>r.id),before.display)});
   const after=snapshot();
   if(before.key!==null&&before.key===after.key&&Buffer.byteLength(body,'utf8')<=MAX_BYTES)entry={key:before.key,body};
   return body;
  }catch(error){entry=null;throw error;}
 };
}
