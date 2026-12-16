// Interactive ring simulator shared by index.html (solves in the browser) and
// ring_visualization.html (solves with CVXPY through ring_allocation.py).
// The page supplies solve(payload), which returns {frames, allocation, changed}.
import {DEFAULT_CONFIG, normalizeConfig} from './allocation.mjs';
import {setCount} from './manual.mjs';

// Layouts larger than this are allowed by the solver but hard to read on screen.
export const UI_MAX_RESOURCES = 200;

const MARKUP = `
  <div class="header">
    <h1>Resource allocation</h1>
    <p id="summary" class="subtle"></p>
  </div>
  <details id="settings" class="layout-settings">
    <summary>Layout <span id="settings-summary"></span></summary>
    <form id="settings-form" class="settings-grid" novalidate>
      <label>Resources<input id="set-resources" type="number" min="1" step="1" inputmode="numeric"></label>
      <label>Tasks<input id="set-tasks" type="number" min="1" step="1" inputmode="numeric"></label>
      <label>Capacity per task<input id="set-capacity" type="text" spellcheck="false" aria-describedby="capacity-help"></label>
      <label class="wide">Preferred resource of each task, T1 first<input id="set-preferred" type="text" spellcheck="false"></label>
      <p id="capacity-help" class="subtle wide">Capacity is one number for every task, or a comma-separated value per task.</p>
    </form>
    <div class="settings-actions">
      <button id="apply-layout" class="primary" type="button">Apply layout</button>
      <button id="spread" type="button">Spread preferred evenly</button>
      <button id="default-layout" type="button">Default 12 × 8</button>
      <span id="settings-status" class="subtle" role="status" aria-live="polite"></span>
    </div>
  </details>
  <div class="layout">
    <section class="chart-wrap" aria-label="Resource allocation graph">
      <div class="switch-view" role="group" aria-label="Graph view">
        <button id="ring-view" type="button" aria-pressed="true">Resource ring</button>
        <button id="graph-view" type="button" aria-pressed="false">Bipartite graph</button>
      </div>
      <svg id="chart" class="chart" role="img" aria-label="Current resource owners"></svg>
      <p id="legend" class="subtle"></p>
    </section>
    <section id="controls" class="sliders-mode" aria-label="Task activity and resource counts">
      <div class="mode" role="group" aria-label="Allocation mode">
        <button id="sliders-mode" type="button" aria-pressed="true">Sliders</button>
        <button id="rebalance-mode" type="button" aria-pressed="false">Rebalance</button>
      </div>
      <div class="table-scroll">
        <table class="task-table">
          <thead><tr><th scope="col">Requested</th><th scope="col">Preferred</th><th scope="col" class="count">Resources</th><th scope="col">Assigned / capacity</th><th scope="col">Current</th></tr></thead>
          <tbody id="tasks"></tbody>
        </table>
      </div>
      <div class="actions rebalance-only">
        <button id="apply" class="primary" type="button">Rebalance</button>
      </div>
      <div class="presets rebalance-only" role="group" aria-label="Example task selections">
        <button id="borrow-demo" type="button"></button>
        <button id="alternate-demo" type="button">Every other</button>
        <button id="all-demo" type="button">All active</button>
        <button id="none-demo" type="button">All inactive</button>
      </div>
      <p id="status" class="status" role="status" aria-live="polite"></p>
    </section>
  </div>
  <section class="playback" aria-label="Rebalancing steps">
    <div class="playback-top"><span id="step-label">Final allocation</span><span id="changes"></span></div>
    <div class="playback-controls">
      <button id="play" type="button" disabled>Play</button>
      <button id="next" type="button" disabled>Next step</button>
      <input id="step" type="range" min="0" max="0" value="0" aria-label="Rebalancing step" disabled>
      <button id="finish" type="button" disabled>Finish</button>
    </div>
    <p id="event" class="event" aria-live="polite"></p>
  </section>
  <p class="footer">Sliders: activating a task takes its preferred resource from whoever holds it (anything cut off from that holder's preferred resource is released). Each added resource is the clockwise neighbour of the task's block, or the counterclockwise neighbour when the clockwise one is another active task's preferred resource; a neighbour held by another task is taken from it. Lowering a slider releases the block end farthest from the preferred resource.</p>
  <p class="footer">Rebalance maximizes utilization, balances loads, then minimizes final ownership changes. Playback temporarily releases extra resources; active tasks always keep at least one.</p>`;

// Evenly spaced preferred resources, 1-based.
export function spreadPreferred(resources, tasks) {
  return Array.from({length: tasks}, (_, i) => 1 + Math.floor(i * resources / tasks));
}

function parseList(text) {
  const values = text.split(/[\s,]+/).filter(Boolean).map(Number);
  if (!values.length || values.some(value => !Number.isInteger(value))) throw new Error('Use whole numbers separated by commas.');
  return values;
}

export function startSimulator({root, bootstrap, solve, note = ''}) {
  root.innerHTML = MARKUP;
  const $ = id => document.getElementById(id);
  let config, draft, frames, index = 0, view = 'ring', timer = null, busy = false, changed = null, mode = 'sliders';
  const current = () => frames[index];
  // The first eight tasks use the tuned palette; later ones spread hues by the golden angle.
  const color = task => !task ? 'var(--line)' : task <= 8 ? `var(--t${task})` :
    `light-dark(hsl(${(task * 137.508) % 360} 45% 36%), hsl(${(task * 137.508) % 360} 60% 70%))`;
  const svgElement = (tag, attrs, text) => {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([key, value]) => element.setAttribute(key, value));
    if (text !== undefined) element.textContent = text;
    $('chart').appendChild(element);
    return element;
  };
  const text = (x, y, value, cls = '') => svgElement('text', {x, y, 'text-anchor': 'middle', class: cls}, value);
  const line = (x1, y1, x2, y2, stroke, width = 1) => svgElement('line', {x1, y1, x2, y2, stroke, 'stroke-width': width});

  function setLegend(labels) {
    $('legend').textContent = labels ? '★ Preferred resource held by its task. Unfilled nodes are free.' :
      'Outlined dots are preferred resources held by their tasks. Unfilled dots are free. Hover a dot for details.';
  }

  function draw() {
    const frame = current(), chart = $('chart'), R = config.resources, T = config.tasks;
    const width = Math.max(280, chart.parentElement.clientWidth);
    const rows = Math.max(R, T);
    const height = view === 'ring' ? Math.min(width, 470) : Math.max(470, Math.min(rows * 22, 2400));
    chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
    chart.style.height = `${height}px`;
    chart.replaceChildren();
    svgElement('title', {}, `${view === 'ring' ? 'Resource ring' : 'Bipartite allocation'}: ${frame.owners.map((t, r) => `R${r + 1} ${t ? 'owned by T' + t : 'free'}`).join(', ')}`);
    const eventResource = frame.event?.resource;
    function resourceNode(x, y, r, radius, labels) {
      const owner = frame.owners[r - 1];
      const rootHeld = owner && config.preferred[owner - 1] === r;
      const circle = svgElement('circle', {cx: x, cy: y, r: radius, class: 'node',
        fill: owner ? `color-mix(in srgb,${color(owner)} ${labels ? 17 : 55}%,var(--panel))` : 'var(--panel)',
        stroke: eventResource === r ? 'var(--highlight)' : rootHeld && !labels ? 'var(--fg)' : 'var(--line)',
        'stroke-width': eventResource === r ? 3 : 1});
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      const prefTask = config.preferred.indexOf(r);
      title.textContent = `R${r}: ${owner ? 'T' + owner : 'free'}${prefTask >= 0 ? '; preferred by T' + (prefTask + 1) : ''}`;
      circle.appendChild(title);
      if (!labels) {
        if (view === 'graph' && R <= 60) svgElement('text', {x: x + radius + 6, y: y + 4, class: 'secondary'}, `R${r}`);
        return;
      }
      text(x, y - 3, `R${r}`);
      text(x, y + 13, owner ? `T${owner}${rootHeld ? ' ★' : ''}` : 'free', 'secondary');
    }
    if (view === 'ring') {
      const cx = width / 2, cy = height / 2;
      const maxRadius = width < 350 ? 22 : 25;
      const outer = Math.min(width, height) / 2 - 8;
      // Shrink nodes to fit; below the labelled size they become plain dots.
      const nodeRadius = Math.max(3, Math.min(maxRadius, outer * Math.sin(Math.PI / R) * 0.9, outer / 4));
      const labels = nodeRadius >= 18;
      const radius = outer - nodeRadius - (labels ? 16 : 4);
      const positions = Array.from({length: R}, (_, r) => {
        const angle = -Math.PI / 2 + r * 2 * Math.PI / R;
        return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
      });
      // Draw true circular arcs. Highlight only adjacent resources with the
      // same nonzero owner, including the wraparound connection to R1.
      if (R > 1) positions.forEach(([x, y], r) => {
        const next = (r + 1) % R, [nx, ny] = positions[next];
        const owner = frame.owners[r];
        const shared = owner && owner === frame.owners[next];
        svgElement('path', {
          d: `M ${x} ${y} A ${radius} ${radius} 0 0 1 ${nx} ${ny}`,
          fill: 'none', stroke: shared ? color(owner) : 'var(--line)',
          'stroke-width': shared ? Math.max(3, Math.min(7, nodeRadius / 3)) : 1, 'stroke-linecap': 'round',
          'data-task-arc': shared ? owner : '',
          'data-from': r + 1, 'data-to': next + 1
        });
      });
      const used = frame.owners.filter(Boolean).length;
      text(cx, cy - 13, `${used} / ${R}`, 'main-number');
      text(cx, cy + 11, 'resources assigned', 'secondary');
      text(cx, cy + 34, `${frame.active.filter(Boolean).length} active tasks`, 'secondary');
      positions.forEach(([x, y], r) => resourceNode(x, y, r + 1, nodeRadius, labels));
      setLegend(labels);
    } else {
      const labels = height / rows >= 36;
      const nodeRadius = labels ? 18 : Math.max(3, Math.min(14, height / rows / 2.4));
      const taskX = 48, resourceX = width - 48;
      const spread = (n, i) => n === 1 ? height / 2 : 24 + i * (height - 48) / (n - 1);
      const taskY = task => spread(T, task - 1), resourceY = r => spread(R, r - 1);
      frame.owners.forEach((owner, r) => { if (owner) line(taskX + nodeRadius + 1, taskY(owner), resourceX - nodeRadius - 5, resourceY(r + 1), color(owner), 1.5); });
      for (let task = 1; task <= T; task++) {
        const active = frame.active[task - 1];
        svgElement('circle', {cx: taskX, cy: taskY(task), r: labels ? 19 : nodeRadius,
          fill: active ? `color-mix(in srgb,${color(task)} ${labels ? 17 : 55}%,var(--panel))` : 'var(--panel)', stroke: 'var(--line)'});
        if (labels || T <= 40) text(labels ? taskX : taskX - nodeRadius - 16, taskY(task) + 4, `T${task}`, labels ? '' : 'secondary');
      }
      for (let r = 1; r <= R; r++) resourceNode(resourceX, resourceY(r), r, nodeRadius, labels);
      setLegend(labels);
    }
  }

  function render() {
    const frame = current(), T = config.tasks;
    for (let task = 1; task <= T; task++) {
      const load = frame.owners.filter(owner => owner === task).length;
      const capacity = Math.min(config.capacity[task - 1], config.resources);
      $(`load-${task}`).textContent = `${load} / ${capacity}`;
      $(`bar-${task}`).style.width = `${load / capacity * 100}%`;
      $(`state-${task}`).textContent = frame.active[task - 1] ? 'Active' : (draft[task - 1] ? 'Pending' : 'Inactive');
      $(`toggle-${task}`).checked = Boolean(draft[task - 1]);
      $(`toggle-${task}`).disabled = busy;
      // Sliders always act on the latest allocation, not the frame being replayed.
      const latest = frames[frames.length - 1], latestLoad = latest.owners.filter(owner => owner === task).length;
      $(`count-${task}`).max = capacity;
      $(`count-${task}`).value = Math.max(1, latestLoad);
      $(`count-${task}`).disabled = busy || !latest.active[task - 1] || capacity <= 1;
      $(`count-out-${task}`).textContent = latest.active[task - 1] ? `${latestLoad}` : '–';
    }
    $('step').max = frames.length - 1; $('step').value = index;
    $('step').disabled = busy || frames.length === 1;
    const last = index === frames.length - 1;
    $('play').disabled = busy || frames.length === 1;
    $('next').disabled = busy || last;
    $('finish').disabled = busy || last;
    $('play').textContent = timer ? 'Pause' : (last && frames.length > 1 ? 'Replay' : 'Play');
    $('step-label').textContent = frames.length === 1 ? 'Final allocation' : `Step ${index} / ${frames.length - 1}${last ? ' · complete' : ''}`;
    $('changes').textContent = changed === null ? '' : `${changed} final owner changes`;
    $('apply').disabled = busy || draft.every((value, i) => value === frame.active[i]);
    ['borrow-demo', 'alternate-demo', 'all-demo', 'none-demo', 'apply-layout'].forEach(id => $(id).disabled = busy);
    if (frame.event) {
      const {operation, task, resource, from} = frame.event;
      const messages = {release: `T${task} releases R${resource}; its preferred resource stays assigned.`,
        deactivate_and_release: `T${task} deactivates and releases its last resource, R${resource}.`,
        activate_and_assign: `T${task} activates with its preferred resource, R${resource}.`,
        assign_adjacent: `T${task} adds adjacent resource R${resource}.`,
        take_adjacent: `T${task} takes adjacent resource R${resource} from T${from}.`,
        reclaim_preferred: `T${task} activates and takes its preferred resource R${resource} from T${from}.`,
        release_stranded: `T${task} releases R${resource}, which is cut off from its preferred resource.`,
        deactivate: `T${task} deactivates and releases its resources.`};
      $('event').textContent = messages[operation];
    } else if (frames.length > 1) $('event').textContent = 'Starting allocation before rebalancing.';
    draw();
  }
  function pause() { if (timer) clearInterval(timer); timer = null; }
  function seek(value) { pause(); index = Number(value); render(); }
  const modeStatus = () => mode === 'sliders' ? 'Toggle a task or drag its slider; changes apply immediately.' :
    'Choose which tasks should be active, then rebalance.';

  // Sliders mode: apply the rules in manual.mjs to the latest allocation and
  // keep each step as a frame so it can be replayed.
  function manual(task, target) {
    pause();
    const latest = frames[frames.length - 1];
    target = Math.min(target, config.capacity[task - 1], config.resources);
    const result = setCount(latest.owners, latest.active, task, target, config.preferred);
    if (!result.events.length && !result.blocked) { render(); return; }
    frames = [{owners: [...latest.owners], active: [...latest.active], event: null},
      ...result.events.map(({owners, active, ...event}) => ({owners, active, event}))];
    index = frames.length - 1; changed = null; draft = [...result.active];
    $('status').classList.remove('error');
    $('status').textContent = result.blocked
      ? `T${task} stopped at ${result.count}: neither neighbour of its block can be taken (each is another active task's preferred resource).`
      : (result.events.length > 1 ? 'Done. Play or step through what changed.' : '');
    render();
  }

  function setMode(next) {
    pause();
    const base = current();
    mode = next;
    frames = [{owners: [...base.owners], active: [...base.active], event: null}];
    index = 0; changed = null; draft = [...base.active];
    $('controls').className = `${mode}-mode`;
    $('sliders-mode').setAttribute('aria-pressed', String(mode === 'sliders'));
    $('rebalance-mode').setAttribute('aria-pressed', String(mode === 'rebalance'));
    $('status').textContent = modeStatus();
    render();
  }
  $('sliders-mode').onclick = () => setMode('sliders');
  $('rebalance-mode').onclick = () => setMode('rebalance');

  function setDraft(values) { pause(); draft = [...values]; $('status').textContent = 'Selection changed. Rebalance to apply.'; render(); }

  async function rebalance() {
    pause(); busy = true; $('status').classList.remove('error'); $('status').textContent = 'Computing the global allocation…';
    const old = current();
    const previous = Array.from({length: config.tasks}, (_, task) => old.owners.map(owner => Number(owner === task + 1)));
    const payload = {active: [...draft], previous, old_active: [...old.active],
      config: {resources: config.resources, preferred: [...config.preferred], capacity: [...config.capacity]}};
    render();
    try {
      // Yield once so the busy status paints before solving.
      await new Promise(resolve => setTimeout(resolve, 0));
      const result = await solve(payload);
      frames = result.frames; index = 0; changed = result.changed;
      $('status').textContent = 'Allocation ready. Play or step through the rebalance.';
      return true;
    } catch (error) {
      $('status').classList.add('error'); $('status').textContent = `Could not rebalance: ${error.message}`;
      return false;
    } finally { busy = false; render(); }
  }

  function fillSettings() {
    $('set-resources').value = config.resources;
    $('set-tasks').value = config.tasks;
    $('set-preferred').value = config.preferred.join(', ');
    const same = config.capacity.every(c => c === config.capacity[0]);
    $('set-capacity').value = same ? config.capacity[0] : config.capacity.join(', ');
    $('set-resources').max = UI_MAX_RESOURCES;
  }

  // Rebuild the page for a layout. Owners and activity may come from bootstrap.
  function useLayout(next, owners = null, active = null) {
    pause();
    config = normalizeConfig(next);
    const T = config.tasks, R = config.resources;
    active = active ? [...active] : Array(T).fill(0);
    owners = owners ? [...owners] : Array(R).fill(0);
    draft = [...active];
    frames = [{owners, active, event: null}]; index = 0; changed = null;
    const sameCapacity = config.capacity.every(c => c === config.capacity[0]);
    $('summary').textContent = `${T} tasks · ${R} resources · adjacent growth on a ring${note}`;
    $('settings-summary').textContent = `${R} resources, ${T} tasks, capacity ${sameCapacity ? config.capacity[0] : 'per task'}`;
    $('tasks').replaceChildren();
    for (let task = 1; task <= T; task++) {
      const row = document.createElement('tr'); row.style.setProperty('--task-color', color(task));
      row.innerHTML = `<td><label class="task-toggle"><input id="toggle-${task}" type="checkbox" aria-label="Request task T${task}"><span class="swatch" aria-hidden="true"></span>T${task}</label></td><td>R${config.preferred[task - 1]}</td><td class="count"><input id="count-${task}" type="range" min="1" step="1" aria-label="Resources for T${task}"><output id="count-out-${task}"></output></td><td class="load"><span id="load-${task}"></span><div class="meter" aria-hidden="true"><span id="bar-${task}"></span></div></td><td id="state-${task}" class="state"></td>`;
      $('tasks').appendChild(row);
      $(`toggle-${task}`).addEventListener('change', event => {
        if (mode === 'sliders') { manual(task, event.target.checked ? 1 : 0); return; }
        const values = [...draft]; values[task - 1] = Number(event.target.checked); setDraft(values);
      });
      $(`count-${task}`).addEventListener('input', event => manual(task, Number(event.target.value)));
    }
    const borrow = T >= 5 ? 5 : T;
    $('borrow-demo').textContent = borrow > 1 ? `T1 + T${borrow}` : 'T1';
    $('borrow-demo').onclick = () => setDraft(Array.from({length: T}, (_, i) => Number(i === 0 || i === borrow - 1)));
    $('alternate-demo').onclick = () => setDraft(Array.from({length: T}, (_, i) => Number(i % 2 === 0)));
    $('all-demo').onclick = () => setDraft(Array(T).fill(1));
    $('none-demo').onclick = () => setDraft(Array(T).fill(0));
    fillSettings();
    const holders = active.map((on, i) => on ? 'T' + (i + 1) : null).filter(Boolean);
    $('event').textContent = `Current allocation: ${holders.join(', ') || 'no tasks'} active.`;
    $('status').textContent = modeStatus();
    render();
  }

  function readSettings() {
    const resources = Number($('set-resources').value);
    if (!Number.isInteger(resources) || resources < 1 || resources > UI_MAX_RESOURCES) {
      throw new Error(`Resources must be a whole number from 1 to ${UI_MAX_RESOURCES}.`);
    }
    const preferred = parseList($('set-preferred').value);
    const capacity = parseList($('set-capacity').value);
    return normalizeConfig({resources, preferred, capacity: capacity.length === 1 ? capacity[0] : capacity});
  }

  async function applyLayout(next) {
    $('settings-status').classList.remove('error');
    try { next = next ?? readSettings(); } catch (error) {
      $('settings-status').classList.add('error'); $('settings-status').textContent = error.message; return;
    }
    useLayout(next);
    // Start each new layout with T1 active, as the default page does.
    draft[0] = 1;
    if (await rebalance()) {
      index = frames.length - 1; changed = null; render();
      $('settings-status').textContent = 'Layout applied.';
      $('status').textContent = modeStatus();
    } else $('settings-status').textContent = '';
  }

  // Keep the preferred list in step with the counts while the user edits them.
  function respread() {
    const resources = Number($('set-resources').value), tasks = Number($('set-tasks').value);
    if (Number.isInteger(resources) && Number.isInteger(tasks) && tasks >= 1 && resources >= tasks) {
      $('set-preferred').value = spreadPreferred(resources, tasks).join(', ');
    }
  }
  $('set-tasks').addEventListener('change', respread);
  $('set-resources').addEventListener('change', () => {
    const resources = Number($('set-resources').value);
    if (Number($('set-tasks').value) > resources) $('set-tasks').value = resources;
    respread();
  });
  $('set-preferred').addEventListener('change', () => {
    try { $('set-tasks').value = parseList($('set-preferred').value).length; } catch { /* reported on apply */ }
  });
  $('spread').onclick = respread;
  $('default-layout').onclick = () => applyLayout(normalizeConfig(DEFAULT_CONFIG));
  $('apply-layout').onclick = () => applyLayout();
  $('settings-form').addEventListener('submit', event => { event.preventDefault(); applyLayout(); });

  $('ring-view').onclick = () => { view = 'ring'; $('ring-view').setAttribute('aria-pressed', 'true'); $('graph-view').setAttribute('aria-pressed', 'false'); draw(); };
  $('graph-view').onclick = () => { view = 'graph'; $('ring-view').setAttribute('aria-pressed', 'false'); $('graph-view').setAttribute('aria-pressed', 'true'); draw(); };
  $('apply').onclick = rebalance;
  $('next').onclick = () => seek(Math.min(index + 1, frames.length - 1));
  $('finish').onclick = () => seek(frames.length - 1);
  $('step').oninput = event => seek(event.target.value);
  $('play').onclick = () => {
    if (timer) { pause(); render(); return; }
    if (index === frames.length - 1) index = 0;
    // Long transitions play faster so they finish in a reasonable time.
    const delay = Math.max(40, Math.min(450, 12000 / frames.length));
    timer = setInterval(() => { index++; if (index >= frames.length - 1) { index = frames.length - 1; pause(); } render(); }, delay);
    render();
  };
  new ResizeObserver(draw).observe($('chart').parentElement);
  useLayout(bootstrap.config ?? DEFAULT_CONFIG, bootstrap.owners, bootstrap.active);
}
