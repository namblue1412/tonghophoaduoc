import test from 'node:test';
import assert from 'node:assert/strict';
import {createReactionMatrixState,evaluateReactionMatrix} from '../src/domain/reactionMatrix.js';
import {buildV3WorkbenchPartitions,scheduleIdsForDateInPlan,buildBulkTimerPatchForExperiment,sortExperimentsStable} from '../src/domain/labWorkbench.js';
import {buildSharedTlcPlate,projectSharedPlateForExperiment,buildUnlinkExperimentFromSharedTlcPatches} from '../src/domain/sharedTlc.js';
import {validateHplcAreaValue} from '../src/domain/chemistry.js';
import {buildRunComparisonMatrix,exportRunComparisonCsv} from '../src/domain/runComparison.js';
import {buildSynthesisSchemeGraph,exportRunComparisonExcelXml,exportTopicResearchWordHtml} from '../src/domain/synthesisScheme.js';
import {previewGroupingOperation,buildUndoGroupingPatches} from '../src/domain/projectGrouping.js';
import {computeSampleConsumptionLedger} from '../src/domain/chemicalLibrary.js';

function matrix() {
  const m=createReactionMatrixState();
  m.title='Khảo sát D1';
  const [a,b,s]=m.sharedReagents;
  Object.assign(a,{name:'A',mw:'200',plannedMass:'100'});
  Object.assign(b,{name:'B',mw:'150'});
  s.name='DMF';
  m.columns.forEach((c,i)=>{
    c.eqByRowId[b.id]=i<2?'1,5':'2';
    c.temperature=i<2?'60':'80';
    c.chemicalByRowId[s.id]=i%2?'DMSO':'DMF';
  });
  return m;
}
const build=m=>evaluateReactionMatrix(m,{user:{uid:'qa'}}).experiments;

test('D1: matrix, retry identity, planning vs measurements',()=>{
  const m=matrix(), runs=build(m);
  assert.deepEqual(runs.map(e=>e.code),['D1-01','D1-02','D1-03','D1-04']);
  assert.deepEqual(runs.map(e=>e.id),build(m).map(e=>e.id));
  assert.equal(new Set(runs.map(e=>e.id)).size,4);
  assert.deepEqual(runs.map(e=>Number(e.stoichiometry[1].plannedMass)),[112.5,112.5,150,150]);
  for(const e of runs) for(const r of e.stoichiometry) assert.equal(r.actualMass,'');
});

test('D1: stable pins, overnight timers and retries',()=>{
  const runs=build(matrix()).reverse().map(e=>({...e,pinned:true}));
  const ids=runs.map(e=>e.id);
  const planState=scheduleIdsForDateInPlan(null,ids,'2026-01-01');
  const today=buildV3WorkbenchPartitions(runs,{planState,todayDateKey:'2026-01-01'});
  assert.equal(today.todayCards.length,4);
  assert.equal(today.pinnedCards[0].experiment.code,'D1-01');
  const start={action:'start',actionIso:'2026-01-01T23:00:00Z',operationId:'start1'};
  const active=runs.map(e=>({...e,...buildBulkTimerPatchForExperiment(e,start)}));
  const tomorrow=buildV3WorkbenchPartitions(active,{planState,todayDateKey:'2026-01-02'});
  assert.equal(tomorrow.todayCards.length,0);
  assert.equal(tomorrow.runningCards.length,4);
  const stop={action:'stop',actionIso:'2026-01-02T01:00:00Z',operationId:'stop1'};
  const patch=buildBulkTimerPatchForExperiment(active[0],stop);
  assert.equal(patch.reactionTimer.totalSeconds,7200);
  assert.equal(buildBulkTimerPatchForExperiment({...active[0],...patch},stop),null);
});

test('Shared TLC: five lanes, comparison, exports, unlink and edit',()=>{
  const runs=build(matrix());
  const plate=buildSharedTlcPlate({eluent:'A:B',solventFrontMm:'50',lanes:[
    {laneType:'sm'},...runs.map(e=>({experimentId:e.id,spots:[{distance:'31'}]}))
  ]});
  runs.forEach(e=>{e.tlcTimeline=[projectSharedPlateForExperiment(plate,e)]});
  runs[0].optimalCondition={isOptimal:true,reason:'QA'};
  const data=JSON.parse(JSON.stringify(runs));
  assert.equal(data[0].tlcTimeline[0].lanes.length,5);
  assert.equal(buildRunComparisonMatrix(data).columns[0].isOptimal,true);
  assert.match(exportRunComparisonCsv(data),/0,62000/);
  assert.match(exportRunComparisonExcelXml(data),/D1-01/);
  assert.match(exportTopicResearchWordHtml({experiments:data}),/D1-01/);
  const patches=buildUnlinkExperimentFromSharedTlcPatches(data,plate.id,runs[1].id);
  assert.equal(patches.length,4);
  assert.equal(patches[1].patch.tlcTimeline.length,0);
  const saved=patches[0].patch.tlcTimeline[0];
  const edited=buildSharedTlcPlate({...saved,existingPlate:saved});
  assert.equal(edited.participantExperimentIds.length,3);
  assert.equal(edited.timestamp,plate.timestamp);
});

test('HPLC: explicit zero, legacy placeholder and bounds',()=>{
  for(const [raw,n] of [['0,00',0],['100',100],['105',null],['-1',null],['Rt 5,20',null]])
    assert.equal(validateHplcAreaValue(raw,{isConfirmed:true}).value,n);
  assert.equal(validateHplcAreaValue('0').value,null);
});

test('Legacy grouping and undo preserve later edits',()=>{
  const old=build(matrix()).map((e,i)=>({...e,projectName:'old'+i,projectId:'',seriesName:'',seriesId:''}));
  const op=previewGroupingOperation({experiments:old,selectedIds:old.map(e=>e.id),currentUid:'qa',destination:{projectName:'D1',seriesName:'Test'}});
  assert.ok(op.canCommit);
  const changed=old.map((e,i)=>({...e,...op.rows[i].patch,title:'new'}));
  const undo=buildUndoGroupingPatches({experiments:changed,currentUid:'qa',undoOperation:{entries:op.rows.map(r=>r.undoRecord),operationId:op.operationId}});
  assert.equal(undo.patches.length,4);
  undo.patches.forEach(({patch},i)=>{
    assert.equal(patch.projectName,old[i].projectName);
    assert.equal({...changed[i],...patch}.title,'new');
  });
});

test('Sample ledger retry and route cycle',()=>{
  const args={consumerExperimentId:'D2',operationId:'weigh',actualMass:'0,025',actualMassUnit:'g'};
  const {updatedSample}=computeSampleConsumptionLedger({amountUnit:'mg',initialAmount:'100'},args);
  assert.equal(Number(updatedSample.totalConsumedAmount),25);
  assert.equal(computeSampleConsumptionLedger(updatedSample,args).deductedInSampleUnit,0);
  const [a,b]=build(matrix());
  b.stepPredecessors=[a.id];
  assert.equal(buildSynthesisSchemeGraph([a,b]).edges.length,1);
  a.stepPredecessors=[b.id];
  assert.equal(buildSynthesisSchemeGraph([a,b]).hasCycle,true);
});

test('200 reactions, natural order and independent plans',()=>{
  const all=Array.from({length:200},(_,i)=>({id:String(i),code:'D'+(200-i),pinned:true,status:'paused'}));
  assert.equal(sortExperimentsStable(all)[9].code,'D10');
  const view=buildV3WorkbenchPartitions(all);
  assert.equal(view.pinnedCards.length,200);
  assert.equal(view.todayCards.length,0);
});
