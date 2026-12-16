"""Check the standalone browser optimizer against the original CVXPY MILP.

Covers the default 12-resource, 8-task layout and random layouts with other
resource counts, task counts, preferred resources and capacities.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ring_allocation import RingConfig, owners, solve_allocation


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--node", default="node", help="Node.js executable")
    args = parser.parse_args()
    cases = json.loads(subprocess.check_output(
        [args.node, str(ROOT / "tests" / "verify_browser.mjs"), "--json"], text=True))
    layouts = set()
    for index, test in enumerate(cases):
        config = RingConfig.from_json(test["config"])
        layouts.add((config.resources, config.preferred, config.capacity))
        active = np.asarray(test["active"], dtype=int)
        previous_owners = test["previousOwners"]
        previous = np.array([[int(owner == task + 1) for owner in previous_owners]
                             for task in range(config.tasks)])
        solution = solve_allocation(active, previous, config)
        solution_owners = owners(solution)
        used = int(solution.sum())
        k = int(active.sum())
        scaled_imbalance = sum(abs(k * int(load) - used) for on, load
                               in zip(active, solution.sum(axis=1)) if on)
        changes = sum(left != right for left, right in zip(solution_owners, previous_owners))
        score = [-used, scaled_imbalance, changes]
        assert score == test["score"], (index, test["config"], score, test["score"])
        if (index + 1) % 64 == 0:
            print(f"Compared {index + 1}/{len(cases)} allocations.", flush=True)
    print(f"All {len(cases)} browser allocations across {len(layouts)} layouts match "
          "CVXPY's lexicographic objective scores.")


if __name__ == "__main__":
    main()
