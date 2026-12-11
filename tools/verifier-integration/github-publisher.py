"""Trusted publisher entry point. Never executes proposed repository code."""
import base64
import importlib.util
import json
import pathlib
import re
import subprocess
import sys
import time
import urllib.request
import urllib.error

STAGE = "startup"
ROOT = pathlib.Path(__file__).resolve().parent
REPO = "timbone72-CC/free-map-router"
APP_ID = "6059437"
KEY = "/var/run/frn-secrets/github-app-key"

def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def api(path, token, method="GET", body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request("https://api.github.com/" + path, data=data, method=method, headers={
        "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "frn-independent-publisher",
        "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.load(response) if response.status != 204 else None

def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

def installation_token():
    now = int(time.time())
    claims = b64(json.dumps({"alg":"RS256","typ":"JWT"}).encode()) + "." + b64(json.dumps({"iat":now-60,"exp":now+480,"iss":APP_ID}).encode())
    signature = subprocess.run(["/usr/bin/openssl","dgst","-sha256","-sign",KEY], input=claims.encode(), capture_output=True, check=True, timeout=10).stdout
    jwt = claims + "." + b64(signature)
    installation = api("repos/" + REPO + "/installation", jwt)
    return api("app/installations/" + str(installation["id"]) + "/access_tokens", jwt, "POST", {"repositories":["free-map-router"],"permissions":{"statuses":"write","pull_requests":"read","contents":"read"}})["token"]

def verified_head(adapter, target):
    """Only transfer a merge-tree result to an identical, up-to-date PR head."""
    base, head, merge = (target[k] for k in ("base", "head", "merge"))
    comparison = adapter.api("compare/" + base + "..." + head)
    h = adapter.api("git/commits/" + head)
    m = adapter.api("git/commits/" + merge)
    if (comparison.get("merge_base_commit", {}).get("sha") != base or
        comparison.get("status") not in ("ahead", "identical") or
        h.get("sha") != head or m.get("sha") != merge or
        [p.get("sha") for p in m.get("parents", [])] != [base, head] or
        not re.fullmatch(r"[0-9a-f]{40}", h.get("tree", {}).get("sha", "")) or
        h["tree"]["sha"] != m.get("tree", {}).get("sha")):
        raise ValueError("PR head not equivalent to tested merge tree")
    return head

def publish(pr, execution):
    global STAGE
    STAGE = "load trusted modules"
    image = (ROOT / "trusted-worker-image.txt").read_text().strip()
    policy = load("publish-policy")
    worker = load("worker-result")
    adapter = load("check-pr")
    STAGE = "current GitHub target"
    before = adapter.snapshot(pr)
    if not policy.valid_target(before, pr):
        raise ValueError("Invalid current target")
    STAGE = "authenticated worker report"
    tested, result = worker.retrieve(execution, pr, image)
    STAGE = "target binding"
    if tested != before or adapter.snapshot(pr) != before:
        raise ValueError("Worker target is stale")
    STAGE = "head tree equivalence"
    publication_sha = verified_head(adapter, before)
    # Acquire the read token independently; publisher must not trust worker
    # assertions of approval. The app installation needs pull-requests:read
    # and contents:read permissions in addition to statuses:write.
    STAGE = "GitHub App approval evidence"
    approval_token = installation_token()
    try:
        from github_api_reader import read_api
        passed = policy.valid_report(result, before, read_api(approval_token))
    finally:
        api("installation/token", approval_token, "DELETE")
    STAGE = "GitHub App authentication"
    token = installation_token()
    try:
        if adapter.snapshot(pr) != before:
            raise ValueError("Target changed before publication")
        STAGE = "GitHub status publication"
        status = api("repos/" + REPO + "/statuses/" + publication_sha, token, "POST", {
            "state":"success" if passed else "failure", "context":policy.CONTEXT,
            "description":"Independent feature probes passed" if passed else "Independent verification blocked"})
        if status.get("state") != ("success" if passed else "failure") or status.get("context") != policy.CONTEXT:
            raise ValueError("Unexpected status response")
        print("Status published:", publication_sha, policy.CONTEXT, status["state"], "tested merge:", before["merge"], flush=True)
        return passed
    finally:
        STAGE = "installation token revocation"
        api("installation/token", token, "DELETE")

if __name__ == "__main__":
    if len(sys.argv) != 3 or not re.fullmatch(r"[1-9][0-9]*",sys.argv[1]):
        sys.exit("Usage: github-publisher.py PR EXECUTION")
    try:
        sys.exit(0 if publish(int(sys.argv[1]),sys.argv[2]) else 2)
    except Exception as exc:
        detail = type(exc).__name__
        if isinstance(exc, urllib.error.HTTPError):
            detail += " HTTP " + str(exc.code)
        elif isinstance(exc, ValueError) and str(exc) in {
            "Execution identity mismatch", "Worker image mismatch", "Execution did not complete cleanly",
            "Execution not complete", "PR argument mismatch", "Missing or ambiguous worker report", "Incomplete worker report search",
            "Report binding mismatch", "Worker report outside freshness window", "Invalid current target",
            "Worker target is stale", "Target changed before publication", "Unexpected status response", "PR head not equivalent to tested merge tree"
        }:
            detail += ": " + str(exc)
        sys.exit("Publisher blocked at " + STAGE + ": " + detail)
