# Bipartite allocation with connected blocks on a resource ring

This example has eight tasks and twelve exclusive resources by default. Any
resource count, any set of distinct preferred resources (one per task) and any
positive per-task capacities can be used instead; the model below is written
for the default, and each 8, 12 and capacity 12 becomes the configured value. Assignment edges
form a complete bipartite graph between tasks and resources; a separate graph
over resources is the ring R1–R2–…–R12–R1. Every task can use every resource.
Additional eligibility restrictions would require deleting assignment edges and
could make some activation combinations infeasible.

Task activity is an input, not an optimization choice. An active task must own
its preferred resource and at least one resource overall. Inactive tasks own
nothing. The preferred resources are unique but can be borrowed while their
task is inactive:

| Task | Preferred resource |
|---|---|
| T1 | R1 |
| T2 | R2 |
| T3 | R4 |
| T4 | R5 |
| T5 | R7 |
| T6 | R8 |
| T7 | R10 |
| T8 | R11 |

Each task has capacity 12 by default. Since only twelve resources exist, this
upper bound also follows from resource exclusivity; it is retained explicitly in
the model. With a capacity c_i below the ring size, the constraint
n_i <= c_i a_i can leave resources free, and utilization U may stay below the
resource count.
One resource per active task is always feasible under these assumptions because
the eight preferred resources are distinct. Activity never needs to be rejected
for lack of a feasible final allocation.

## MILP

For tasks i=1,…,8 and resources r=1,…,12, let:

- a_i be the given 0/1 activity indicator.
- p_i be the given preferred resource.
- x_ir be a binary assignment variable.
- n_i = sum_r x_ir be task i's load.
- U = sum_i n_i be total utilization.
- s_ir >= 0 be continuous auxiliaries marking starts of assigned ring blocks.
- b_i >= 0 be continuous absolute load imbalance auxiliaries.
- m_r in [0,1] be continuous indicators of changed resource ownership.
- x_old be the given previous allocation.

The feasibility constraints are:

$$\sum_i x_{ir}\leq1\quad\forall r,$$

$$a_i\leq n_i\leq c_ia_i\quad\forall i,\qquad c_i=12\text{ by default},$$

$$x_{i,p_i}=a_i\quad\forall i.$$

For connectivity, take resource 12 as the predecessor of resource 1:

$$x_{i,0}:=x_{i,12},\qquad s_{ir}\geq x_{ir}-x_{i,r-1},$$

$$s_{ir}\geq0,\qquad\sum_r s_{ir}\leq a_i.$$

A transition from 0 to 1 when scanning the ring starts an assigned block.
Allowing at most one such start permits a single connected circular arc.
Owning the entire ring has zero starts and is also connected. Empty allocations
are allowed only for inactive tasks, because active tasks must own their root.
This connectivity constraint is stronger than merely requiring each assigned
resource to have an assigned neighbor, which would allow disconnected blocks.

When k = sum_i a_i > 0, define the mean active load q = U/k. For active tasks:

$$b_i\geq n_i-q,\qquad b_i\geq q-n_i.$$

For inactive tasks set b_i=0. Since k is known before solving, q is an affine
expression, so all constraints remain linear. When k=0, return the all-zero
allocation directly.

For every task and resource:

$$m_r\geq x_{ir}-x^{old}_{ir},\qquad
m_r\geq x^{old}_{ir}-x_{ir},\qquad0\leq m_r\leq1.$$

Minimizing sum_r m_r counts each changed resource owner once, including changes
between unassigned and assigned. It does not count a transfer twice.

The example adds the following policy because the requested allocation rules
do not themselves specify an objective. Solve three times, fixing each previous
optimum before proceeding:

1. Maximize U to use as many resources as possible.
2. Minimize sum_i b_i to balance active task loads as evenly as topology allows.
3. Minimize sum_r m_r to reduce changes from previous to final ownership.

The code fixes the first optimum exactly and allows a 1e-6 numerical tolerance
on the second. Continuous auxiliaries alongside binary assignments make this a
MILP. The underlying allocation can also be modeled as an ILP.

## Incremental assignment and activation

The MILP specifies a valid final allocation. Every connected block containing
its preferred resource can be constructed by assigning that preferred resource
first, then adding only resources adjacent to the current block. Assigning the
first resource is the seed operation; adjacency applies to subsequent additions.

The runnable example includes an explicit conservative transition planner:

1. Shrink each old task's block to its preferred resource by reversing a legal
   growth order. Every intermediate block remains connected and nonempty.
2. Deactivate departing tasks and release their preferred resources in the same
   event.
3. Assign each arriving task its preferred resource and mark it active in the
   same event. At this point those resources are free because all surviving
   tasks hold only their distinct preferred resources.
4. Grow every new block one neighboring resource at a time. Final blocks are
   disjoint, so resources needed for growth cannot be occupied by another task.

Every intermediate state is validated for exclusivity, connectivity, capacity,
and service for active tasks. An activation request is pending until its first
resource can be assigned; the task becomes active in that assignment event.
This guarantees service from committed activation onward. If an external system
marks tasks active before any reassignment can occur, it must supply an atomic
activation/assignment operation or reserve resources in advance.

The transition planner temporarily releases extra resources, so utilization may
fall during rebalancing. Its purpose is to establish a legal sequential schedule;
it does not minimize physical transfers or transition duration. The MILP's
movement objective compares the old and final allocations only.

## Running the example

```sh
python -m pip install cvxpy highspy
python ring_allocation.py
python ring_allocation.py --verify
python ring_allocation.py --json allocation_results.json
python ring_allocation.py --visualize
python ring_allocation.py --resources 16 --preferred 1,3,5,9,11,13 --capacity 4
```

CVXPY models binary variables with `boolean=True` and supports mixed-integer
solvers including HiGHS:
[CVXPY mixed-integer documentation](https://www.cvxpy.org/tutorial/constraints/index.html#mixed-integer-programs).

Verified with Python 3.12, CVXPY 1.9.3, and HiGHS Python package 1.15.1.
The verification checks all 4,096 possible ring subsets for equivalence between
the connectivity formula and graph traversal, 30 allocation states, 592 legal
transition events, and a borrowed preferred resource being reclaimed.

## Observed example

One optimal sequence produced the following owners. Other equivalent optima may
be returned by another solver version.

| Active tasks | R1 | R2 | R3 | R4 | R5 | R6 | R7 | R8 | R9 | R10 | R11 | R12 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| T1 | T1 | T1 | T1 | T1 | T1 | T1 | T1 | T1 | T1 | T1 | T1 | T1 |
| T1,T5 | T1 | T5 | T5 | T5 | T5 | T5 | T5 | T1 | T1 | T1 | T1 | T1 |
| T1,T3,T5 | T1 | T3 | T3 | T3 | T3 | T5 | T5 | T5 | T5 | T1 | T1 | T1 |
| All eight | T1 | T2 | T3 | T3 | T4 | T5 | T5 | T6 | T6 | T7 | T8 | T1 |
| T1,T3,T4,T5,T7,T8 | T1 | T1 | T3 | T3 | T4 | T4 | T5 | T5 | T7 | T7 | T8 | T8 |

For example, after T5 activates, its legal growth sequence is
R7 → R6 → R5 → R4 → R3 → R2. T1's block grows around the ring in the other
direction: R1 → R12 → R11 → R10 → R9 → R8.

Files: `ring_allocation.py` contains the model, transition planner, demo, and
verification. Run `python ring_allocation.py --json allocation_results.json` to
save the demo allocations and individual transition events; that output is not
committed.

## Interactive visualization

Keep `ring_allocation.py`, `ring_visualization.html` and the `docs/` folder
together (the page shares `docs/simulator.mjs` with the static version), then
run `python ring_allocation.py --visualize`. This opens a local browser view;
keep the Python process running. Use `--no-browser` to print the address without
opening a browser, and `--port 8765` to choose a particular port.

Select requested tasks and click **Rebalance**. Each request invokes the same
three-stage CVXPY/HiGHS model using the currently displayed allocation as the
previous state. The view provides a resource ring, a bipartite assignment graph,
current loads, preferred resources, and committed versus pending task activity.
Use **Play**, **Next step**, the step slider, or **Finish** to inspect the verified
incremental transition. A star marks a preferred resource held by its own task.
The presets select T1 and T5, all active, or all inactive; they are applied by
clicking **Rebalance**. Initial state: T1 active and all twelve resources assigned.
The **Layout** panel changes the resource count, preferred resources and
capacities; each rebalance request then carries the layout to the server.

During playback, active tasks retain at least their preferred resource. A newly
requested task is shown as pending until its preferred resource is assigned in
the activation event. Moving the slider revisits the recorded states; it does
not recompute or physically allocate resources in an external system.
