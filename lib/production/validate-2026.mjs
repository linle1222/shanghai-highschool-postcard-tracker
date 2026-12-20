import {SCHOOLS_2026} from './schools-2026.mjs';
import {normalizeUsername} from '../auth/service.mjs';
import {validateNewPassword} from '../auth/passwords.mjs';
export const DISTRICT_CODES=Object.freeze({'宝山区':'bs','崇明区':'cm','奉贤区':'fx','虹口区':'hk','黄浦区':'hp','嘉定区':'jd','金山区':'js','静安区':'ja','闵行区':'mh','青浦区':'qp','浦东新区':'pd','普陀区':'pt','松江区':'sj','徐汇区':'xh','杨浦区':'yp','长宁区':'cn'});
export function validateSchools(schools=SCHOOLS_2026){
 if(schools.length!==170)throw Error('EXPECTED_170_SCHOOLS');
 const ids=new Set(),perDistrict={};
 for(let i=0;i<schools.length;i++){
  const s=schools[i],code=DISTRICT_CODES[s.district];
  if(Object.keys(s).sort().join(',')!=='district,id,name'||!code||typeof s.name!=='string'||!s.name.trim()||s.name!==s.name.trim()||/synthetic/i.test(s.name)||!new RegExp('^26sh'+code+'[0-9]{2}$').test(s.id)||s.id.endsWith('00')||ids.has(s.id))throw Error('INVALID_PUBLIC_SCHOOL_ROW_'+(i+2));
  ids.add(s.id);perDistrict[s.district]=(perDistrict[s.district]||0)+1;
 }
 if(Object.keys(perDistrict).length!==16)throw Error('EXPECTED_16_DISTRICTS');
 return {schools:170,districts:16,perDistrict};
}
export function validateImportRows(rows,schools=SCHOOLS_2026){
 const summary=validateSchools(schools);if(rows.length!==170)throw Error('EXPECTED_170_ACCOUNTS');
 const users=new Set();
 for(let i=0;i<rows.length;i++){
  const r=rows[i],s=schools[i];
  if(r.id!==s.id||r.name!==s.name||r.district!==s.district||r.username!==r.id||normalizeUsername(r.username)!==r.username||users.has(r.username))throw Error('INVALID_IMPORT_IDENTITY_ROW_'+(i+2));
  try{validateNewPassword(r.password);}catch{throw Error('INVALID_PASSWORD_POLICY_ROW_'+(i+2));}
  users.add(r.username);
 }
 return {...summary,accountsToCreate:170,idUsernameEqual:true,conflicts:false};
}
