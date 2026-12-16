# Resource allocation on a ring

An interactive allocation simulator for tasks sharing exclusive resources on a
ring, with mandatory preferred resources and connected blocks. The default layout
has eight tasks and twelve resources; the resource count, task count, preferred
resources and per-task capacity are all configurable.

![Connected resource blocks](docs/preview.png)

In **Sliders** mode (the default), each task has a slider from 1 resource up to its capacity, and
changes apply immediately: activating a task takes its preferred resource from
whoever holds it, and each added resource is the clockwise neighbour of the
task's block, or the counterclockwise neighbour when the clockwise one is another
active task's preferred resource (rules in `docs/manual.mjs`, checked by
`node tests/verify_manual.mjs`). In **Rebalance** mode, toggle tasks, click **Rebalance**, and switch between the resource ring and the
bipartite assignment graph. Colored arcs connect neighboring resources owned by
the same task, including the R12–R1 connection. Play, step, or scrub through each
resource transfer. Every active task keeps its preferred resource and at least
one resource throughout rebalancing.

Open **Layout** to change the ring: set the resource and task counts, list each
task's preferred resource (T1 first), and give one capacity for every task or a
comma-separated capacity per task. **Spread preferred evenly** fills in evenly
spaced preferred resources. **Apply layout** restarts the simulation with T1
active. The page accepts up to 200 resources; larger rings are drawn as dots.

## Share a live page with GitHub Pages

The `docs/` directory is a complete static website. It runs entirely in each
visitor's browser, with no account, Python installation, backend, or API key.
Visitors explore independent simulations; their selections are not shared.

After uploading this repository to your personal GitHub account:

1. Open the repository's **Settings → Pages**.
2. Under **Build and deployment**, select **Deploy from a branch**.
3. Select the **main** branch and **/docs** folder, then save.
4. Wait for GitHub's Pages deployment to finish and use the published link.

See [GitHub's publishing-source instructions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
The public page can be shared with anyone; a public repository also exposes its
source code. No personal account information is included in this project.

## Run the browser version locally

```sh
python -m http.server 8000 --directory docs
```

Open <http://localhost:8000>. The small static server only serves files; every
allocation and animation runs in the browser. Serve through HTTP instead of
opening `index.html` as a file because the page imports a JavaScript module.

## Run the original CVXPY model

Use Python 3.10 or newer:

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python ring_allocation.py
python ring_allocation.py --verify
python ring_allocation.py --visualize
```

Every command accepts a layout. `--preferred` lists 1-based preferred resources,
one per task, and sets the task count. `--capacity` is one value for every task
or one value per task, and defaults to the resource count:

```sh
python ring_allocation.py --resources 16 --preferred 1,3,5,9,11,13 --capacity 4
python ring_allocation.py --resources 16 --preferred 1,3,5,9,11,13 --capacity 4 --verify
python ring_allocation.py --resources 24 --preferred 1,7,13,19 --visualize
```

On Windows, activate the environment with `.venv\Scripts\activate`.
Keep `ring_visualization.html` beside `ring_allocation.py` for the Python-backed
interactive view. Keep that process running while using its local browser page.

## Allocation rules and objective

- Active tasks own their unique preferred resource and a connected ring block.
- Inactive tasks own no resources; their preferred resource can be borrowed.
- Each resource has at most one owner; each task has a capacity (twelve by
  default, the whole ring). Capacities below the ring size can leave resources free.
- Activity is an external input, so the optimizer cannot deactivate a task.
- Optimize utilization first, absolute load imbalance second, and changes from
  previous to final ownership third.
- The conservative transition schedule temporarily releases extras while
  retaining service for active tasks; it does not minimize transient transfers.
- Arrival becomes active in the same step that assigns its preferred resource.

The full mathematical model is in [formulation.md](formulation.md).

## Browser solver and verification

The browser uses an **exact dynamic program** for any layout, not a JavaScript
imitation of CVXPY or a heuristic. Active preferred resources are always held by
their tasks, so two tasks can only meet in the gap between neighboring active
preferred resources: the left task grows clockwise into the gap, the right task
grows counterclockwise, and anything between them stays free. Every objective
term depends either on one task's final load (utilization and imbalance) or on
one resource's owner (ownership changes). The solver walks the ring one resource
at a time through a layered state graph that records who owns the resource and
how large that owner's block is so far, and finds the exact lexicographic
optimum with the MILP's priorities.

Work grows with the ring size times the square of the gap sizes, not with the
number of possible allocations. A 120-resource, 40-task layout rebalances in
about 0.2 seconds in a browser, including playback frames. The slowest layouts
are large rings with only two or three active tasks, where each gap is huge: 300
resources with two active tasks take about 1.5 seconds.

Scores use integer-scaled fairness to avoid floating-point ties. Among equally
good allocations the browser returns the lexicographically smallest owner list,
the same choice the earlier enumeration solver made for the default layout.
CVXPY's HiGHS tie-break is arbitrary, so equally optimal allocations may differ
between the two pages; their scores always match.

Run the browser's allocation and intermediate-state checks with Node.js 18+:

```sh
node tests/verify_browser.mjs
```

This checks the dynamic program against a brute-force search
(`tests/reference_allocation.mjs`) on every default-layout case and on about
2,000 random small layouts, and checks safe transitions on larger random layouts.

With the Python dependencies installed, cross-check browser results against
CVXPY for all 256 activity combinations, additional partial-allocation cases, and
64 random layouts with other counts and capacities:

```sh
python tests/compare_cvxpy.py
```

No analytics, external requests, third-party scripts, or visitor data storage are
used by the browser version.
