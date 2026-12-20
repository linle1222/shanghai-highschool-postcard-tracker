import {DISTRICTS} from '../lib/reference-data.mjs';
export const publicDistricts=DISTRICTS.map(({name})=>({id:name,name}));
export const schoolDistrict=(schools,id)=>{const value=schools.find(s=>s.id===id)?.district;return DISTRICTS.find(d=>d.id===value||d.name===value)?.name||'';};
export const districtSchools=(schools,district)=>schools.filter(s=>schoolDistrict(schools,s.id)===district);
