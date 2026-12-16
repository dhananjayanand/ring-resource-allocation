// Manual per-port allocation driven by sliders.
//
// owners[r] is the 1-based port that holds module r+1, or 0 when it is free.
// preferred[p-1] is the 1-based priority 1 module of port p. Module indexes
// increase clockwise around the ring, so the clockwise neighbour of r is r+1.
//
// Rules:
// - Activating a port gives it its priority 1 module, taking it from whichever
//   port holds it. If that splits the previous holder's block, the part cut
//   off from the holder's own priority 1 module is released so every block
//   stays connected.
// - Increasing a port's count adds one module at a time: first the module
//   clockwise-adjacent to its block, unless that module is another active
//   port's priority 1 module; then the counterclockwise-adjacent module. A
//   neighbouring module held by another port (not its priority 1) is taken
//   from that port, which shrinks from the end that touches this block.
// - Decreasing releases the block end farthest from the priority 1 module
//   (counterclockwise end on a tie). A port keeps at least one module.
// - Deactivating releases all of the port's modules.

const mod = (value, n) => ((value % n) + n) % n;

export function block(owners, port, preferred) {
  const n = owners.length, root = preferred[port - 1] - 1;
  if (owners[root] !== port) return null;
  let cw = 0, ccw = 0;
  while (cw < n - 1 && owners[mod(root + cw + 1, n)] === port) cw++;
  while (ccw < n - 1 - cw && owners[mod(root - ccw - 1, n)] === port) ccw++;
  return {root, cw, ccw, size:cw + ccw + 1,
    cwEnd:mod(root + cw, n), ccwEnd:mod(root - ccw, n)};
}

const isActiveRoot = (owners, r, preferred) =>
  owners[r] !== 0 && preferred[owners[r] - 1] - 1 === r;

function releaseStranded(owners, port, preferred, events) {
  const arc = block(owners, port, preferred);
  const kept = new Set();
  if (arc) for (let s = -arc.ccw; s <= arc.cw; s++) kept.add(mod(arc.root + s, owners.length));
  owners.forEach((owner, r) => {
    if (owner === port && !kept.has(r)) {
      owners[r] = 0;
      events.push({operation:'release_stranded', task:port, resource:r + 1});
    }
  });
}

function step(owners, active, events, event) {
  events.push({...event, owners:[...owners], active:[...active]});
}

export function activate(owners, active, port, preferred) {
  const o = [...owners], a = [...active], events = [];
  if (a[port - 1]) return {owners:o, active:a, events};
  const root = preferred[port - 1] - 1, holder = o[root];
  o[root] = 0;
  if (holder) {
    const stranded = [];
    releaseStranded(o, holder, preferred, stranded);
    o[root] = port; a[port - 1] = 1;
    step(o, a, events, {operation:'reclaim_preferred', task:port, from:holder, resource:root + 1});
    for (const e of stranded) step(o, a, events, e);
  } else {
    o[root] = port; a[port - 1] = 1;
    step(o, a, events, {operation:'activate_and_assign', task:port, resource:root + 1});
  }
  return {owners:o, active:a, events};
}

export function deactivate(owners, active, port) {
  const o = [...owners], a = [...active], events = [];
  if (!a[port - 1]) return {owners:o, active:a, events};
  o.forEach((owner, r) => { if (owner === port) o[r] = 0; });
  a[port - 1] = 0;
  step(o, a, events, {operation:'deactivate', task:port});
  return {owners:o, active:a, events};
}

// Returns the module index this port would add next, or -1 if it cannot grow.
export function nextModule(owners, port, preferred) {
  const n = owners.length, arc = block(owners, port, preferred);
  if (!arc || arc.size === n) return -1;
  const sides = [mod(arc.cwEnd + 1, n), mod(arc.ccwEnd - 1, n)];
  return sides.find(r => owners[r] !== port && !isActiveRoot(owners, r, preferred)) ?? -1;
}

export function grow(owners, active, port, preferred) {
  const o = [...owners], a = [...active], events = [];
  const r = nextModule(o, port, preferred);
  if (r < 0) return null;
  const from = o[r];
  o[r] = port;
  step(o, a, events, from
    ? {operation:'take_adjacent', task:port, from, resource:r + 1}
    : {operation:'assign_adjacent', task:port, resource:r + 1});
  return {owners:o, active:a, events};
}

export function shrink(owners, active, port, preferred) {
  const arc = block(owners, port, preferred);
  if (!arc || arc.size <= 1) return null;
  const o = [...owners], a = [...active], events = [];
  const r = arc.cw > arc.ccw ? arc.cwEnd : arc.ccwEnd;
  o[r] = 0;
  step(o, a, events, {operation:'release', task:port, resource:r + 1});
  return {owners:o, active:a, events};
}

// Move a port to `target` modules (0 deactivates). Stops early when blocked.
export function setCount(owners, active, port, target, preferred) {
  let state = {owners:[...owners], active:[...active], events:[]};
  const count = () => state.owners.filter(owner => owner === port).length;
  const apply = result => {
    if (!result) return false;
    state = {owners:result.owners, active:result.active, events:[...state.events, ...result.events]};
    return true;
  };
  if (target <= 0) { apply(deactivate(state.owners, state.active, port)); return {...state, count:0, blocked:false}; }
  if (!state.active[port - 1]) apply(activate(state.owners, state.active, port, preferred));
  while (count() < target && apply(grow(state.owners, state.active, port, preferred)));
  while (count() > target && apply(shrink(state.owners, state.active, port, preferred)));
  return {...state, count:count(), blocked:count() !== target};
}
