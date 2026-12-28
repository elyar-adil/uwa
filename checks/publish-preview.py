"""Publish verified preview artifacts without treating API errors as ref SHAs."""
from pathlib import Path
import argparse
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys

spec = importlib.util.spec_from_file_location("release_preview", Path(__file__).with_name("release-preview.py"))
validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)


def api(endpoint, *args, missing_ok=False):
    result = subprocess.run(["gh", "api", endpoint, *args], capture_output=True, text=True)
    if result.returncode:
        # GitHub CLI can emit the 404 JSON on stdout even when it exits nonzero.
        # Never use that JSON body as a ref or silently mask other API errors.
        if missing_ok and re.search(r"\bHTTP 404\b", result.stderr):
            return None
        raise RuntimeError(f"GitHub API {endpoint}: {result.stderr.strip() or result.stdout.strip()}")
    return json.loads(result.stdout)


def gh(*args):
    subprocess.run(["gh", *map(str, args)], check=True)


def tag_sha(repo, tag):
    result = api(f"repos/{repo}/git/ref/tags/{tag}", missing_ok=True)
    if result is None:
        return None
    obj = result.get("object", {})
    if obj.get("type") != "commit" or not re.fullmatch(r"[a-f0-9]{40}", obj.get("sha", "")):
        raise ValueError("Existing tag is not an exact commit ref; refusing to publish")
    return obj["sha"]


def release_for(repo, tag):
    # List includes authenticated draft releases which do not yet have tag refs.
    matches = []
    for page in range(1, 101):
        items = api(f"repos/{repo}/releases?per_page=100&page={page}")
        matches.extend(r for r in items if r.get("tag_name") == tag)
        if len(items) < 100:
            break
    else:
        raise ValueError("Release listing exceeded safe pagination limit")
    if len(matches) > 1:
        raise ValueError("Multiple releases for tag; refusing to modify")
    return matches[0] if matches else None


def check_assets(release, paths):
    assets = {asset["name"]: asset for asset in release.get("assets", [])}
    if set(assets) != {p.name for p in paths}:
        raise ValueError("Release asset names do not match verified distributables")
    for path in paths:
        actual = assets[path.name]
        if actual.get("state") != "uploaded" or actual["size"] != path.stat().st_size:
            raise ValueError(f"Incomplete or mismatched asset: {path.name}")
        digest = actual.get("digest")
        if digest and digest != "sha256:" + validator.checksum(path):
            raise ValueError(f"Release asset digest mismatch: {path.name}")


def recover_run(repo, marker):
    run_id, source = marker["run_id"], marker["source_sha"]
    if not isinstance(run_id, int) or run_id < 1 or not re.fullmatch(r"[a-f0-9]{40}", source):
        raise ValueError("Invalid recovery run ID or source SHA")
    run = api(f"repos/{repo}/actions/runs/{run_id}")
    if (run.get("head_sha") != source or run.get("head_branch") != "main"
            or run.get("name") != "Publish verified desktop preview"
            or run.get("path") != ".github/workflows/auto-preview-release.yml"
            or run.get("status") != "completed"
            or run.get("conclusion") != "failure"
            or run.get("repository", {}).get("full_name") != repo):
        raise ValueError("Recovery run is not an exact completed release attempt")
    jobs = api(f"repos/{repo}/actions/runs/{run_id}/jobs?per_page=100")["jobs"]
    success = {job["name"] for job in jobs if job.get("conclusion") == "success"}
    expected = {
        "prepare", "verify / linux",
        "build / build (windows-latest, windows-x64, nsis)",
        "build / build (ubuntu-22.04, linux-x64, deb)",
    }
    mac = success & {"build / build (macos-15, mac-arm64, app)",
                     "build / build (macos-26, mac-arm64, app)"}
    if len(mac) != 1 or success != expected | mac or len(jobs) != len(expected) + 2 or not any(
        job["name"] == "publish" and job["conclusion"] == "failure" for job in jobs
    ):
        raise ValueError("Recovery requires all three native builds and exact source verification to have succeeded")
    return source, run_id


def publish(repo, source, root, artifacts, files):
    if not re.fullmatch(r"[a-f0-9]{40}", source):
        raise ValueError("Exact tested commit SHA required")
    actual = subprocess.check_output(["git", "-C", root, "rev-parse", "HEAD"], text=True).strip()
    if actual != source:
        raise ValueError("Release metadata checkout does not match tested commit")
    marker = validator.metadata(root)
    tag, version = marker["tag"], marker["version"]
    files.mkdir()
    for asset in artifacts.rglob("*"):
        if asset.is_file() and (asset.suffix in (".exe", ".deb") or asset.name == "Uwa-tauri-mac-arm64.zip"):
            dest = files / asset.name
            if dest.exists():
                raise ValueError(f"Duplicate package: {asset.name}")
            shutil.copyfile(asset, dest)
    packages = validator.assets(files, version)
    sums = files / "SHA256SUMS.txt"
    sums.write_text("".join(f"{validator.checksum(p)}  {p.name}\n" for p in packages), encoding="utf-8")
    paths = [*packages, sums]
    notes = files / "RELEASE-NOTES.md"
    notes.write_text(marker["notes"] + "\n", encoding="utf-8")

    ref = tag_sha(repo, tag)
    if ref is not None and ref != source:
        raise ValueError("Existing tag belongs to a different commit")
    existing = release_for(repo, tag)
    if existing:
        if not existing.get("prerelease"):
            raise ValueError("Existing release is not a preview")
        if not existing.get("draft"):
            if ref != source:
                raise ValueError("Published release tag does not match tested commit")
            check_assets(existing, paths)
            print(f"Already published: {existing['html_url']}")
            return
        if existing.get("target_commitish") != source:
            raise ValueError("Draft release belongs to a different commit")
        # Resume only missing assets. Never replace any file, even on a draft.
        uploaded = {item["name"]: item for item in existing.get("assets", [])}
        if not set(uploaded) <= {path.name for path in paths}:
            raise ValueError("Unexpected draft assets")
        present = [path for path in paths if path.name in uploaded]
        check_assets(existing, present)
        missing = [path for path in paths if path.name not in uploaded]
        if missing:
            gh("release", "upload", tag, *missing)
    else:
        gh("release", "create", tag, "--target", source, "--draft", "--prerelease",
           "--title", f"Uwa {version} · Tauri Preview", "--notes-file", notes, *paths)

    draft = release_for(repo, tag)
    if not draft or not draft.get("draft") or not draft.get("prerelease") or draft.get("target_commitish") != source:
        raise ValueError("Expected exact source preview draft")
    check_assets(draft, paths)
    ref = tag_sha(repo, tag)
    if ref is None:
        print("Creating tag on verified source", source, flush=True)
        api(f"repos/{repo}/git/refs", "--method", "POST", "-f", f"ref=refs/tags/{tag}", "-f", f"sha={source}")
    if tag_sha(repo, tag) != source:
        raise ValueError("Tag does not point at verified commit")
    api(f"repos/{repo}/releases/{draft['id']}", "--method", "PATCH", "-F", "draft=false", "-F", "prerelease=true")
    published = release_for(repo, tag)
    if not published or published["draft"] or not published["prerelease"] or tag_sha(repo, tag) != source:
        raise ValueError("Release publication not verified")
    check_assets(published, paths)
    print(f"Published: {published['html_url']}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", default=os.environ.get("GH_REPO"))
    parser.add_argument("--source")
    parser.add_argument("--root", type=Path, default=Path("."))
    parser.add_argument("--artifacts", type=Path, default=Path("release-artifacts"))
    parser.add_argument("--files", type=Path, default=Path("release-files"))
    parser.add_argument("--recover", type=Path)
    args = parser.parse_args()
    if not args.repo:
        raise ValueError("Repository required")
    if args.recover:
        source, run_id = recover_run(args.repo, json.loads(args.recover.read_text()))
        print(f"source={source}\nrun_id={run_id}")
    else:
        publish(args.repo, args.source, args.root, args.artifacts, args.files)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, KeyError, OSError, subprocess.CalledProcessError) as error:
        print(f"Preview publication failed: {error}", file=sys.stderr)
        sys.exit(1)
