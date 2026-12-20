import {SCHOOLS_2026} from './schools-2026.mjs';
import {validateSchools,DISTRICT_CODES} from './validate-2026.mjs';
import {DISTRICTS} from '../reference-data.mjs';
import {initialSorting2026} from './sorting-2026.mjs';
import {initialTopology2026,validateTopology2026} from './topology-2026.mjs';
import {ROUTE_ELIGIBILITY_2026} from './effective-route.mjs';
// Pure source factory; does not seed application startup or write any file.
export function initialState2026(hubs=initialSorting2026()){
 validateSchools();
 const {pudongTopology}=initialTopology2026();validateTopology2026({hubs,pudongTopology});
 return {version:1,cycle:'2026',routeEligibility:ROUTE_ELIGIBILITY_2026,schools:SCHOOLS_2026.map(s=>({...s})),districts:DISTRICTS.map(d=>({...d})),hubs:{...hubs},pudongTopology,routes:[],events:[],attempts:[]};
}
