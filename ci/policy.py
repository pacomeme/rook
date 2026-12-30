"""Apply or audit Rook's GitHub settings. Only named rulesets are managed."""

import argparse
import json
import subprocess
import sys

REPO = "repos/pacomeme/rook"
CHECKS = ["Linux x64", "Windows x64", "macOS ARM64 and standalone WebAssembly"]
RULESETS = [
    {
        "name": "Rook main",
        "target": "branch",
        "enforcement": "active",
        "bypass_actors": [],
        "conditions": {"ref_name": {"include": ["refs/heads/main"], "exclude": []}},
        "rules": [
            {"type": "deletion"},
            {"type": "non_fast_forward"},
            {"type": "required_linear_history"},
            {
                "type": "pull_request",
                "parameters": {
                    "allowed_merge_methods": ["squash"],
                    "dismiss_stale_reviews_on_push": True,
                    "require_code_owner_review": False,
                    "require_last_push_approval": False,
                    # GitHub forbids the only maintainer approving their own PR.
                    "required_approving_review_count": 0,
                    "required_review_thread_resolution": True,
                },
            },
            {
                "type": "required_status_checks",
                "parameters": {
                    "strict_required_status_checks_policy": False,
                    "required_status_checks": [
                        {"context": name, "integration_id": 15368} for name in CHECKS
                    ],
                },
            },
            {
                "type": "merge_queue",
                "parameters": {
                    "check_response_timeout_minutes": 60,
                    "grouping_strategy": "ALLGREEN",
                    "max_entries_to_build": 1,
                    "max_entries_to_merge": 1,
                    "merge_method": "SQUASH",
                    "min_entries_to_merge": 1,
                    "min_entries_to_merge_wait_minutes": 0,
                },
            },
        ],
    },
    {
        "name": "Rook releases",
        "target": "tag",
        "enforcement": "active",
        "bypass_actors": [],
        "conditions": {"ref_name": {"include": ["refs/tags/v*"], "exclude": []}},
        "rules": [{"type": "deletion"}, {"type": "update"}],
    },
]


def api(path="", method="GET", data=None):
    cmd = ["gh", "api", "--hostname", "github.com", "-X", method, REPO + path]
    if data is not None:
        cmd.extend(["--input", "-"])
    result = subprocess.run(
        cmd,
        input=json.dumps(data),
        text=True,
        stdout=subprocess.PIPE,
        check=True,
        timeout=45,
    )
    return json.loads(result.stdout) if result.stdout else None


def matches(actual, expected):
    """Ignore GitHub response metadata, but require exact list membership."""
    if isinstance(expected, dict):
        return isinstance(actual, dict) and all(
            matches(actual.get(k), v) for k, v in expected.items()
        )
    if isinstance(expected, list):
        return (
            isinstance(actual, list)
            and len(actual) == len(expected)
            and all(any(matches(item, value) for item in actual) for value in expected)
        )
    return actual == expected


def reconcile(apply):
    repo = api()
    if repo["private"]:
        raise SystemExit("Expected public pacomeme/rook")
    drift = []
    settings = {
        "has_pull_requests": True,
        "pull_request_creation_policy": "collaborators_only",
    }
    if not matches(repo, settings):
        drift.append("PR creation")
        if apply:
            api("", "PATCH", settings)
    live = api("/rulesets?per_page=100&includes_parents=false")
    if len(live) == 100:
        raise SystemExit("Too many rulesets to audit in one page")
    for entry in live:
        if not any(entry["name"] == spec["name"] for spec in RULESETS):
            print("Unmanaged ruleset:", entry["name"])
    for spec in RULESETS:
        ids = [r["id"] for r in live if r["name"] == spec["name"]]
        if len(ids) > 1:
            raise SystemExit(f"Ambiguous ruleset: {spec['name']}")
        path = f"/rulesets/{ids[0]}" if ids else "/rulesets"
        if ids:
            current = api(path)
            if matches(current, spec):
                continue
            extra = {r["type"] for r in current["rules"]} - {
                r["type"] for r in spec["rules"]
            }
            if extra:
                raise SystemExit(f"Review unmanaged rules in {spec['name']}: {extra}")
        drift.append(spec["name"])
        if apply:
            api(path, "PUT" if ids else "POST", spec)
    if not api("/immutable-releases")["enabled"]:
        drift.append("release immutability")
        if apply:
            api("/immutable-releases", "PUT")
    env = api("/environments/release")
    reviewers = [
        rule for rule in env["protection_rules"] if rule["type"] == "required_reviewers"
    ]
    branches = api("/environments/release/deployment-branch-policies")
    if not (
        matches(
            reviewers,
            [{"reviewers": [{"type": "User", "reviewer": {"login": "Tomperez98"}}]}],
        )
        and matches(
            branches,
            {"total_count": 1, "branch_policies": [{"type": "branch", "name": "main"}]},
        )
        and env["deployment_branch_policy"]["custom_branch_policies"]
    ):
        drift.append("release environment (review manually)")
    return drift


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["check", "apply"])
    if parser.parse_args().mode == "apply":
        for name in reconcile(True):
            print("Updated:", name)
    differences = reconcile(False)
    if differences:
        sys.exit(f"GitHub policy drift: {', '.join(differences)}")
    print("GitHub policy matches ci/policy.py")
