"""MILP allocation: 8 tasks, 12 exclusive resources arranged in a ring.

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
import json
from pathlib import Path

import cvxpy as cp
import numpy as np

TASKS, RESOURCES, CAPACITY = 8, 12, 12
# Zero-based internally: T1->R1, T2->R2, T3->R4, T4->R5,
# T5->R7, T6->R8, T7->R10, T8->R11.
PREFERRED = np.array([0, 1, 3, 4, 6, 7, 9, 10])


def neighbors(resource):
    return ((resource - 1) % RESOURCES, (resource + 1) % RESOURCES)


def growth_order(resources, root):
    """Start at root; each later resource neighbors the block already built."""
    remaining = set(map(int, resources))
    if root not in remaining:
        raise ValueError("The preferred resource must belong to the block.")
    order, built = [int(root)], {int(root)}
    remaining.remove(int(root))
    while remaining:
        candidates = sorted(r for r in remaining if any(n in built for n in neighbors(r)))
        if not candidates:
            raise ValueError("Disconnected resource block.")
        resource = candidates[0]
        order.append(resource)
        built.add(resource)
        remaining.remove(resource)
    return order


def validate(allocation, active):
    assert allocation.shape == (TASKS, RESOURCES)
    assert np.all((allocation == 0) | (allocation == 1))
    assert np.all(allocation.sum(axis=0) <= 1), "A resource has multiple owners."
    for task in range(TASKS):
        block = np.flatnonzero(allocation[task])
        if active[task]:
            assert 1 <= len(block) <= CAPACITY
            growth_order(block, int(PREFERRED[task]))
        else:
            assert len(block) == 0


def solve_allocation(active, previous=None):
    active = np.asarray(active, dtype=int)
    if active.shape != (TASKS,) or not np.all((active == 0) | (active == 1)):
        raise ValueError("active must contain eight 0/1 values.")
    if previous is None:
        previous = np.zeros((TASKS, RESOURCES), dtype=int)
    previous = np.asarray(previous, dtype=int)
    if previous.shape != (TASKS, RESOURCES) or not np.all((previous == 0) | (previous == 1)):
        raise ValueError("previous must be an 8-by-12 binary matrix.")
    if not active.any():
        return np.zeros((TASKS, RESOURCES), dtype=int)

    x = cp.Variable((TASKS, RESOURCES), boolean=True)
    starts = cp.Variable((TASKS, RESOURCES), nonneg=True)
    imbalance = cp.Variable(TASKS, nonneg=True)
    changed = cp.Variable(RESOURCES, nonneg=True)
    loads = cp.sum(x, axis=1)
    used = cp.sum(x)
    average = used / int(active.sum())

    # Wraparound predecessor: R1's predecessor is R12.
    predecessor = cp.hstack([x[:, -1:], x[:, :-1]])
    constraints = [
        cp.sum(x, axis=0) <= 1,
        loads >= active,
        loads <= CAPACITY * active,
        starts >= x - predecessor,
        cp.sum(starts, axis=1) <= active,
        changed <= 1,
    ]
    for task in range(TASKS):
        constraints += [
            x[task, PREFERRED[task]] == active[task],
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
    validate(result, active)
    return result


def safe_transition(previous, old_active, target, new_active):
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
    validate(current, active)
    validate(target, new_active)
    events = []

    def record(operation, task, resource):
        validate(current, active)
        events.append({"operation": operation, "task": task + 1, "resource": resource + 1})

    for task in np.flatnonzero(active):
        order = growth_order(np.flatnonzero(current[task]), int(PREFERRED[task]))
        # Reverse a legal growth order: every intermediate block stays connected.
        for resource in reversed(order[1:]):
            current[task, resource] = 0
            record("release", int(task), int(resource))

    for task in np.flatnonzero(active & (1 - new_active)):
        resource = int(PREFERRED[task])
        current[task, resource] = 0
        active[task] = 0
        record("deactivate_and_release", int(task), resource)

    for task in np.flatnonzero(new_active & (1 - active)):
        resource = int(PREFERRED[task])
        assert current[:, resource].sum() == 0
        current[task, resource] = 1
        active[task] = 1
        record("activate_and_assign", int(task), resource)

    for task in np.flatnonzero(new_active):
        order = growth_order(np.flatnonzero(target[task]), int(PREFERRED[task]))
        for resource in order[1:]:
            assert current[:, resource].sum() == 0
            assert any(current[task, n] for n in neighbors(resource))
            current[task, resource] = 1
            record("assign_adjacent", int(task), int(resource))

    assert np.array_equal(current, target)
    assert np.array_equal(active, new_active)
    return events


def owners(allocation):
    return [int(np.argmax(allocation[:, r])) + 1 if allocation[:, r].any() else 0
            for r in range(RESOURCES)]


def demo():
    scenarios = [
        ("Only T1 active", [1]),
        ("T5 activates; T1 currently owns T5's preferred R7", [1, 5]),
        ("T3 activates; its preferred R4 must be reclaimed", [1, 3, 5]),
        ("All eight tasks activate", list(range(1, 9))),
        ("T2 and T6 deactivate", [1, 3, 4, 5, 7, 8]),
        ("All tasks deactivate", []),
    ]
    previous = np.zeros((TASKS, RESOURCES), dtype=int)
    old_active = np.zeros(TASKS, dtype=int)
    results = []
    for label, task_ids in scenarios:
        active = np.zeros(TASKS, dtype=int)
        active[np.asarray(task_ids, dtype=int) - 1] = 1
        allocation = solve_allocation(active, previous)
        events = safe_transition(previous, old_active, allocation, active)
        print(label)
        print("Resources:", " ".join(f"R{r+1:02d}" for r in range(RESOURCES)))
        print("Owners:   ", " ".join(f" T{t} " if t else " -- " for t in owners(allocation)))
        print("Loads:    ", allocation.sum(axis=1).tolist())
        print("Changed resource owners:", sum(a != b for a, b in zip(owners(previous), owners(allocation))))
        for task in np.flatnonzero(active):
            order = growth_order(np.flatnonzero(allocation[task]), int(PREFERRED[task]))
            print(f"  T{task+1} growth:", " -> ".join(f"R{r+1}" for r in order))
        print()
        results.append({"scenario": label, "active_tasks": task_ids,
                        "owners": owners(allocation), "loads": allocation.sum(axis=1).tolist(),
                        "allocation": allocation.tolist(), "transition": events})
        previous, old_active = allocation, active
    return results


def verify():
    # Exhaustively check the ring connectivity constraint against a graph traversal.
    for mask in range(1 << RESOURCES):
        row = np.array([(mask >> r) & 1 for r in range(RESOURCES)])
        formulation_connected = np.count_nonzero(row > np.roll(row, 1)) <= 1
        graph_connected = True
        if row.any():
            try:
                growth_order(np.flatnonzero(row), int(np.flatnonzero(row)[0]))
            except ValueError:
                graph_connected = False
        assert formulation_connected == graph_connected

    rng = np.random.default_rng(7)
    states = [np.zeros(TASKS, dtype=int), *np.eye(TASKS, dtype=int),
              np.ones(TASKS, dtype=int)]
    states += [rng.integers(0, 2, TASKS) for _ in range(20)]
    previous = np.zeros((TASKS, RESOURCES), dtype=int)
    old_active = np.zeros(TASKS, dtype=int)
    operations = 0
    for active in states:
        allocation = solve_allocation(active, previous)
        assert allocation.sum() == (RESOURCES if active.any() else 0)
        frames = transition_frames(previous, old_active, allocation, active)
        operations += len(frames) - 1
        assert frames[-1]["owners"] == owners(allocation)
        assert frames[-1]["active"] == active.tolist()
        previous, old_active = allocation, active

    # Borrow and reclaim: T1 initially owns every resource, including T5's root.
    first = np.zeros(TASKS, dtype=int)
    first[0] = 1
    before = solve_allocation(first)
    second = first.copy()
    second[4] = 1
    after = solve_allocation(second, before)
    assert before[0, PREFERRED[4]] == 1
    assert after[4, PREFERRED[4]] == 1 and after[0, PREFERRED[4]] == 0
    assert np.array_equal(after.sum(axis=1)[[0, 4]], [6, 6])
    print(f"Verified all 4096 ring subsets, {len(states)} allocation states, "
          f"{operations} transition events, and preferred-resource reclamation.")


def transition_frames(previous, old_active, target, new_active):
    """Expand validated transition events into snapshots for interactive playback."""
    events = safe_transition(previous, old_active, target, new_active)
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
        validate(current, active)
        frames.append({"owners": owners(current), "active": active.tolist(), "event": event})
    assert np.array_equal(current, target)
    assert np.array_equal(active, new_active)
    return frames


def serve_visualization(port=0, open_browser=True, initial_state=None):
    """Serve the interactive view on localhost, using CVXPY for every rebalance."""
    from http.server import BaseHTTPRequestHandler, HTTPServer
    import webbrowser

    html_path = Path(__file__).with_name("ring_visualization.html")
    if initial_state is None:
        initial_active = np.zeros(TASKS, dtype=int)
        initial_active[0] = 1
        initial = solve_allocation(initial_active)
    else:
        initial_active = np.asarray(initial_state["active"], dtype=int)
        initial_owners = np.asarray(initial_state["owners"], dtype=int)
        initial = np.array([initial_owners == task + 1 for task in range(TASKS)], dtype=int)
        validate(initial, initial_active)
    bootstrap = json.dumps({"preferred": (PREFERRED + 1).tolist(),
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
            if self.path in ("/", "/ring_visualization.html"):
                html = html_path.read_text().replace("/*BOOTSTRAP*/ null", bootstrap).encode()
                self.respond(200, html, "text/html; charset=utf-8")
            else:
                self.respond(404, b"Not found", "text/plain")

        def do_POST(self):
            if self.path != "/api/rebalance":
                self.respond(404, b"Not found", "text/plain")
                return
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 16384:
                    raise ValueError("Invalid request size.")
                data = json.loads(self.rfile.read(length))
                previous = np.asarray(data["previous"])
                old_active = np.asarray(data["old_active"])
                active = np.asarray(data["active"])
                for name, vector in (("old_active", old_active), ("active", active)):
                    if vector.shape != (TASKS,) or not np.all((vector == 0) | (vector == 1)):
                        raise ValueError(f"{name} must contain eight 0/1 values.")
                validate(previous, old_active)
                target = solve_allocation(active, previous)
                frames = transition_frames(previous, old_active, target, active)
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--json", type=Path, help="Save demo allocations and transition events.")
    parser.add_argument("--visualize", action="store_true", help="Open an interactive resource allocation view.")
    parser.add_argument("--port", type=int, default=0, help="Visualization port; 0 chooses a free port.")
    parser.add_argument("--no-browser", action="store_true", help="Print the visualization URL without opening it.")
    args = parser.parse_args()
    if args.visualize:
        serve_visualization(args.port, not args.no_browser)
    elif args.verify:
        verify()
    else:
        results = demo()
        if args.json:
            args.json.write_text(json.dumps(results, indent=2) + "\n")
