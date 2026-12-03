import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {candidates, objective, rebalance, validate, PREFERRED} from '../docs/allocation.mjs';

const activity = mask => Array.from({length:8}, (_, i) => (mask >> i) & 1);

export function verificationCases() {
  const cases = [];
  for (let mask = 0; mask < 256; mask++) {
    const old_active = activity((mask * 73 + 41) & 255);
    const choices = candidates(old_active);
    cases.push({active:activity(mask), old_active, previousOwners:[...choices[mask % choices.length]]});
  }
  for (let i = 0; i < 32; i++) {
    const old_active = activity((i * 61 + 13) & 255);
    const previousOwners = Array(12).fill(0);
    old_active.forEach((on, task) => { if (on) previousOwners[PREFERRED[task] - 1] = task + 1; });
    cases.push({active:activity((i * 37) & 255), old_active, previousOwners});
  }
  return cases;
}

export function verify() {
  let allocations = 0, snapshots = 0, totalCandidates = 0;
  const results = [];
  for (let mask = 0; mask < 256; mask++) {
    const active = activity(mask);
    const choices = candidates(active);
    assert.ok(choices.length > 0);
    for (const owners of choices) {
      validate([...owners], active);
      assert.equal(owners.filter(Boolean).length, mask ? 12 : 0);
      totalCandidates++;
    }
  }
  for (const test of verificationCases()) {
    const {active, old_active, previousOwners} = test;
    const previous = Array.from({length:8}, (_, i) => previousOwners.map(owner => Number(owner === i + 1)));
    const result = rebalance({active, old_active, previous});
    assert.deepEqual(result.frames[0].owners, previousOwners);
    const last = result.frames.at(-1);
    assert.deepEqual(last.active, active);
    for (const frame of result.frames) { validate(frame.owners, frame.active); snapshots++; }
    for (let i = 1; i < result.frames.length; i++) {
      const before = result.frames[i - 1], after = result.frames[i];
      const {operation, resource, task} = after.event;
      const r = resource - 1;
      assert.equal(after.owners.filter((owner, slot) => owner !== before.owners[slot]).length, 1);
      if (operation === 'assign_adjacent') {
        assert.equal(before.owners[r], 0);
        assert.ok(before.owners[(r + 11) % 12] === task || before.owners[(r + 1) % 12] === task);
      }
    }
    results.push({...test, owners:last.owners, score:objective(last.owners, active, previousOwners)});
    allocations++;
  }
  const allT1 = Array(12).fill(1);
  const result = rebalance({active:[1,0,0,0,1,0,0,0], old_active:[1,0,0,0,0,0,0,0],
    previous:Array.from({length:8}, (_, i) => allT1.map(owner => Number(owner === i + 1)))});
  assert.equal(result.frames.at(-1).owners[PREFERRED[4] - 1], 5);
  assert.equal(result.changed, 6);
  assert.throws(() => rebalance({active:Array(8).fill(1), old_active:Array(8).fill(0),
    previous:Array.from({length:8}, () => Array(12).fill(1))}), /multiple owners/);
  return {allocations, snapshots, totalCandidates, results};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = verify();
  if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(result.results));
  else console.log(`Verified ${result.totalCandidates} candidates across all 256 activity combinations, ` +
    `${result.allocations} rebalances, ${result.snapshots} snapshots, and preferred-resource reclamation.`);
}
