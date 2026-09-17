// Stable geography is independent of an activity's participating schools and hubs.
// IDs retain existing Demo district keys so historical events need no rewriting.
export const DISTRICTS = Object.freeze([
  ['黄浦','黄浦区'], ['徐汇','徐汇区'], ['长宁','长宁区'], ['静安','静安区'],
  ['普陀','普陀区'], ['虹口','虹口区'], ['杨浦','杨浦区'], ['浦东','浦东新区'],
  ['闵行','闵行区'], ['宝山','宝山区'], ['嘉定','嘉定区'], ['金山','金山区'],
  ['松江','松江区'], ['青浦','青浦区'], ['奉贤','奉贤区'], ['崇明','崇明区']
].map(([id,name])=>Object.freeze({id,name})));

const demoSchools = new Map([
  ['yg','杨浦高级中学'], ['kj','控江中学'], ['wy','位育中学'],
  ['zg','中国中学'], ['nm','南洋模范中学'], ['jp','建平中学'], ['yj','洋泾中学']
]);

// Add reference metadata only; never infer official participation or modify history.
export function withReferenceData(state) {
  return {...state, districts:DISTRICTS.map(x=>({...x})), schools:state.schools.map(s=>({
    ...s, dataSource:s.dataSource ?? (demoSchools.get(s.id)===s.name?'demo':'unclassified')
  }))};
}
