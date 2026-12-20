import {SCHOOLS_2026} from './schools-2026.mjs';
import {DISTRICT_CODES,validateSchools} from './validate-2026.mjs';
import {initialTopology2026} from './topology-2026.mjs';
export function initialSorting2026(){
 return initialTopology2026().hubs;
}
export function validSortingTarget(state,district,id){
 if(state.cycle!=='2026'||!Object.hasOwn(DISTRICT_CODES,district)||district==='浦东新区')return false;
 const official=SCHOOLS_2026.find(s=>s.id===id&&s.district===district);
 return !!official&&state.schools.some(s=>s.id===id&&s.name===official.name&&s.district===district);
}
