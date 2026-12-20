// Non-sensitive operational topology; school IDs come exclusively from the formal seed.
import {SCHOOLS_2026} from './schools-2026.mjs';
import {DISTRICT_CODES,validateSchools} from './validate-2026.mjs';
export const PUDONG='浦东新区';
export const MANUAL_NAME_MAPPING=Object.freeze({'上海市泾南中学（民生路校区）':'26shpd34'});
const ordinary={
  "宝山区": "26shbs01",
  "长宁区": "26shcn01",
  "崇明区": "26shcm01",
  "奉贤区": "26shfx01",
  "虹口区": "26shhk05",
  "黄浦区": "26shhp01",
  "嘉定区": "26shjd01",
  "金山区": "26shjs01",
  "静安区": "26shja01",
  "闵行区": "26shmh15",
  "普陀区": "26shpt01",
  "青浦区": "26shqp01",
  "松江区": "26shsj01",
  "徐汇区": "26shxh03",
  "杨浦区": "26shyp06"
};
const groups=[["26shpd01","26shpd02","26shpd09","26shpd19","26shpd20","26shpd21","26shpd23","26shpd24","26shpd25","26shpd26","26shpd27","26shpd28","26shpd30","26shpd31","26shpd33","26shpd34","26shpd35","26shpd36"],["26shpd03","26shpd04","26shpd05","26shpd06","26shpd07","26shpd08","26shpd10","26shpd11","26shpd12","26shpd13","26shpd14","26shpd15","26shpd16","26shpd17","26shpd18","26shpd22","26shpd29","26shpd32","26shpd37"]];
const ingressGroups=[["闵行区","宝山区","松江区","奉贤区","虹口区","青浦区","静安区"],["徐汇区","嘉定区","杨浦区","黄浦区","普陀区","金山区","长宁区","崇明区"]];
const hosts=['26shpd02','26shpd07'];
export function initialTopology2026(){
 validateSchools();
 const nodeId=id=>'sorting:2026:浦东新区:'+id;
 const pudongTopology={cycle:'2026',nodes:hosts.map(hostSchool=>({id:nodeId(hostSchool),hostSchool,district:PUDONG})),
  assignment:Object.fromEntries(groups.flatMap((ids,i)=>ids.map(id=>[id,nodeId(hosts[i])]))),
  ingress:Object.fromEntries(ingressGroups.flatMap((ds,i)=>ds.map(d=>[d,nodeId(hosts[i])])))};
 const result={hubs:{...ordinary},pudongTopology};validateTopology2026(result);return result;
}
export function validateTopology2026({hubs,pudongTopology:t,schools=SCHOOLS_2026,cycle='2026'}){
 const fail=()=>{throw Error('INVALID_2026_SORTING_TOPOLOGY');};
 if(cycle!=='2026'||!t||t.cycle!==cycle||!Array.isArray(t.nodes)||t.nodes.length!==2)fail();
 const official=id=>{const seed=SCHOOLS_2026.find(s=>s.id===id),actual=schools.find(s=>s.id===id);if(!seed||!actual||seed.name!==actual.name||seed.district!==actual.district)fail();return seed;};
 if(!hubs||Object.keys(hubs).length!==15||Object.hasOwn(hubs,PUDONG))fail();
 for(const d of Object.keys(DISTRICT_CODES).filter(d=>d!==PUDONG))if(official(hubs[d]).district!==d)fail();
 if(new Set(t.nodes.map(n=>n.id)).size!==2||new Set(t.nodes.map(n=>n.hostSchool)).size!==2)fail();
 for(const n of t.nodes)if(!hosts.includes(n.hostSchool)||n.id!=='sorting:2026:浦东新区:'+n.hostSchool||n.district!==PUDONG||official(n.hostSchool).district!==PUDONG)fail();
 const ids=new Set(t.nodes.map(n=>n.id)),pd=SCHOOLS_2026.filter(s=>s.district===PUDONG);
 if(!t.assignment||Object.keys(t.assignment).length!==37||!t.ingress||Object.keys(t.ingress).length!==15)fail();
 for(const s of pd)if(!ids.has(t.assignment[official(s.id).id]))fail();
 for(const n of t.nodes)if(t.assignment[n.hostSchool]!==n.id)fail();
 for(const d of Object.keys(DISTRICT_CODES).filter(d=>d!==PUDONG))if(!ids.has(t.ingress[d]))fail();
 for(const [i,host] of hosts.entries()){
  const id='sorting:2026:浦东新区:'+host;
  if(Object.values(t.assignment).filter(v=>v===id).length!==[18,19][i]||Object.values(t.ingress).filter(v=>v===id).length!==[7,8][i])fail();
  // Current release exposes no Pudong mapping editor: reject accidental alternate mappings.
  if(groups[i].some(s=>t.assignment[s]!==id)||ingressGroups[i].some(d=>t.ingress[d]!==id))fail();
 }
 return {districts:16,nodes:17,assignment:[18,19],ingress:[7,8],manualMapping:MANUAL_NAME_MAPPING};
}

