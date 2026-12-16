// Exact allocation for any ring of resources, tasks, and per-task capacities.
//
// An active task owns its preferred resource (its root) and one connected arc.
// Active roots are owned by their tasks, so two arcs can only meet inside the
// gap between consecutive active roots. Within a gap, the left task grows a
// steps clockwise, the right task grows b steps counterclockwise, and the
// remaining d - 1 - a - b resources stay free. A task's load is
// 1 + (growth into the gap on its left) + (growth into the gap on its right).
//
// Every objective term separates over that structure: utilization and
// imbalance depend on one task's final load, and ownership changes depend on
// one resource's owner. The solver walks the ring one resource at a time
// through a layered state graph (see buildLattice) and finds the exact
// lexicographic optimum, utilization, then imbalance, then changes, which are
// the CVXPY MILP's priorities. Among equally good allocations it returns the
// lexicographically smallest owner list. Work grows with R times the square of
// the gap sizes, not with the number of possible allocations.
// No server, package, or external service is required.

export const MAX_RESOURCES = 1000;
export const DEFAULT_CONFIG = Object.freeze({
  resources: 12,
  preferred: Object.freeze([1, 2, 4, 5, 7, 8, 10, 11]),
  capacity: 12,
});

const normalized = new WeakSet();

// Accepts {resources, preferred, capacity}. preferred lists each task's
// 1-based preferred resource, so its length is the task count. capacity is one
// positive integer for every task or a list with one value per task.
export function normalizeConfig(config = DEFAULT_CONFIG) {
  if (normalized.has(config)) return config;
  if (config === null || typeof config !== 'object') throw new Error('Configuration must be an object.');
  const resources = config.resources ?? DEFAULT_CONFIG.resources;
  if (!Number.isInteger(resources) || resources < 1 || resources > MAX_RESOURCES) {
    throw new Error(`Resource count must be an integer from 1 to ${MAX_RESOURCES}.`);
  }
  const preferred = [...(config.preferred ?? DEFAULT_CONFIG.preferred)];
  if (!preferred.length || preferred.length > resources) {
    throw new Error('Task count must be from 1 to the resource count.');
  }
  if (preferred.some(r => !Number.isInteger(r) || r < 1 || r > resources)) {
    throw new Error(`Preferred resources must be integers from 1 to ${resources}.`);
  }
  if (new Set(preferred).size !== preferred.length) throw new Error('Preferred resources must be distinct.');
  const rawCapacity = config.capacity ?? DEFAULT_CONFIG.capacity;
  const capacity = Array.isArray(rawCapacity) ? [...rawCapacity] : Array(preferred.length).fill(rawCapacity);
  if (capacity.length !== preferred.length ||
      capacity.some(c => !Number.isInteger(c) || c < 1)) {
    throw new Error('Capacity must be one positive integer or one per task.');
  }
  const result = Object.freeze({resources, tasks: preferred.length,
    preferred: Object.freeze(preferred), capacity: Object.freeze(capacity)});
  normalized.add(result);
  return result;
}

const DEFAULT = normalizeConfig(DEFAULT_CONFIG);
export const PREFERRED = DEFAULT.preferred;
export const TASKS = DEFAULT.tasks;
export const RESOURCES = DEFAULT.resources;

function requireActivity(active, cfg) {
  if (!Array.isArray(active) || active.length !== cfg.tasks ||
      active.some(value => value !== 0 && value !== 1)) {
    throw new Error(`Activity must contain ${cfg.tasks} values of 0 or 1.`);
  }
}

function requireOwners(owners, cfg) {
  if (!Array.isArray(owners) || owners.length !== cfg.resources ||
      owners.some(owner => !Number.isInteger(owner) || owner < 0 || owner > cfg.tasks)) {
    throw new Error(`Resource owners must be ${cfg.resources} integers from 0 to ${cfg.tasks}.`);
  }
}

// Legal growth order: start at the root, then repeatedly add the smaller-indexed
// of the two resources just beyond the block built so far, while owned.
export function growthOrder(owners, task, config) {
  const cfg = normalizeConfig(config), R = cfg.resources;
  const root = cfg.preferred[task - 1] - 1;
  if (owners[root] !== task) throw new Error(`T${task} must own its preferred resource.`);
  const load = owners.reduce((sum, owner) => sum + Number(owner === task), 0);
  const order = [root];
  let low = root, high = root;
  while (order.length < load) {
    const before = (low + R - 1) % R, after = (high + 1) % R;
    const options = [before, after].filter(r => owners[r] === task);
    if (!options.length) throw new Error(`T${task} has a disconnected block.`);
    const next = Math.min(...options);
    order.push(next);
    if (next === before) low = before; else high = after;
  }
  return order;
}

export function validate(owners, active, config) {
  const cfg = normalizeConfig(config);
  requireActivity(active, cfg);
  requireOwners(owners, cfg);
  for (let task = 1; task <= cfg.tasks; task++) {
    const load = owners.filter(owner => owner === task).length;
    if (!active[task - 1]) {
      if (load) throw new Error(`Inactive T${task} owns resources.`);
    } else {
      if (load < 1 || load > cfg.capacity[task - 1]) throw new Error(`Invalid T${task} load.`);
      growthOrder(owners, task, cfg);
    }
  }
}

export function objective(owners, active, previous, config) {
  const cfg = normalizeConfig(config);
  const k = active.reduce((sum, on) => sum + on, 0);
  const loads = Array(cfg.tasks + 1).fill(0);
  for (const owner of owners) loads[owner]++;
  const used = cfg.resources - loads[0];
  // Multiply absolute imbalance by k, so comparisons use exact integers.
  const imbalance = active.reduce((sum, on, i) => sum + (on ? Math.abs(k * loads[i + 1] - used) : 0), 0);
  const changed = owners.reduce((sum, owner, r) => sum + Number(owner !== previous[r]), 0);
  return [-used, imbalance, changed];
}

function compare(left, right) {
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

// The ring as a sequence of states, one layer per resource. A state says who
// owns the resource and how many resources that owner has gathered so far:
//   root   - the resource is task t's preferred resource; count = t's load so
//            far (its growth into the gap on its left, plus the root).
//   left   - owned by the gap's left task, which is still growing clockwise.
//   free   - unowned; the left task's arc has ended.
//   right  - owned by the gap's right task, growing toward its root.
// Counts are bounded by capacity and by the gap sizes, so each layer has
// O(gap size) states and at most three transitions per state.
const ROOT = 0, GAP = 1;

function buildLattice(active, cfg) {
  const R = cfg.resources;
  const roots = active.flatMap((on, i) => on ? [{task: i + 1, r: cfg.preferred[i] - 1,
    cap: Math.min(cfg.capacity[i], R)}] : []).sort((a, b) => a.r - b.r);
  const k = roots.length;
  const layers = new Array(R);
  roots.forEach((root, j) => {
    const left = roots[(j + k - 1) % k], right = roots[(j + 1) % k];
    const leftGap = k === 1 ? R : (root.r - left.r + R) % R;
    root.maxCount = Math.min(root.cap, leftGap);
  });
  roots.forEach((root, j) => {
    const right = roots[(j + 1) % k];
    const d = k === 1 ? R : (right.r - root.r + R) % R;
    layers[root.r] = {kind: ROOT, task: root.task, maxCount: root.maxCount, size: root.maxCount};
    for (let s = 1; s < d; s++) {
      const nL = Math.max(0, Math.min(root.maxCount, root.cap - s));
      const nR = Math.max(0, Math.min(s, right.cap - 1));
      layers[(root.r + s) % R] = {kind: GAP, s, left: root.task, right: right.task,
        leftCap: root.cap, nL, nR, size: 1 + nL + nR};
    }
  });
  // State index helpers. Root: count c -> c - 1. Interior: free -> 0,
  // left with root count j (load j + s) -> j, right with b resources -> nL + b.
  const owner = layers.map(layer => {
    const o = new Int32Array(layer.size);
    if (layer.kind === ROOT) o.fill(layer.task);
    else { o.fill(layer.left, 1, 1 + layer.nL); o.fill(layer.right, 1 + layer.nL); }
    return o;
  });
  // Transitions from layer p to layer p + 1 (mod R): from, to, and the task
  // whose arc ends on this step with its final load (0 if none).
  const transitions = layers.map((layer, p) => {
    const next = layers[(p + 1) % R], list = [];
    const add = (from, to, endTask = 0, endLoad = 0) => list.push(from, to, endTask, endLoad);
    // Moving out of the left task's arc (or a root) with load c.
    const leave = (from, task, c) => {
      if (next.kind === ROOT) { add(from, 0, task, c); return; }
      add(from, 0, task, c);
      if (next.nR >= 1) add(from, next.nL + 1, task, c);
    };
    if (layer.kind === ROOT) {
      for (let c = 1; c <= layer.maxCount; c++) {
        leave(c - 1, layer.task, c);
        if (next.kind !== ROOT && c <= next.nL) add(c - 1, c);
      }
    } else {
      const {s, nL, nR} = layer;
      for (let j = 1; j <= nL; j++) {
        leave(j, layer.left, j + s);
        if (next.kind !== ROOT && j <= next.nL) add(j, j);
      }
      if (next.kind === ROOT) add(0, 0);
      else { add(0, 0); if (next.nR >= 1) add(0, next.nL + 1); }
      for (let b = 1; b <= nR; b++) {
        if (next.kind === ROOT) { if (b + 1 <= next.maxCount) add(nL + b, b); }
        else if (b + 1 <= next.nR) add(nL + b, next.nL + b + 1);
      }
    }
    return Int32Array.from(list);
  });
  return {k, layers, owner, transitions};
}

// Scores are pairs compared lexicographically: [-used, imbalance * (R + 1) +
// changes], where imbalance is sum |k * load - U| over active tasks. Both
// parts stay exact integers. With U === null only utilization is scored.
// Each transition's cost is precomputed: primary in costP, secondary in costS.
function priceTransitions(lattice, previous, U) {
  const R = lattice.layers.length, scale = R + 1;
  lattice.costP = []; lattice.costS = [];
  lattice.transitions.forEach((t, p) => {
    const q = (p + 1) % R, n = t.length / 4, owner = lattice.owner[q];
    const cp = new Float64Array(n), cs = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const o = owner[t[4 * i + 1]], endLoad = t[4 * i + 3];
      cp[i] = o ? -1 : 0;
      cs[i] = (U === null || !endLoad ? 0 : Math.abs(lattice.k * endLoad - U) * scale) +
        Number(previous[q] !== o);
    }
    lattice.costP.push(cp); lattice.costS.push(cs);
  });
}

// Dynamic programming sweeps over the lattice, in path order from a cut layer
// c: path index i is layer (c + i) % R, and index R is layer c again. Each
// sweep fills tables[i] = [primary, secondary] arrays for one layer.
function blankLayer(lattice, p) {
  const size = lattice.layers[p].size;
  return [new Float64Array(size).fill(Infinity), new Float64Array(size).fill(Infinity)];
}

function pointLayer(lattice, p, state) {
  const layer = blankLayer(lattice, p);
  layer[0][state] = 0; layer[1][state] = 0;
  return layer;
}

// Cost to go: fills tables[hi - 1] down to tables[lo] from tables[hi]. With
// `allowed`, a state must have the owner allowed[layer] to be used.
function sweepBackward(lattice, c, tables, hi, lo, allowed = null) {
  const R = lattice.layers.length;
  for (let i = hi - 1; i >= lo; i--) {
    const p = (c + i) % R, t = lattice.transitions[p], owner = lattice.owner[p];
    const cP = lattice.costP[p], cS = lattice.costS[p];
    const [Pp, Sp] = tables[i] = blankLayer(lattice, p), [Pq, Sq] = tables[i + 1];
    for (let j = 0, n = 0; j < t.length; j += 4, n++) {
      const from = t[j], to = t[j + 1];
      if (Pq[to] === Infinity || (allowed && owner[from] !== allowed[p])) continue;
      const vp = cP[n] + Pq[to], vs = cS[n] + Sq[to];
      if (vp < Pp[from] || (vp === Pp[from] && vs < Sp[from])) { Pp[from] = vp; Sp[from] = vs; }
    }
  }
}

// Cost so far: the next layer's table from this one.
function stepForward(lattice, p, [Pp, Sp]) {
  const R = lattice.layers.length, t = lattice.transitions[p];
  const cP = lattice.costP[p], cS = lattice.costS[p];
  const next = blankLayer(lattice, (p + 1) % R), [Pq, Sq] = next;
  for (let j = 0, n = 0; j < t.length; j += 4, n++) {
    const from = t[j], to = t[j + 1];
    if (Pp[from] === Infinity) continue;
    const vp = Pp[from] + cP[n], vs = Sp[from] + cS[n];
    if (vp < Pq[to] || (vp === Pq[to] && vs < Sq[to])) { Pq[to] = vp; Sq[to] = vs; }
  }
  return next;
}

// Keep only states with the smallest owner among those on an optimal cycle.
function keepSmallestOwner(lattice, p, [GP, GS], [BP, BS], target) {
  const owner = lattice.owner[p];
  let choice = Infinity;
  for (let s = 0; s < GP.length; s++) {
    if (GP[s] + BP[s] === target[0] && GS[s] + BS[s] === target[1]) choice = Math.min(choice, owner[s]);
  }
  for (let s = 0; s < GP.length; s++) {
    if (owner[s] !== choice || GP[s] + BP[s] !== target[0] || GS[s] + BS[s] !== target[1]) {
      GP[s] = Infinity; GS[s] = Infinity;
    }
  }
  return choice;
}

// Best cycle through state x of the cut layer, and its cost-to-go tables.
function cycleThrough(lattice, c, x) {
  const R = lattice.layers.length, tables = new Array(R + 1);
  tables[R] = pointLayer(lattice, c, x);
  sweepBackward(lattice, c, tables, R, 0);
  return [tables[0][0][x], tables[0][1][x]];
}

// The lexicographically smallest owner list among optimal cycles through x.
// Lexicographic order starts at R1 (layer 0), which lies at path index R - c.
// First fix layers 0..c-1 greedily, then layers c..R-1, each time choosing the
// smallest owner that still completes an optimal cycle.
function smallestOwners(lattice, c, x, target) {
  const R = lattice.layers.length, owners = new Int32Array(R), tail = R - c;
  const toGo = new Array(R + 1);
  toGo[R] = pointLayer(lattice, c, x);
  sweepBackward(lattice, c, toGo, R, 0);
  if (c > 0) {
    let soFar = pointLayer(lattice, c, x);
    for (let i = 0; i < tail; i++) soFar = stepForward(lattice, (c + i) % R, soFar);
    for (let i = tail; i < R; i++) {
      if (i > tail) soFar = stepForward(lattice, (c + i - 1) % R, soFar);
      owners[i - tail] = keepSmallestOwner(lattice, i - tail, soFar, toGo[i], target);
    }
    // Cost to go from layer 0 when layers 0..c-1 keep their chosen owners.
    sweepBackward(lattice, c, toGo, R, tail, owners);
    sweepBackward(lattice, c, toGo, tail, 0);
  }
  let soFar = pointLayer(lattice, c, x);
  owners[c] = lattice.owner[c][x];
  for (let i = 1; i < tail; i++) {
    soFar = stepForward(lattice, (c + i - 1) % R, soFar);
    owners[c + i] = keepSmallestOwner(lattice, c + i, soFar, toGo[i], target);
  }
  return [...owners];
}

// One active task: its arc covers min(capacity, R) resources around its root.
function solveSingle(task, root, capacity, previous, R) {
  const used = Math.min(capacity, R);
  let best = null, bestChanges = Infinity;
  for (let a = 0; a < used; a++) {
    const owners = Array(R).fill(0);
    for (let s = a - used + 1; s <= a; s++) owners[(root + s + R) % R] = task;
    const changes = owners.reduce((sum, owner, r) => sum + Number(owner !== previous[r]), 0);
    if (changes < bestChanges || (changes === bestChanges && compare(owners, best) < 0)) {
      best = owners; bestChanges = changes;
    }
    if (used === R) break;
  }
  return best;
}

export function solveAllocation(active, previous, config) {
  const cfg = normalizeConfig(config), R = cfg.resources;
  requireActivity(active, cfg);
  if (previous === undefined) previous = Array(R).fill(0);
  requireOwners(previous, cfg);
  const tasks = active.flatMap((on, i) => on ? [i] : []);
  if (!tasks.length) return Array(R).fill(0);
  if (tasks.length === 1) {
    const i = tasks[0];
    return solveSingle(i + 1, cfg.preferred[i] - 1, cfg.capacity[i], previous, R);
  }
  const lattice = buildLattice(active, cfg);
  // Cut the ring at its smallest layer; every cycle passes one of its states.
  let c = 0;
  lattice.layers.forEach((layer, p) => { if (layer.size < lattice.layers[c].size) c = p; });
  const cut = Array.from({length: lattice.layers[c].size}, (_, x) => x);
  // Pass 1: the largest utilization U, which is every resource when each
  // active task could hold the whole ring. Pass 2: the optimum given U.
  let U = R;
  if (tasks.some(i => cfg.capacity[i] < R)) {
    priceTransitions(lattice, previous, null);
    U = -Math.min(...cut.map(x => cycleThrough(lattice, c, x)[0]));
  }
  priceTransitions(lattice, previous, U);
  const scores = cut.map(x => cycleThrough(lattice, c, x));
  const target = scores.reduce((best, score) => compare(score, best) < 0 ? score : best);
  // Pass 3: among optimal cycles, the lexicographically smallest owner list.
  let best = null;
  for (const x of cut) {
    if (compare(scores[x], target) !== 0) continue;
    const owners = smallestOwners(lattice, c, x, target);
    if (best === null || compare(owners, best) < 0) best = owners;
  }
  return best;
}

export function transitionFrames(previous, oldActive, target, newActive, config) {
  const cfg = normalizeConfig(config), R = cfg.resources, T = cfg.tasks;
  validate(previous, oldActive, cfg);
  validate(target, newActive, cfg);
  const owners = [...previous], active = [...oldActive];
  const frames = [{owners:[...owners], active:[...active], event:null}];
  function record(operation, task, r) {
    validate(owners, active, cfg);
    frames.push({owners:[...owners], active:[...active],
      event:{operation, task, resource:r + 1}});
  }
  for (let task = 1; task <= T; task++) {
    if (!active[task - 1]) continue;
    const order = growthOrder(owners, task, cfg);
    for (const r of order.slice(1).reverse()) {
      owners[r] = 0;
      record('release', task, r);
    }
  }
  for (let task = 1; task <= T; task++) {
    if (active[task - 1] && !newActive[task - 1]) {
      const r = cfg.preferred[task - 1] - 1;
      owners[r] = 0;
      active[task - 1] = 0;
      record('deactivate_and_release', task, r);
    }
  }
  for (let task = 1; task <= T; task++) {
    if (newActive[task - 1] && !active[task - 1]) {
      const r = cfg.preferred[task - 1] - 1;
      if (owners[r]) throw new Error('Preferred resource has not been released.');
      owners[r] = task;
      active[task - 1] = 1;
      record('activate_and_assign', task, r);
    }
  }
  for (let task = 1; task <= T; task++) {
    if (!newActive[task - 1]) continue;
    for (const r of growthOrder(target, task, cfg).slice(1)) {
      if (owners[r] || (owners[(r + R - 1) % R] !== task && owners[(r + 1) % R] !== task)) {
        throw new Error('An assignment must use a free adjacent resource.');
      }
      owners[r] = task;
      record('assign_adjacent', task, r);
    }
  }
  if (compare(owners, target) !== 0) throw new Error('Transition did not reach its target.');
  return frames;
}

export function ownersFromMatrix(previous, config) {
  const cfg = normalizeConfig(config);
  if (!Array.isArray(previous) || previous.length !== cfg.tasks ||
      previous.some(row => !Array.isArray(row) || row.length !== cfg.resources ||
        row.some(value => value !== 0 && value !== 1))) {
    throw new Error(`Previous allocation must be a ${cfg.tasks}-by-${cfg.resources} binary matrix.`);
  }
  return Array.from({length:cfg.resources}, (_, r) => {
    const tasks = previous.flatMap((row, i) => row[r] ? [i + 1] : []);
    if (tasks.length > 1) throw new Error('A resource has multiple owners.');
    return tasks[0] || 0;
  });
}

export function rebalance({active, previous, old_active, config}) {
  const cfg = normalizeConfig(config);
  requireActivity(active, cfg);
  const previousOwners = ownersFromMatrix(previous, cfg);
  validate(previousOwners, old_active, cfg);
  const target = solveAllocation(active, previousOwners, cfg);
  validate(target, active, cfg);
  return {
    frames: transitionFrames(previousOwners, old_active, target, active, cfg),
    allocation: Array.from({length:cfg.tasks}, (_, i) => target.map(owner => Number(owner === i + 1))),
    changed: objective(target, active, previousOwners, cfg)[2]
  };
}
