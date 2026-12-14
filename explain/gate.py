"""Daily limit for the explainer, so a leaked password cannot burn the Claude quota.

Counts today's (UTC) explain jobs that actually ran, from the Actions API, and the papers
built today in explain/index.json (the higher count wins: deleting run history does not reset
it). At the limit it exits 1, so the build job is skipped. The first refusal of the day sends a
phone notification through ntfy when NTFY_TOPIC is set.

Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, DAILY_LIMIT (default 5), NTFY_TOPIC, URL.
"""
import datetime as dt
import json
import os
import pathlib
import sys
import urllib.request

API = "https://api.github.com"
REPO = os.environ["GITHUB_REPOSITORY"]
ME = int(os.environ.get("GITHUB_RUN_ID", "0"))
LIMIT = int(os.environ.get("DAILY_LIMIT") or 5)


def get(path):
    req = urllib.request.Request(API + path, headers={
        "Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",
        "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def count(today):
    """(builds that ran today, refusals today), not counting this run."""
    runs = get(f"/repos/{REPO}/actions/workflows/explain.yml/runs?per_page=100&created=>={today}")
    built = refused = 0
    for run in runs.get("workflow_runs", []):
        if run["id"] == ME:
            continue
        for job in get(f"/repos/{REPO}/actions/runs/{run['id']}/jobs").get("jobs", []):
            if job["name"] == "explain" and (job["status"] == "in_progress" or
                                             job["conclusion"] in ("success", "failure", "timed_out")):
                built += 1
            if job["name"] == "gate" and job["conclusion"] == "failure":
                refused += 1
    return built, refused


def built_in_index(today):
    p = pathlib.Path(__file__).with_name("index.json")
    return sum(e.get("built") == today for e in json.loads(p.read_text())) if p.exists() else 0


def notify(text):
    topic = os.environ.get("NTFY_TOPIC")
    if not topic:
        return
    req = urllib.request.Request(f"https://ntfy.sh/{topic}", data=text.encode(), headers={
        "Title": "Explainer: daily limit reached", "Priority": "high", "Tags": "warning"})
    try:
        urllib.request.urlopen(req, timeout=15)
    except OSError as e:
        print(f"ntfy failed: {e}")


def main():
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    runs, refused = count(today)
    used = max(runs, built_in_index(today))
    print(f"{used} of {LIMIT} explainers used today ({today}, UTC).")
    if used < LIMIT:
        return 0
    print(f"::error::Daily limit reached: {used} of {LIMIT} explainers today. Try again tomorrow (UTC).")
    if refused == 0:
        notify(f"{used} of {LIMIT} explainers used today; another request was refused: "
               f"{os.environ.get('URL', '')[:200]}. If that was not you, change the passphrase "
               f"and revoke the token.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
