// Request-local, read-only grouping for callers, NOT an Engine or authority view.
// In resolveRoutePath the sorting sequence depends only on the two districts
// and their assigned sorting identities. School endpoints/folding are NOT cached.
// The original resolver supplies every group result; this module invents no path.
import {resolveRoutePath,schoolSortingNode} from './route-path.mjs';

export function requestPathLookup(state){
  const keys=new Map(),paths=new Map();
  for(const school of state.schools){
    if(keys.has(school.id))throw Error('Ambiguous school identity');
    keys.set(school.id,JSON.stringify([school.district,schoolSortingNode(state,school.id).id]));
  }
  return route=>{
    const from=keys.get(route.from),to=keys.get(route.to);
    if(from===undefined||to===undefined)return resolveRoutePath(state,route);
    const key=JSON.stringify([from,to]);
    if(!paths.has(key))paths.set(key,Object.freeze(resolveRoutePath(state,route).map(n=>Object.freeze({...n}))));
    return paths.get(key);
  };
}
