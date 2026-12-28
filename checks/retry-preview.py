"""Retry only a verified preview's unallocated platform runners, at most five times."""
import json
import os
import re
import subprocess
from pathlib import Path

WORKFLOW = "auto-preview-release.yml"
NAME = "Publish verified desktop preview"
MAX_RETRIES = 5
MAC_RUNNERS = {"build / build (macos-15, mac-arm64, app)",
               "build / build (macos-26, mac-arm64, app)"}
PLATFORMS = {
    "build / build (ubuntu-22.04, linux-x64, deb)",
    "build / build (windows-latest, windows-x64, nsis)",
}
EXPECTED = PLATFORMS | {"prepare", "verify / linux", "publish"}


def positive_int(value):
    return type(value) is int and value > 0


def gh_api(endpoint, *, post=False):
    args = ["gh", "api", endpoint]
    if post:
        args += ["--method", "POST"]
    result = subprocess.run(args, capture_output=True, text=True, check=True, timeout=45)
    return json.loads(result.stdout) if result.stdout.strip() else None


def eligible_run(run, repo):
    return (
        run.get("name") == NAME
        and run.get("path") == ".github/workflows/" + WORKFLOW
        and run.get("repository", {}).get("full_name") == repo
        and run.get("head_repository", {}).get("full_name") == repo
        and run.get("head_branch") == "main"
        and run.get("event") in ("push", "workflow_dispatch")
        and run.get("status") == "completed"
        and run.get("conclusion") == "failure"
        and positive_int(run.get("id"))
        and positive_int(run.get("run_attempt"))
        and run["run_attempt"] <= MAX_RETRIES
        and isinstance(run.get("head_sha"), str)
        and re.fullmatch(r"[0-9a-f]{40}", run["head_sha"]) is not None
    )


def unallocated(job):
    return (
        job.get("conclusion") == "cancelled"
        and type(job.get("runner_id")) is int
        and job["runner_id"] == 0
        and job.get("runner_name") == ""
        and job.get("steps") == []
    )


def retryable_jobs(response):
    jobs = response.get("jobs", [])
    if response.get("total_count") != len(EXPECTED) + 1 or len(jobs) != len(EXPECTED) + 1:
        return False
    by_name = {j.get("name"): j for j in jobs}
    mac = set(by_name) & MAC_RUNNERS
    if len(mac) != 1 or set(by_name) != EXPECTED | mac or any(j.get("status") != "completed" for j in jobs):
        return False
    if any(by_name[n].get("conclusion") != "success" for n in ("prepare", "verify / linux")):
        return False
    if by_name["publish"].get("conclusion") != "skipped":
        return False
    platforms = [by_name[n] for n in PLATFORMS | mac]
    return any(unallocated(j) for j in platforms) and all(
        j.get("conclusion") == "success" or unallocated(j) for j in platforms
    )


def latest_run(api, repo):
    response = api(f"repos/{repo}/actions/workflows/{WORKFLOW}/runs?branch=main&per_page=1")
    runs = response.get("workflow_runs", [])
    return runs[0] if len(runs) == 1 else {}


def retry_latest(repo, event_name, event, api=gh_api):
    if event_name not in ("workflow_run", "schedule", "workflow_dispatch"):
        return False
    if event.get("repository", {}).get("full_name") != repo:
        return False
    latest = latest_run(api, repo)
    if not eligible_run(latest, repo):
        return False
    run_id, attempt = latest["id"], latest["run_attempt"]
    if event_name == "workflow_run":
        upstream = event.get("workflow_run", {})
        if event.get("action") != "completed" or not eligible_run(upstream, repo):
            return False
        if (upstream["id"], upstream["run_attempt"], upstream["head_sha"]) != (
                run_id, attempt, latest["head_sha"]):
            return False

    # Inspect exactly the completed attempt, including successful retained jobs.
    response = api(f"repos/{repo}/actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100")
    if not retryable_jobs(response):
        return False

    # Recheck just before mutation; a newer run, manual rerun or cancellation
    # must not cause a second automatic retry or resurrect an old release.
    current = latest_run(api, repo)
    if not eligible_run(current, repo) or (
        current["id"], current["run_attempt"], current["head_sha"]
    ) != (run_id, attempt, latest["head_sha"]):
        return False

    # GitHub reruns unsuccessful jobs and dependents, retaining successful
    # platform builds and their artifacts on the original immutable SHA.
    api(f"repos/{repo}/actions/runs/{run_id}/rerun-failed-jobs", post=True)
    print(f"Requested infrastructure retry {attempt}/{MAX_RETRIES} for run {run_id}.")
    return True


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    if not retry_latest(repo, os.environ["GITHUB_EVENT_NAME"], event):
        print("No eligible runner allocation failure; no retry requested.")


if __name__ == "__main__":
    main()
