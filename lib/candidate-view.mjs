// Narrow ONLY the read-only Engine candidate call. apply/commit always receives
// the complete authoritative state, including its original Route order/context.
import {candidates} from './engine.mjs';
import {identifyTransfer} from './logistics.mjs';
import {requestPathLookup} from './route-read-scope.mjs';

export function candidateView(state,command,actor){
  let selected;
  try{
    const mapped=command.fromNode!==undefined||command.toNode!==undefined?identifyTransfer(state,command,actor):command;
    const school=new Map(state.schools.map(s=>[s.id,s]));
    if(school.size!==state.schools.length||state.routes.some(r=>!school.has(r.from)||!school.has(r.to)))return candidates(state,command,actor);
    if(mapped.scope==='route')selected=state.routes.filter(r=>r.id===mapped.route);
    else if(mapped.scope==='origin')selected=state.routes.filter(r=>r.from===mapped.related);
    else if(mapped.scope==='destination')selected=state.routes.filter(r=>r.to===mapped.related);
    else if(mapped.scope==='district'){
      if(mapped.fromNode||mapped.transfer){
        const from=mapped.fromNode||mapped.transfer.from,to=mapped.toNode||mapped.transfer.to,path=requestPathLookup(state);
        selected=state.routes.filter(r=>r.active&&r.cycle===state.cycle&&path(r).some((n,i,all)=>n.id===from.id&&all[i+1]?.id===to.id));
      }else{
        // Preserve legacy district-command rejection, including malformed data.
        if(state.pudongTopology)return candidates(state,command,actor);
        selected=state.routes.filter(r=>school.get(r.from).district===mapped.fromDistrict&&school.get(r.to).district===mapped.toDistrict);
      }
    }else return candidates(state,command,actor);
  }catch{return candidates(state,command,actor);}
  // Engine still validates actor, cycle, topology, indices, prerequisites, facts,
  // exclusions and folding. No precomputed member is treated as authorized.
  return candidates({...state,routes:selected},command,actor);
}
