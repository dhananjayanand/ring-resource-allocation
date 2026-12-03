// Exact enumeration for this fixed 8-task, 12-resource ring.
// Every optimal nonempty allocation uses all resources. Between consecutive
// active preferred roots, exactly one boundary divides the two owners.
// Enumerating all boundary positions therefore enumerates every full-use
// feasible solution, with the same fairness and final-movement priorities
// as the CVXPY MILP. No server, package, or external service is required.

export const PREFERRED = Object.freeze([1, 2, 4, 5, 7, 8, 10, 11]);
export const TASKS = 8;
export const RESOURCES = 12;
const candidateCache = new Map();

function requireActivity(active) {
  if (!Array.isArray(active) || active.length !== TASKS ||
      active.some(value => value !== 0 && value !== 1)) {
    throw new Error('Activity must contain eight 0/1 values.');
  }
}

export function growthOrder(owners, task) {
  const root = PREFERRED[task - 1] - 1;
  if (owners[root] !== task) throw new Error(`T${task} must own its preferred resource.`);
  const order = [root];
  const built = new Set(order);
  const remaining = new Set(owners.flatMap((owner, r) => owner === task && r !== root ? [r] : []));
  while (remaining.size) {
    const next = [...remaining].sort((a, b) => a - b).find(r =>
      built.has((r + RESOURCES - 1) % RESOURCES) || built.has((r + 1) % RESOURCES));
    if (next === undefined) throw new Error(`T${task} has a disconnected block.`);
    order.push(next);
    built.add(next);
    remaining.delete(next);
  }
  return order;
}

export function validate(owners, active) {
  requireActivity(active);
  if (!Array.isArray(owners) || owners.length !== RESOURCES ||
      owners.some(owner => !Number.isInteger(owner) || owner < 0 || owner > TASKS)) {
    throw new Error('Resource owners must be twelve integers from 0 to 8.');
  }
  for (let task = 1; task <= TASKS; task++) {
    const load = owners.filter(owner => owner === task).length;
    if (!active[task - 1]) {
      if (load) throw new Error(`Inactive T${task} owns resources.`);
    } else {
      if (load < 1 || load > RESOURCES) throw new Error(`Invalid T${task} load.`);
      growthOrder(owners, task);
    }
  }
}

export function candidates(active) {
  requireActivity(active);
  const key = active.join('');
  if (candidateCache.has(key)) return candidateCache.get(key);
  const roots = active.flatMap((on, i) => on ? [{task: i + 1, r: PREFERRED[i] - 1}] : [])
    .sort((a, b) => a.r - b.r);
  let result;
  if (!roots.length) result = [Array(RESOURCES).fill(0)];
  else if (roots.length === 1) result = [Array(RESOURCES).fill(roots[0].task)];
  else {
    result = [];
    const owners = Array(RESOURCES).fill(0);
    for (const root of roots) owners[root.r] = root.task;
    function enumerate(gap) {
      if (gap === roots.length) { result.push([...owners]); return; }
      const left = roots[gap], right = roots[(gap + 1) % roots.length];
      const distance = (right.r - left.r + RESOURCES) % RESOURCES;
      for (let split = 0; split < distance; split++) {
        for (let step = 1; step < distance; step++) {
          owners[(left.r + step) % RESOURCES] = step <= split ? left.task : right.task;
        }
        enumerate(gap + 1);
      }
    }
    enumerate(0);
  }
  result = Object.freeze(result.map(owners => Object.freeze(owners)));
  candidateCache.set(key, result);
  return result;
}

export function objective(owners, active, previous) {
  const k = active.reduce((sum, on) => sum + on, 0);
  const used = owners.filter(Boolean).length;
  // Multiply absolute imbalance by k, so comparisons use exact integers.
  const imbalance = active.reduce((sum, on, i) => sum +
    (on ? Math.abs(k * owners.filter(owner => owner === i + 1).length - used) : 0), 0);
  const changed = owners.reduce((sum, owner, r) => sum + Number(owner !== previous[r]), 0);
  return [-used, imbalance, changed];
}

function compare(left, right) {
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

export function solveAllocation(active, previous) {
  requireActivity(active);
  let best = null, bestScore = null;
  for (const owners of candidates(active)) {
    const score = objective(owners, active, previous);
    if (best === null || compare(score, bestScore) < 0 ||
        (compare(score, bestScore) === 0 && compare(owners, best) < 0)) {
      best = owners;
      bestScore = score;
    }
  }
  return [...best];
}

export function transitionFrames(previous, oldActive, target, newActive) {
  validate(previous, oldActive);
  validate(target, newActive);
  const owners = [...previous], active = [...oldActive];
  const frames = [{owners:[...owners], active:[...active], event:null}];
  function record(operation, task, r) {
    validate(owners, active);
    frames.push({owners:[...owners], active:[...active],
      event:{operation, task, resource:r + 1}});
  }
  for (let task = 1; task <= TASKS; task++) {
    if (!active[task - 1]) continue;
    const order = growthOrder(owners, task);
    for (const r of order.slice(1).reverse()) {
      owners[r] = 0;
      record('release', task, r);
    }
  }
  for (let task = 1; task <= TASKS; task++) {
    if (active[task - 1] && !newActive[task - 1]) {
      const r = PREFERRED[task - 1] - 1;
      owners[r] = 0;
      active[task - 1] = 0;
      record('deactivate_and_release', task, r);
    }
  }
  for (let task = 1; task <= TASKS; task++) {
    if (newActive[task - 1] && !active[task - 1]) {
      const r = PREFERRED[task - 1] - 1;
      if (owners[r]) throw new Error('Preferred resource has not been released.');
      owners[r] = task;
      active[task - 1] = 1;
      record('activate_and_assign', task, r);
    }
  }
  for (let task = 1; task <= TASKS; task++) {
    if (!newActive[task - 1]) continue;
    for (const r of growthOrder(target, task).slice(1)) {
      if (owners[r] || (owners[(r + RESOURCES - 1) % RESOURCES] !== task &&
                       owners[(r + 1) % RESOURCES] !== task)) {
        throw new Error('An assignment must use a free adjacent resource.');
      }
      owners[r] = task;
      record('assign_adjacent', task, r);
    }
  }
  if (compare(owners, target) !== 0) throw new Error('Transition did not reach its target.');
  return frames;
}

export function rebalance({active, previous, old_active}) {
  requireActivity(active);
  if (!Array.isArray(previous) || previous.length !== TASKS ||
      previous.some(row => !Array.isArray(row) || row.length !== RESOURCES ||
        row.some(value => value !== 0 && value !== 1))) {
    throw new Error('Previous allocation must be an 8-by-12 binary matrix.');
  }
  const previousOwners = Array.from({length:RESOURCES}, (_, r) => {
    const tasks = previous.flatMap((row, i) => row[r] ? [i + 1] : []);
    if (tasks.length > 1) throw new Error('A resource has multiple owners.');
    return tasks[0] || 0;
  });
  validate(previousOwners, old_active);
  const target = solveAllocation(active, previousOwners);
  validate(target, active);
  return {
    frames: transitionFrames(previousOwners, old_active, target, active),
    allocation: Array.from({length:TASKS}, (_, i) => target.map(owner => Number(owner === i + 1))),
    changed: objective(target, active, previousOwners)[2]
  };
}
