import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("retry_preview", Path(__file__).with_name("retry-preview.py"))
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)

REPO = "owner/uwa"
MAC = "build / build (macos-26, mac-arm64, app)"
RUN = {
    "id": 123, "run_attempt": 1, "name": policy.NAME,
    "path": ".github/workflows/" + policy.WORKFLOW, "head_branch": "main",
    "repository": {"full_name": REPO}, "head_repository": {"full_name": REPO},
    "event": "push", "status": "completed", "conclusion": "failure", "head_sha": "a" * 40,
}
LATEST = f"repos/{REPO}/actions/workflows/{policy.WORKFLOW}/runs?branch=main&per_page=1"


def jobs():
    items = [{"name": n, "status": "completed", "conclusion": "success",
              "runner_id": 12, "runner_name": "GitHub Actions", "steps": [{}]}
             for n in sorted(policy.EXPECTED | {MAC})]
    for job in items:
        if job["name"] == MAC:
            job.update(conclusion="cancelled", runner_id=0, runner_name="", steps=[])
        elif job["name"] == "publish":
            job["conclusion"] = "skipped"
    return {"total_count": len(items), "jobs": items}


def event(run=RUN):
    return {"action": "completed", "repository": {"full_name": REPO}, "workflow_run": copy.deepcopy(run)}


class API:
    def __init__(self, run=RUN, response=None, recheck=None):
        self.run = copy.deepcopy(run)
        self.response = jobs() if response is None else response
        self.recheck = recheck
        self.reads = 0
        self.posts = []

    def __call__(self, endpoint, *, post=False):
        if post:
            self.posts.append(endpoint)
            return None
        if endpoint == LATEST:
            self.reads += 1
            return {"workflow_runs": [self.recheck if self.reads > 1 and self.recheck is not None else self.run]}
        if endpoint == f"repos/{REPO}/actions/runs/{self.run['id']}/attempts/{self.run['run_attempt']}/jobs?per_page=100":
            return self.response
        raise AssertionError(endpoint)


class RetryTest(unittest.TestCase):
    def check(self, api, expected, name="workflow_run", payload=None):
        self.assertEqual(policy.retry_latest(REPO, name, event(api.run) if payload is None else payload, api), expected)
        self.assertEqual(api.posts, [f"repos/{REPO}/actions/runs/{api.run['id']}/rerun-failed-jobs"] if expected else [])

    def test_valid_event_and_scheduled_reconciliation(self):
        self.check(API(), True)
        self.check(API(), True, "schedule", {"repository": {"full_name": REPO}})

    def test_five_retries_not_six(self):
        self.check(API(run={**RUN, "run_attempt": 5}), True)
        self.check(API(run={**RUN, "run_attempt": 6}), False)

    def test_no_retry_for_real_failure_or_allocated_cancel(self):
        for change in ({"conclusion": "failure"}, {"runner_id": 12}, {"runner_name": "runner"},
                       {"steps": [{"name": "checkout"}]}, {"runner_id": None}, {"runner_id": False}):
            response = jobs()
            next(j for j in response["jobs"] if j["name"] == MAC).update(change)
            with self.subTest(change=change):
                self.check(API(response=response), False)

    def test_no_retry_when_ci_or_other_build_failed(self):
        for name in ("verify / linux", "prepare", "build / build (windows-latest, windows-x64, nsis)", "publish"):
            response = jobs()
            next(j for j in response["jobs"] if j["name"] == name)["conclusion"] = "failure"
            self.check(API(response=response), False)

    def test_multiple_unallocated_platforms(self):
        response = jobs()
        next(j for j in response["jobs"] if j["name"] == "build / build (windows-latest, windows-x64, nsis)").update(
            conclusion="cancelled", runner_id=0, runner_name="", steps=[])
        self.check(API(response=response), True)

    def test_missing_or_duplicate_job_fails_closed(self):
        response = jobs()
        response["jobs"].pop()
        self.check(API(response=response), False)
        response = jobs()
        response["jobs"][0] = copy.deepcopy(response["jobs"][1])
        self.check(API(response=response), False)

    def test_untrusted_or_cancelled_run(self):
        for change in ({"head_branch": "other"}, {"head_repository": {"full_name": "fork/uwa"}},
                       {"event": "pull_request"}, {"conclusion": "cancelled"}, {"status": "in_progress"},
                       {"path": ".github/workflows/other.yml"}, {"head_sha": "main"}, {"id": True}):
            self.check(API(run={**RUN, **change}), False)

    def test_stale_event_and_race(self):
        self.check(API(run={**RUN, "id": 124}), False, payload=event())
        self.check(API(run={**RUN, "run_attempt": 2}), False, payload=event())
        self.check(API(recheck={**RUN, "status": "queued", "run_attempt": 2}), False)
        self.check(API(recheck={**RUN, "id": 124}), False)

    def test_macos_15_also_retryable_but_not_two_mac_jobs(self):
        response = jobs()
        next(j for j in response["jobs"] if j["name"] == MAC)["name"] = "build / build (macos-15, mac-arm64, app)"
        self.check(API(response=response), True)
        response["jobs"].append({"name": MAC, "status": "completed", "conclusion": "success"})
        response["total_count"] += 1
        self.check(API(response=response), False)

    def test_no_platform_failure(self):
        response = jobs()
        next(j for j in response["jobs"] if j["name"] == MAC)["conclusion"] = "success"
        self.check(API(response=response), False)


if __name__ == "__main__":
    unittest.main()
