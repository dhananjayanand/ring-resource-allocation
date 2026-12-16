# Resource allocation on a ring

An interactive allocation simulator with eight tasks, twelve exclusive resources,
mandatory preferred resources, and connected blocks on a ring.

![Connected resource blocks](docs/preview.png)

In **Sliders** mode (the default), each task has a slider for 1–12 resources and
changes apply immediately: activating a task takes its preferred resource from
whoever holds it, and each added resource is the clockwise neighbour of the
task's block, or the counterclockwise neighbour when the clockwise one is another
active task's preferred resource (rules in `docs/manual.mjs`, checked by
`node tests/verify_manual.mjs`). In **Rebalance** mode, toggle tasks, click **Rebalance**, and switch between the resource ring and the
bipartite assignment graph. Colored arcs connect neighboring resources owned by
the same task, including the R12–R1 connection. Play, step, or scrub through each
resource transfer. Every active task keeps its preferred resource and at least
one resource throughout rebalancing.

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

On Windows, activate the environment with `.venv\Scripts\activate`.
Keep `ring_visualization.html` beside `ring_allocation.py` for the Python-backed
interactive view. Keep that process running while using its local browser page.

## Allocation rules and objective

- Active tasks own their unique preferred resource and a connected ring block.
- Inactive tasks own no resources; their preferred resource can be borrowed.
- Each resource has at most one owner; each task has capacity twelve.
- Activity is an external input, so the optimizer cannot deactivate a task.
- Optimize utilization first, absolute load imbalance second, and changes from
  previous to final ownership third.
- The conservative transition schedule temporarily releases extras while
  retaining service for active tasks; it does not minimize transient transfers.
- Arrival becomes active in the same step that assigns its preferred resource.

The full mathematical model is in [formulation.md](formulation.md).

## Browser solver and verification

The browser uses **exact enumeration specialized to this twelve-resource ring**,
not a JavaScript imitation of CVXPY or a heuristic. With one active task it owns
the entire ring. With multiple active tasks, each gap between consecutive active
preferred resources contains exactly one ownership boundary. Enumerating the
possible boundary positions therefore covers every full-utilization feasible
allocation. Score these candidates with the same fairness and ownership-change
priorities as the MILP. Full utilization is always feasible when any task is
active, because preferred resources are distinct and all assignment edges exist.

The browser uses integer-scaled fairness scores to avoid floating-point ties and
a deterministic final tie-break. Equally optimal allocations may differ from
HiGHS's arbitrary tie-break. This specialized solver is valid for the fixed
ring, capacity, eligibility, and preferred-resource assumptions above. If those
assumptions change, update both solvers and their verification.

Run the browser's allocation and intermediate-state checks with Node.js 18+:

```sh
node tests/verify_browser.mjs
```

With the Python dependencies installed, cross-check browser results against
CVXPY for all 256 activity combinations and additional partial-allocation cases:

```sh
python tests/compare_cvxpy.py
```

No analytics, external requests, third-party scripts, or visitor data storage are
used by the browser version.
