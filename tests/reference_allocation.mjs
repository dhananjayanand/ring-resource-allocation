// Brute-force reference for small rings: enumerate every feasible allocation
// and keep the lexicographically best (score, owners). Exponential in the task
// count, so it is only for checking the dynamic program in docs/allocation.mjs.
import {normalizeConfig, objective} from '../docs/allocation.mjs';

export function allAllocations(active, config) {
  const cfg = normalizeConfig(config), R = cfg.resources;
  const roots = active.flatMap((on, i) => on ? [{task: i + 1, r: cfg.preferred[i] - 1,
    cap: cfg.capacity[i]}] : []).sort((a, b) => a.r - b.r);
  const k = roots.length;
  if (!k) return [Array(R).fill(0)];
  const results = [];
  const owners = Array(R).fill(0);
  for (const {task, r} of roots) owners[r] = task;
  const loads = roots.map(() => 1);
  function enumerate(j) {
    if (j === k) {
      if (loads.every((load, i) => load <= roots[i].cap)) results.push([...owners]);
      return;
    }
    const left = roots[j], next = (j + 1) % k, right = roots[next];
    const d = k === 1 ? R : (right.r - left.r + R) % R;
    for (let a = 0; a < d; a++) {
      for (let b = 0; a + b < d; b++) {
        for (let s = 1; s < d; s++) owners[(left.r + s) % R] = s <= a ? left.task : s >= d - b ? right.task : 0;
        loads[j] += a; loads[next] += b;
        enumerate(j + 1);
        loads[j] -= a; loads[next] -= b;
      }
    }
  }
  enumerate(0);
  return results;
}

function compare(left, right) {
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

export function referenceSolve(active, previous, config) {
  let best = null, bestScore = null;
  for (const owners of allAllocations(active, config)) {
    const score = objective(owners, active, previous, config);
    const order = best === null ? -1 : compare(score, bestScore) || compare(owners, best);
    if (order < 0) { best = owners; bestScore = score; }
  }
  return best;
}
