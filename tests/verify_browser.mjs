import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {normalizeConfig, objective, ownersFromMatrix, rebalance, solveAllocation, validate,
  PREFERRED} from '../docs/allocation.mjs';
import {allAllocations, referenceSolve} from './reference_allocation.mjs';

const DEFAULT = normalizeConfig();
const activity = (mask, tasks = 8) => Array.from({length:tasks}, (_, i) => (mask >> i) & 1);
const matrix = (owners, cfg) => Array.from({length:cfg.tasks}, (_, i) => owners.map(owner => Number(owner === i + 1)));

// Deterministic pseudo-random numbers, so every run checks the same layouts.
function generator(seed) {
  return n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
}

// A random layout: resources, distinct preferred resources, and capacities.
export function randomConfig(random, maxResources, maxTasks) {
  const resources = 1 + random(maxResources);
  const tasks = 1 + random(Math.min(resources, maxTasks));
  const pool = Array.from({length:resources}, (_, r) => r + 1), preferred = [];
  for (let i = 0; i < tasks; i++) preferred.push(pool.splice(random(pool.length), 1)[0]);
  const capacity = random(2) ? 1 + random(resources + 1) : preferred.map(() => 1 + random(resources));
  return normalizeConfig({resources, preferred, capacity});
}

export function verificationCases() {
  const cases = [];
  for (let mask = 0; mask < 256; mask++) {
    const old_active = activity((mask * 73 + 41) & 255);
    const choices = allAllocations(old_active, DEFAULT).filter(owners => owners.every(Boolean) || !owners.some(Boolean));
    cases.push({config:DEFAULT, active:activity(mask), old_active, previousOwners:[...choices[mask % choices.length]]});
  }
  for (let i = 0; i < 32; i++) {
    const old_active = activity((i * 61 + 13) & 255);
    const previousOwners = Array(12).fill(0);
    old_active.forEach((on, task) => { if (on) previousOwners[PREFERRED[task] - 1] = task + 1; });
    cases.push({config:DEFAULT, active:activity((i * 37) & 255), old_active, previousOwners});
  }
  // Other layouts, including capacities that leave resources free.
  const random = generator(20261216);
  for (let i = 0; i < 64; i++) {
    const config = randomConfig(random, 14, 6);
    const old_active = activity(random(1 << config.tasks), config.tasks);
    const choices = allAllocations(old_active, config);
    cases.push({config, active:activity(random(1 << config.tasks), config.tasks), old_active,
      previousOwners:[...choices[random(choices.length)]]});
  }
  return cases;
}

function checkRebalance({config, active, old_active, previousOwners}) {
  const result = rebalance({active, old_active, previous:matrix(previousOwners, config), config});
  assert.deepEqual(result.frames[0].owners, previousOwners);
  const last = result.frames.at(-1);
  assert.deepEqual(last.active, active);
  for (const frame of result.frames) validate(frame.owners, frame.active, config);
  const R = config.resources;
  for (let i = 1; i < result.frames.length; i++) {
    const before = result.frames[i - 1], after = result.frames[i];
    const {operation, resource, task} = after.event;
    const r = resource - 1;
    assert.equal(after.owners.filter((owner, slot) => owner !== before.owners[slot]).length, 1);
    if (operation === 'assign_adjacent') {
      assert.equal(before.owners[r], 0);
      assert.ok(before.owners[(r + R - 1) % R] === task || before.owners[(r + 1) % R] === task);
    }
  }
  return result;
}

export function verify() {
  let allocations = 0, snapshots = 0, totalCandidates = 0, layouts = 0;
  const results = [];
  // Default layout: every candidate is feasible, and full use is always possible.
  for (let mask = 0; mask < 256; mask++) {
    const active = activity(mask);
    const best = solveAllocation(active, Array(12).fill(0));
    assert.equal(best.filter(Boolean).length, mask ? 12 : 0);
    for (const owners of allAllocations(active, DEFAULT)) { validate([...owners], active); totalCandidates++; }
  }
  for (const test of verificationCases()) {
    const {config, active, previousOwners} = test;
    const result = checkRebalance(test);
    const owners = result.frames.at(-1).owners;
    // The dynamic program must pick exactly the brute-force optimum and tie-break.
    assert.deepEqual(owners, referenceSolve(active, previousOwners, config), JSON.stringify(test));
    snapshots += result.frames.length;
    results.push({...test, config:{resources:config.resources, preferred:[...config.preferred],
      capacity:[...config.capacity]}, owners, score:objective(owners, active, previousOwners, config)});
    allocations++;
  }
  // Many more small layouts against brute force.
  const random = generator(7);
  for (let i = 0; i < 2000; i++) {
    const config = randomConfig(random, 11, 6);
    const active = activity(random(1 << config.tasks), config.tasks);
    const previous = Array.from({length:config.resources}, () => random(config.tasks + 1));
    const owners = solveAllocation(active, previous, config);
    validate(owners, active, config);
    assert.deepEqual(owners, referenceSolve(active, previous, config), JSON.stringify({config, active, previous}));
    layouts++;
  }
  // Larger layouts, too big for brute force: feasibility and safe transitions.
  for (let i = 0; i < 20; i++) {
    const config = randomConfig(random, 160, 60);
    let owners = Array(config.resources).fill(0), active = Array(config.tasks).fill(0);
    for (let step = 0; step < 3; step++) {
      const next = Array.from({length:config.tasks}, () => random(3) ? 1 : 0);
      const result = checkRebalance({config, active:next, old_active:active, previousOwners:owners});
      owners = result.frames.at(-1).owners; active = next;
      snapshots += result.frames.length;
    }
  }
  // Reclamation: T1 owns every resource, including T5's preferred R7.
  const allT1 = Array(12).fill(1);
  const result = rebalance({active:[1,0,0,0,1,0,0,0], old_active:[1,0,0,0,0,0,0,0],
    previous:matrix(allT1, DEFAULT)});
  assert.equal(result.frames.at(-1).owners[PREFERRED[4] - 1], 5);
  assert.equal(result.changed, 6);
  assert.throws(() => rebalance({active:Array(8).fill(1), old_active:Array(8).fill(0),
    previous:Array.from({length:8}, () => Array(12).fill(1))}), /multiple owners/);
  // Capacity can leave resources free: two tasks of capacity 2 on six resources.
  const small = {resources:6, preferred:[1, 4], capacity:2};
  assert.equal(solveAllocation([1, 1], Array(6).fill(0), small).filter(Boolean).length, 4);
  assert.throws(() => normalizeConfig({resources:4, preferred:[1, 1]}), /distinct/);
  assert.throws(() => ownersFromMatrix([[1]], DEFAULT), /matrix/);
  return {allocations, snapshots, totalCandidates, layouts, results};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = verify();
  if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(result.results));
  else console.log(`Verified ${result.totalCandidates} candidates across all 256 activity combinations, ` +
    `${result.allocations} rebalances against brute force, ${result.layouts} more random layouts, ` +
    `${result.snapshots} snapshots, and preferred-resource reclamation.`);
}
