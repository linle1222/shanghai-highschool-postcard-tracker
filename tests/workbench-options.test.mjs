import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../lib/engine.mjs';
import {workbenchOptions as options} from '../src/workbench-options.mjs';
test('ordinary school sees three entries, sorting host sees only four',()=>{
  const s=seed();assert.deepEqual(options(s,'yg').operations.map(x=>x.id),['own_send','own_receive','route']);
  assert.deepEqual(options(s,'kj').operations.map(x=>x.id),['sorting_receive','district','sorting_send','route']);
});
test('own operations derive both endpoints without an object input',()=>{
  const s=seed(),send=options(s,'yg','own_send'),receive=options(s,'yg','own_receive');
  assert.equal(send.needsObject,false);assert.equal(send.from,'school:2026:yg');assert.equal(send.to,'sorting:2026:杨浦');
  assert.equal(receive.from,send.to);assert.equal(receive.to,send.from);
});
test('sorting receive and dispatch ask only for another local school',()=>{
  const s=seed();for(const op of ['sorting_receive','sorting_send']){
    const m=options(s,'kj',op);assert.deepEqual(m.objects.map(x=>x.id),['school:2026:yg']);
    const picked=options(s,'kj',op,'send',m.objects[0].id);
    assert.equal(op==='sorting_receive'?picked.to:picked.from,'sorting:2026:杨浦');
  }
});
test('cross-district direction fixes local endpoint and asks only for other configured district',()=>{
  const s=seed();const choices=options(s,'kj','district');assert.deepEqual(choices.objects.map(x=>x.name),['徐汇区','浦东新区']);
  const send=options(s,'kj','district','send','sorting:2026:徐汇'),receive=options(s,'kj','district','receive','sorting:2026:徐汇');
  assert.equal(send.from,'sorting:2026:杨浦');assert.equal(send.to,'sorting:2026:徐汇');
  assert.equal(receive.from,send.to);assert.equal(receive.to,send.from);
});
test('role changes, forbidden operations, or stale objects cannot generate endpoints',()=>{
  const s=seed();for(const m of [options(s,'yg','district','send','sorting:2026:徐汇'),options(s,'kj','own_send'),options(s,'kj','sorting_send','send','school:2026:wy'),options(s,'kj','district','send','sorting:2026:杨浦')]){
    assert.equal(m.from,'');assert.equal(m.to,'');
  }
  assert.deepEqual(options(s,'admin').operations.map(x=>x.id),['route']);
});
