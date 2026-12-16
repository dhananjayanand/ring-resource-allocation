"""MILP allocation: tasks sharing exclusive resources arranged in a ring.

The default layout has 8 tasks and 12 resources. Change it with --resources,
--preferred and --capacity, for example:
    python ring_allocation.py --resources 16 --preferred 1,3,5,9,11,13 --capacity 6

Install: python -m pip install cvxpy highspy
Run:     python ring_allocation.py
Verify:  python ring_allocation.py --verify
Explore: python ring_allocation.py --visualize

An active task owns its unique preferred resource and a connected ring block.
Inactive tasks own nothing; their preferred resources may be borrowed.
The solver chooses the final allocation. A conservative transition planner
then implements it through adjacent growth while keeping active tasks served.
"""

import argparse
from dataclasses import dataclass
import json
from pathlib import Path

import cvxpy as cp
import numpy as np

MAX_RESOURCES = 1000


@dataclass(frozen=True)
class RingConfig:
    """Ring layout. preferred holds 1-based resources, one per task.

    capacity is one positive integer for every task or one value per task.
    Internally preferred_index is zero-based and capacities is a per-task array.
    """
    resources: int = 12
    preferred: tuple = (1, 2, 4, 5, 7, 8, 10, 11)
    capacity: object = 12

    def __post_init__(self):
        if not isinstance(self.resources, (int, np.integer)) or not 1 <= self.resources <= MAX_RESOURCES:
            raise ValueError(f"Resource count must be an integer from 1 to {MAX_RESOURCES}.")
        preferred = tuple(int(r) for r in self.preferred)
        if not 1 <= len(preferred) <= self.resources:
            raise ValueError("Task count must be from 1 to the resource count.")
        if any(not 1 <= r <= self.resources for r in preferred):
            raise ValueError(f"Preferred resources must be integers from 1 to {self.resources}.")
        if len(set(preferred)) != len(preferred):
            raise ValueError("Preferred resources must be distinct.")
        capacity = self.capacity
        if np.ndim(capacity) == 0:
            capacity = (int(capacity),) * len(preferred)
        capacity = tuple(int(c) for c in capacity)
        if len(capacity) != len(preferred) or any(c < 1 for c in capacity):
            raise ValueError("Capacity must be one positive integer or one per task.")
        object.__setattr__(self, "resources", int(self.resources))
        object.__setattr__(self, "preferred", preferred)
        object.__setattr__(self, "capacity", capacity)

    @property
    def tasks(self):
        return len(self.preferred)

    @property
    def preferred_index(self):
        return np.array(self.preferred) - 1

    @property
    def capacities(self):
        return np.array(self.capacity)

    def to_json(self):
        return {"resources": self.resources, "preferred": list(self.preferred),
                "capacity": list(self.capacity)}

    @classmethod
    def from_json(cls, data):
        return cls(int(data["resources"]), tuple(data["preferred"]), data["capacity"])


DEFAULT_CONFIG = RingConfig()
# Default layout, zero-based: T1->R1, T2->R2, T3->R4, T4->R5,
# T5->R7, T6->R8, T7->R10, T8->R11.
TASKS, RESOURCES, CAPACITY = DEFAULT_CONFIG.tasks, DEFAULT_CONFIG.resources, 12
PREFERRED = DEFAULT_CONFIG.preferred_index


def neighbors(resource, config=DEFAULT_CONFIG):
    return ((resource - 1) % config.resources, (resource + 1) % config.resources)


def growth_order(resources, root, config=DEFAULT_CONFIG):
    """Start at root; each later resource neighbors the block already built.

    The block grows as one arc, so the only candidates are the resources just
    beyond either end; the smaller index is taken first.
    """
    remaining = set(map(int, resources))
    root = int(root)
    if root not in remaining:
        raise ValueError("The preferred resource must belong to the block.")
    order, low, high = [root], root, root
    while len(order) < len(remaining):
        before, after = (low - 1) % config.resources, (high + 1) % config.resources
        candidates = [r for r in (before, after) if r in remaining]
        if not candidates:
            raise ValueError("Disconnected resource block.")
        resource = min(candidates)
        order.append(resource)
        if resource == before:
            low = before
        else:
            high = after
    return order


def validate(allocation, active, config=DEFAULT_CONFIG):
    assert allocation.shape == (config.tasks, config.resources)
    assert np.all((allocation == 0) | (allocation == 1))
    assert np.all(allocation.sum(axis=0) <= 1), "A resource has multiple owners."
    for task in range(config.tasks):
        block = np.flatnonzero(allocation[task])
        if active[task]:
            assert 1 <= len(block) <= config.capacity[task]
            growth_order(block, int(config.preferred_index[task]), config)
        else:
            assert len(block) == 0


def solve_allocation(active, previous=None, config=DEFAULT_CONFIG):
    tasks, resources = config.tasks, config.resources
    preferred, capacity = config.preferred_index, config.capacities
    active = np.asarray(active, dtype=int)
    if active.shape != (tasks,) or not np.all((active == 0) | (active == 1)):
        raise ValueError(f"active must contain {tasks} values of 0 or 1.")
    if previous is None:
        previous = np.zeros((tasks, resources), dtype=int)
    previous = np.asarray(previous, dtype=int)
    if previous.shape != (tasks, resources) or not np.all((previous == 0) | (previous == 1)):
        raise ValueError(f"previous must be a {tasks}-by-{resources} binary matrix.")
    if not active.any():
        return np.zeros((tasks, resources), dtype=int)

    x = cp.Variable((tasks, resources), boolean=True)
    starts = cp.Variable((tasks, resources), nonneg=True)
    imbalance = cp.Variable(tasks, nonneg=True)
    changed = cp.Variable(resources, nonneg=True)
    loads = cp.sum(x, axis=1)
    used = cp.sum(x)
    average = used / int(active.sum())

    # Wraparound predecessor: R1's predecessor is the last resource.
    predecessor = cp.hstack([x[:, -1:], x[:, :-1]])
    constraints = [
        cp.sum(x, axis=0) <= 1,
        loads >= active,
        loads <= cp.multiply(capacity, active),
        starts >= x - predecessor,
        cp.sum(starts, axis=1) <= active,
        changed <= 1,
    ]
    for task in range(tasks):
        constraints += [
            x[task, preferred[task]] == active[task],
            changed >= x[task, :] - previous[task, :],
            changed >= previous[task, :] - x[task, :],
        ]
        if active[task]:
            constraints += [
                imbalance[task] >= loads[task] - average,
                imbalance[task] >= average - loads[task],
            ]
        else:
            constraints.append(imbalance[task] == 0)

    def optimize(objective):
        problem = cp.Problem(objective, constraints)
        problem.solve(solver=cp.HIGHS)
        if problem.status != cp.OPTIMAL:
            raise RuntimeError(f"Allocation solve failed: {problem.status}")
        return problem

    # Exact priorities: utilization, fair load distribution, fewer changed owners.
    optimize(cp.Maximize(used))
    best_used = int(round(float(used.value)))
    constraints.append(used == best_used)
    optimize(cp.Minimize(cp.sum(imbalance)))
    best_imbalance = float(np.sum(imbalance.value))
    constraints.append(cp.sum(imbalance) <= best_imbalance + 1e-6)
    optimize(cp.Minimize(cp.sum(changed)))

    result = np.rint(x.value).astype(int)
    validate(result, active, config)
    return result


def safe_transition(previous, old_active, target, new_active, config=DEFAULT_CONFIG):
    """Return a verified sequence that never leaves an active task empty.

    Shrink old blocks to their preferred resources, deactivate departing tasks,
    seed newly arriving tasks, then grow the new blocks one neighbor at a time.
    Activation and assignment of the first resource occur in the same event.
    This deliberately simple planner minimizes neither transient moves nor time.
    The MILP's movement objective concerns previous versus final ownership only.
    """
    current = previous.copy()
    active = np.asarray(old_active, dtype=int).copy()
    new_active = np.asarray(new_active, dtype=int)
    preferred = config.preferred_index
    validate(current, active, config)
    validate(target, new_active, config)
    events = []

    def record(operation, task, resource):
        validate(current, active, config)
        events.append({"operation": operation, "task": task + 1, "resource": resource + 1})

    for task in np.flatnonzero(active):
        order = growth_order(np.flatnonzero(current[task]), int(preferred[task]), config)
        # Reverse a legal growth order: every intermediate block stays connected.
        for resource in reversed(order[1:]):
            current[task, resource] = 0
            record("release", int(task), int(resource))

    for task in np.flatnonzero(active & (1 - new_active)):
        resource = int(preferred[task])
        current[task, resource] = 0
        active[task] = 0
        record("deactivate_and_release", int(task), resource)

    for task in np.flatnonzero(new_active & (1 - active)):
        resource = int(preferred[task])
        assert current[:, resource].sum() == 0
        current[task, resource] = 1
        active[task] = 1
        record("activate_and_assign", int(task), resource)

    for task in np.flatnonzero(new_active):
        order = growth_order(np.flatnonzero(target[task]), int(preferred[task]), config)
        for resource in order[1:]:
            assert current[:, resource].sum() == 0
            assert any(current[task, n] for n in neighbors(resource, config))
            current[task, resource] = 1
            record("assign_adjacent", int(task), int(resource))

    assert np.array_equal(current, target)
    assert np.array_equal(active, new_active)
    return events


def owners(allocation):
    return [int(np.argmax(allocation[:, r])) + 1 if allocation[:, r].any() else 0
            for r in range(allocation.shape[1])]


def scenarios(config):
    if config == DEFAULT_CONFIG:
        return [
            ("Only T1 active", [1]),
            ("T5 activates; T1 currently owns T5's preferred R7", [1, 5]),
            ("T3 activates; its preferred R4 must be reclaimed", [1, 3, 5]),
            ("All eight tasks activate", list(range(1, 9))),
            ("T2 and T6 deactivate", [1, 3, 4, 5, 7, 8]),
            ("All tasks deactivate", []),
        ]
    every = list(range(1, config.tasks + 1))
    return [
        ("Only T1 active", [1]),
        ("Every other task active", every[::2]),
        (f"All {config.tasks} tasks active", every),
        ("Every third task deactivates", [t for t in every if t % 3]),
        ("All tasks deactivate", []),
    ]


def demo(config=DEFAULT_CONFIG):
    tasks, resources = config.tasks, config.resources
    previous = np.zeros((tasks, resources), dtype=int)
    old_active = np.zeros(tasks, dtype=int)
    results = []
    for label, task_ids in scenarios(config):
        active = np.zeros(tasks, dtype=int)
        active[np.asarray(task_ids, dtype=int) - 1] = 1
        allocation = solve_allocation(active, previous, config)
        events = safe_transition(previous, old_active, allocation, active, config)
        width = len(str(max(resources, tasks)))
        print(label)
        print("Resources:", " ".join(f"R{r+1:0{width}d}" for r in range(resources)))
        print("Owners:   ", " ".join(f"T{t:<{width}d}" if t else "-" * (width + 1) for t in owners(allocation)))
        print("Loads:    ", allocation.sum(axis=1).tolist())
        print("Changed resource owners:", sum(a != b for a, b in zip(owners(previous), owners(allocation))))
        for task in np.flatnonzero(active):
            order = growth_order(np.flatnonzero(allocation[task]), int(config.preferred_index[task]), config)
            print(f"  T{task+1} growth:", " -> ".join(f"R{r+1}" for r in order))
        print()
        results.append({"scenario": label, "active_tasks": task_ids,
                        "owners": owners(allocation), "loads": allocation.sum(axis=1).tolist(),
                        "allocation": allocation.tolist(), "transition": events})
        previous, old_active = allocation, active
    return results


def verify(config=DEFAULT_CONFIG):
    tasks, resources, preferred = config.tasks, config.resources, config.preferred_index
    # Exhaustively check the ring connectivity constraint against a graph traversal.
    subsets = 0
    if resources <= 16:
        for mask in range(1 << resources):
            row = np.array([(mask >> r) & 1 for r in range(resources)])
            formulation_connected = np.count_nonzero(row > np.roll(row, 1)) <= 1
            graph_connected = True
            if row.any():
                try:
                    growth_order(np.flatnonzero(row), int(np.flatnonzero(row)[0]), config)
                except ValueError:
                    graph_connected = False
            assert formulation_connected == graph_connected
        subsets = 1 << resources

    rng = np.random.default_rng(7)
    states = [np.zeros(tasks, dtype=int), *np.eye(tasks, dtype=int),
              np.ones(tasks, dtype=int)]
    states += [rng.integers(0, 2, tasks) for _ in range(20)]
    previous = np.zeros((tasks, resources), dtype=int)
    old_active = np.zeros(tasks, dtype=int)
    operations = 0
    for active in states:
        allocation = solve_allocation(active, previous, config)
        # With capacity for the whole ring, every resource is used.
        if np.all(config.capacities >= resources):
            assert allocation.sum() == (resources if active.any() else 0)
        frames = transition_frames(previous, old_active, allocation, active, config)
        operations += len(frames) - 1
        assert frames[-1]["owners"] == owners(allocation)
        assert frames[-1]["active"] == active.tolist()
        previous, old_active = allocation, active

    reclamation = ""
    if config == DEFAULT_CONFIG:
        # Borrow and reclaim: T1 initially owns every resource, including T5's root.
        first = np.zeros(tasks, dtype=int)
        first[0] = 1
        before = solve_allocation(first, config=config)
        second = first.copy()
        second[4] = 1
        after = solve_allocation(second, before, config)
        assert before[0, preferred[4]] == 1
        assert after[4, preferred[4]] == 1 and after[0, preferred[4]] == 0
        assert np.array_equal(after.sum(axis=1)[[0, 4]], [6, 6])
        reclamation = ", and preferred-resource reclamation"
    checked = f"all {subsets} ring subsets, " if subsets else ""
    print(f"Verified {checked}{len(states)} allocation states, "
          f"{operations} transition events{reclamation} "
          f"({tasks} tasks, {resources} resources).")


def transition_frames(previous, old_active, target, new_active, config=DEFAULT_CONFIG):
    """Expand validated transition events into snapshots for interactive playback."""
    events = safe_transition(previous, old_active, target, new_active, config)
    current = previous.copy()
    active = np.asarray(old_active, dtype=int).copy()
    frames = [{"owners": owners(current), "active": active.tolist(), "event": None}]
    for event in events:
        task, resource = event["task"] - 1, event["resource"] - 1
        operation = event["operation"]
        if operation in ("release", "deactivate_and_release"):
            current[task, resource] = 0
        else:
            current[task, resource] = 1
        if operation == "deactivate_and_release":
            active[task] = 0
        elif operation == "activate_and_assign":
            active[task] = 1
        validate(current, active, config)
        frames.append({"owners": owners(current), "active": active.tolist(), "event": event})
    assert np.array_equal(current, target)
    assert np.array_equal(active, new_active)
    return frames


def serve_visualization(port=0, open_browser=True, initial_state=None, config=DEFAULT_CONFIG):
    """Serve the interactive view on localhost, using CVXPY for every rebalance.

    The page may change the layout; each request then carries its own config.
    """
    from http.server import BaseHTTPRequestHandler, HTTPServer
    import webbrowser

    root = Path(__file__).resolve().parent
    html_path = root / "ring_visualization.html"
    # The page shares its interface code with the static browser version.
    script = "text/javascript; charset=utf-8"
    assets = {"/docs/simulator.mjs": ("docs/simulator.mjs", script),
              "/docs/allocation.mjs": ("docs/allocation.mjs", script),
              "/docs/simulator.css": ("docs/simulator.css", "text/css; charset=utf-8")}
    if initial_state is None:
        initial_active = np.zeros(config.tasks, dtype=int)
        initial_active[0] = 1
        initial = solve_allocation(initial_active, config=config)
    else:
        initial_active = np.asarray(initial_state["active"], dtype=int)
        initial_owners = np.asarray(initial_state["owners"], dtype=int)
        initial = np.array([initial_owners == task + 1 for task in range(config.tasks)], dtype=int)
        validate(initial, initial_active, config)
    bootstrap = json.dumps({"config": config.to_json(),
                            "owners": owners(initial), "active": initial_active.tolist()})

    class Handler(BaseHTTPRequestHandler):
        def respond(self, status, content, content_type):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(content)

        def do_GET(self):
            path = self.path.split("?")[0]
            if path in ("/", "/ring_visualization.html"):
                html = html_path.read_text().replace("/*BOOTSTRAP*/ null", bootstrap).encode()
                self.respond(200, html, "text/html; charset=utf-8")
            elif path in assets:
                name, content_type = assets[path]
                self.respond(200, (root / name).read_bytes(), content_type)
            else:
                self.respond(404, b"Not found", "text/plain")

        def do_POST(self):
            if self.path != "/api/rebalance":
                self.respond(404, b"Not found", "text/plain")
                return
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 8 << 20:
                    raise ValueError("Invalid request size.")
                data = json.loads(self.rfile.read(length))
                layout = RingConfig.from_json(data["config"]) if "config" in data else config
                previous = np.asarray(data["previous"])
                old_active = np.asarray(data["old_active"])
                active = np.asarray(data["active"])
                for name, vector in (("old_active", old_active), ("active", active)):
                    if vector.shape != (layout.tasks,) or not np.all((vector == 0) | (vector == 1)):
                        raise ValueError(f"{name} must contain {layout.tasks} values of 0 or 1.")
                if previous.shape != (layout.tasks, layout.resources):
                    raise ValueError(f"previous must be a {layout.tasks}-by-{layout.resources} matrix.")
                validate(previous, old_active, layout)
                target = solve_allocation(active, previous, layout)
                frames = transition_frames(previous, old_active, target, active, layout)
                result = {"frames": frames, "allocation": target.tolist(),
                          "changed": sum(a != b for a, b in zip(owners(previous), owners(target)))}
                self.respond(200, json.dumps(result).encode(), "application/json")
            except Exception as error:
                self.respond(400, json.dumps({"error": str(error) or "Invalid allocation."}).encode(),
                             "application/json")

        def log_message(self, *_args):
            pass

    server = HTTPServer(("127.0.0.1", port), Handler)
    url = f"http://127.0.0.1:{server.server_port}/"
    print(f"Interactive allocation: {url}", flush=True)
    print("Keep this process running; press Ctrl+C to stop.", flush=True)
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def parse_config(args):
    preferred = DEFAULT_CONFIG.preferred
    if args.preferred:
        preferred = tuple(int(value) for value in args.preferred.split(","))
    elif args.resources is not None and args.resources != DEFAULT_CONFIG.resources:
        raise SystemExit("--preferred is required when --resources changes.")
    capacity = args.resources or DEFAULT_CONFIG.resources
    if args.capacity:
        values = [int(value) for value in args.capacity.split(",")]
        capacity = values[0] if len(values) == 1 else tuple(values)
    try:
        return RingConfig(args.resources or DEFAULT_CONFIG.resources, preferred, capacity)
    except ValueError as error:
        raise SystemExit(str(error))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--json", type=Path, help="Save demo allocations and transition events.")
    parser.add_argument("--visualize", action="store_true", help="Open an interactive resource allocation view.")
    parser.add_argument("--port", type=int, default=0, help="Visualization port; 0 chooses a free port.")
    parser.add_argument("--no-browser", action="store_true", help="Print the visualization URL without opening it.")
    parser.add_argument("--resources", type=int, help="Resource count (default 12).")
    parser.add_argument("--preferred", help="Comma-separated 1-based preferred resource per task "
                        "(default 1,2,4,5,7,8,10,11); the task count is its length.")
    parser.add_argument("--capacity", help="Per-task capacity: one value, or one per task "
                        "(default: the resource count).")
    args = parser.parse_args()
    config = parse_config(args)
    if args.visualize:
        serve_visualization(args.port, not args.no_browser, config=config)
    elif args.verify:
        verify(config)
    else:
        results = demo(config)
        if args.json:
            args.json.write_text(json.dumps(results, indent=2) + "\n")
