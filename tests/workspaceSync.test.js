import test from 'node:test';
import assert from 'node:assert/strict';
import {packWorkspace,unpackWorkspace,reconcileWorkspace,changeRows,deriveWorkspaceKey,sealWorkspace,openWorkspace} from '../src/services/workspaceSync.js';
import {emptyTodayPlanState,scheduleIdsForDateInPlan,removeIdsFromDateInPlan} from '../src/domain/labWorkbench.js';

const chem=(id,name=id)=>({id,name});
const day='2026-01-01';
const plan=ids=>scheduleIdsForDateInPlan(emptyTodayPlanState(),ids,day);
const original=packWorkspace([chem('A')],plan(['D1']));
test('New phone preserves Mac library and adds independent local plans',()=>{
  const phone=packWorkspace([chem('B')],plan(['D2']));
  const {rows,conflicts}=reconcileWorkspace({},phone,original);
  assert.equal(conflicts.length,0);
  assert.deepEqual(unpackWorkspace(rows).plan.byDate[day],['D1','D2']);
  assert.deepEqual(unpackWorkspace(rows).library.map(c=>c.id),['A','B']);
  assert.equal(reconcileWorkspace({}, {},rows).changed,false);
});
test('Independent offline changes keep exclusions, manual order and other device entries',()=>{
  const localPlan=removeIdsFromDateInPlan(plan(['D1']),['D1'],day);
  localPlan.manualPinnedOrder=['D2','D1'];
  localPlan.pinnedSortMode='manual';
  const local=packWorkspace([chem('A')],localPlan);
  const cloud=packWorkspace([chem('A','updated')],plan(['D1','D3']));
  const result=reconcileWorkspace(original,local,cloud);
  const view=unpackWorkspace(result.rows);
  assert.equal(result.conflicts.length,0);
  assert.equal(view.library[0].name,'updated');
  assert.deepEqual(view.plan.excludedByDate[day],['D1']);
  assert.deepEqual(view.plan.byDate[day],['D3']);
  assert.deepEqual(view.plan.manualPinnedOrder,['D2','D1']);
  assert.equal(view.plan.pinnedSortMode,'manual');
});
test('Removal cannot be resurrected by a stale device or new migration',()=>{
  const removal=changeRows(original,packWorkspace([],plan(['D1'])));
  const remote=reconcileWorkspace(original,removal,original).rows;
  for (const base of [original,{}]) {
    assert.equal(unpackWorkspace(reconcileWorkspace(base,original,remote).rows).library.length,0);
  }
});
test('Concurrent edit prompts, choosing one side preserves unrelated remote changes',()=>{
  const local=packWorkspace([chem('A','phone')],plan(['D1']));
  const remote=packWorkspace([chem('A','mac'),chem('B')],plan(['D1']));
  assert.equal(reconcileWorkspace(original,local,remote).conflicts.length,1);
  for(const [choice,name] of [['local','phone'],['cloud','mac']]) {
    const {rows}=reconcileWorkspace(original,local,remote,choice);
    assert.deepEqual(unpackWorkspace(rows).library.map(c=>c.name),[name,'B']);
  }
});
test('Encrypted workspace requires same account and password and rejects changed data',async()=>{
  const key=await deriveWorkspaceKey('a','Test only');
  const envelope=await sealWorkspace(key,original);
  assert.equal(key.extractable,false);
  assert.ok(!JSON.stringify(envelope).includes(day));
  assert.deepEqual(await openWorkspace(await deriveWorkspaceKey('a','Test only'),envelope),original);
  await assert.rejects(openWorkspace(await deriveWorkspaceKey('b','Test only'),envelope));
  await assert.rejects(openWorkspace(await deriveWorkspaceKey('a','other'),envelope));
  await assert.rejects(openWorkspace(key,{...envelope,data:envelope.data.slice(4)}));
});
