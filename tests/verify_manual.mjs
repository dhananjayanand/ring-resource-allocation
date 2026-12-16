import assert from 'node:assert/strict';
import {activate, block, grow, setCount, shrink} from '../docs/manual.mjs';
import {PREFERRED, normalizeConfig, validate} from '../docs/allocation.mjs';

const P = PREFERRED;
let owners = Array(12).fill(1), active = [1,0,0,0,0,0,0,0];
const apply = r => { owners = r.owners; active = r.active; validate(owners, active); return r; };
const load = port => owners.filter(o => o === port).length;

// Activating T2 takes R2 from T1; T1 stays one connected block.
apply(activate(owners, active, 2, P));
assert.equal(owners[1], 2); assert.equal(load(1), 11);

// T2 grows clockwise into T1's R3.
apply(setCount(owners, active, 2, 2, P));
assert.equal(owners[2], 2); assert.equal(load(1), 10);

// Activating T5 takes R7 (its priority 1) from T1. T1's R4-R6 are cut off
// from T1's own R1, so they are released.
const r = apply(activate(owners, active, 5, P));
assert.equal(owners[6], 5); assert.deepEqual(owners.slice(3, 6), [0, 0, 0]);
assert.equal(r.events.filter(e => e.operation === 'release_stranded').length, 3);

// T2 grows clockwise through free R4, R5 (inactive T4's priority 1), R6.
// Then clockwise R7 is T5's priority 1 and counterclockwise R1 is T1's: blocked.
apply(setCount(owners, active, 2, 5, P));
assert.deepEqual(owners.slice(1, 6), [2, 2, 2, 2, 2]);
const stuck = setCount(owners, active, 2, 6, P);
assert.equal(stuck.blocked, true); assert.equal(stuck.count, 5);

// Activating T4 reclaims R5 from T2; T2's R6 is cut off and released.
apply(activate(owners, active, 4, P));
assert.equal(owners[4], 4); assert.equal(owners[5], 0); assert.equal(load(2), 3);

// T4 grows clockwise into free R6; next clockwise R7 is T5's priority 1,
// so it goes counterclockwise and takes R4 from T2.
apply(setCount(owners, active, 4, 3, P));
assert.deepEqual(owners.slice(3, 6), [4, 4, 4]); assert.equal(load(2), 2);

// T5 grows clockwise and takes R8 from T1 (inactive T6's priority 1).
apply(setCount(owners, active, 5, 2, P));
assert.equal(owners[7], 5);

// Shrinking releases the end farthest from priority 1 (counterclockwise on a tie).
const s1 = apply(setCount(owners, active, 4, 1, P));
assert.deepEqual(s1.events.map(e => e.resource), [4, 6]);
assert.equal(owners[4], 4);

// Lone active port can grow to all 12 and back.
owners = Array(12).fill(0); active = Array(8).fill(0);
apply(setCount(owners, active, 3, 12, P));
assert.equal(load(3), 12);
apply(setCount(owners, active, 3, 0, P));
assert.equal(owners.filter(Boolean).length, 0);

// Random walk: every state stays valid.
let seed = 7; const rand = k => (seed = (seed * 1103515245 + 12345) % 2147483648) % k;
for (let i = 0; i < 5000; i++) apply(setCount(owners, active, rand(8) + 1, rand(13), P));
// Other layouts: random resource counts and preferred resources. Targets are
// capped at each task's capacity, as the page's sliders are.
for (let layout = 0; layout < 200; layout++) {
  const resources = 1 + rand(30), tasks = 1 + rand(Math.min(resources, 10));
  const pool = Array.from({length:resources}, (_, r) => r + 1), preferred = [];
  for (let i = 0; i < tasks; i++) preferred.push(pool.splice(rand(pool.length), 1)[0]);
  const config = normalizeConfig({resources, preferred, capacity:1 + rand(resources)});
  let o = Array(resources).fill(0), a = Array(tasks).fill(0);
  for (let i = 0; i < 100; i++) {
    const task = rand(tasks) + 1, target = Math.min(rand(resources + 1), config.capacity[task - 1]);
    const result = setCount(o, a, task, target, preferred);
    for (const e of result.events) validate(e.owners, e.active, config);
    validate(result.owners, result.active, config);
    o = result.owners; a = result.active;
  }
}
console.log('manual slider checks passed');
