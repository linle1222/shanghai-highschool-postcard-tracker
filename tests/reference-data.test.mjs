import test from 'node:test';
import assert from 'node:assert/strict';
import {DISTRICTS,withReferenceData} from '../lib/reference-data.mjs';
import {seed,apply,publicState} from '../lib/engine.mjs';

test('district dictionary contains exactly the supplied 16 full names',()=>{
  assert.deepEqual(DISTRICTS.map(x=>x.name),['黄浦区','徐汇区','长宁区','静安区','普陀区','虹口区','杨浦区','浦东新区','闵行区','宝山区','嘉定区','金山区','松江区','青浦区','奉贤区','崇明区']);
  assert.equal(new Set(DISTRICTS.map(x=>x.id)).size,16);
});
test('seed separates stable districts from Demo schools and activity hubs',()=>{
  const s=seed();assert.equal(s.districts.length,16);assert.equal(s.schools.length,7);
  assert.ok(s.schools.every(x=>x.dataSource==='demo'&&s.districts.some(d=>d.id===x.district)));
  assert.equal(s.schools.filter(x=>x.dataSource==='official').length,0);
  assert.equal(Object.keys(s.hubs).length,3);
});
test('legacy enrichment preserves routes, events, hubs, and projections',()=>{
  const s=seed();delete s.districts;s.schools.forEach(x=>delete x.dataSource);
  apply(s,{action:'fact',scope:'route',route:'R1',index:5,kind:'receive',occurred_at:'2026-09-08'},'wy');
  const before=structuredClone(s),after=withReferenceData(s);
  assert.deepEqual(s,before);
  for(const key of ['events','routes','hubs','attempts'])assert.deepEqual(after[key],before[key]);
  assert.deepEqual(publicState(after).projections,publicState(before).projections);
  assert.deepEqual(withReferenceData(after),after);
});
test('unrecognized schools are never guessed to be official or Demo',()=>{
  const s=seed();s.schools.push({id:'unknown',name:'未知学校',district:'黄浦'});
  assert.equal(withReferenceData(s).schools.at(-1).dataSource,'unclassified');
  s.schools.at(-1).dataSource='official';
  assert.equal(withReferenceData(s).schools.at(-1).dataSource,'official');
});
