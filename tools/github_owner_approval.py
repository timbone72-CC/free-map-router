"""Read-only GitHub API adapter for exact protected-document owner approvals.

The injected API must be authenticated and return parsed GitHub REST responses.
Any missing, ambiguous, paginated, or changed evidence fails closed.
"""
from owner_approval import approved, PROTECTED, SHA

REPO = "timbone72-CC/free-map-router"


def verify(pr_number, api, expected=None):
    if type(pr_number) is not int or pr_number <= 0:
        return False
    try:
        prefix = f"repos/{REPO}"
        pr = api(f"{prefix}/pulls/{pr_number}")
        if not isinstance(pr, dict) or pr.get("state") != "open":
            return False
        head, base = pr["head"]["sha"], pr["base"]["sha"]
        if not all(isinstance(s, str) and SHA.fullmatch(s) for s in (head, base)):
            return False
        if (pr["base"]["ref"] != "main" or pr["head"]["repo"]["full_name"] != REPO
                or pr["base"]["repo"]["full_name"] != REPO):
            return False
        files = api(f"{prefix}/pulls/{pr_number}/files?per_page=100")
        if (not isinstance(files, list) or len(files) != 1
                or pr.get("changed_files") != 1
                or files[0].get("filename") not in PROTECTED):
            return False
        path = files[0]["filename"]
        if files[0].get("status") != "modified":
            return False
        before = api(f"{prefix}/contents/{path}?ref={base}")
        after = api(f"{prefix}/contents/{path}?ref={head}")
        if not isinstance(before, dict) or not isinstance(after, dict):
            return False
        target = {"pr": pr_number, "head": head, "path": path,
                  "before_blob": before.get("sha"), "after_blob": after.get("sha")}
        if expected is not None and (not isinstance(expected, dict) or
                                     set(expected) != {"head", "path", "before_blob", "after_blob"}
                                     or any(target[k] != expected[k] for k in expected)):
            return False
        reviews = api(f"{prefix}/pulls/{pr_number}/reviews?per_page=100")
        if not isinstance(reviews, list) or len(reviews) >= 100 or not approved(target, reviews):
            return False
        current = api(f"{prefix}/pulls/{pr_number}")
        return (isinstance(current, dict) and current.get("state") == "open"
                and current.get("head", {}).get("sha") == head
                and current.get("base", {}).get("sha") == base)
    except (KeyError, TypeError, ValueError, IndexError):
        return False
    except Exception:
        return False


def verify_preservation_report(target, result, api):
    """Verifier boundary: approve only an exact single-file protected change.

    Both worker and publisher must call this independently using their own
    trusted GitHub API clients; neither may accept PR-supplied approval data.
    """
    if not isinstance(target, dict) or not isinstance(result, dict):
        return False
    pr = target.get("pr")
    if type(pr) is not int or pr <= 0:
        return False
    changed = result.get("changed_paths")
    protected = result.get("protected_changes")
    evidence = result.get("protected_evidence")
    if (not isinstance(changed, list) or len(changed) != 1
            or changed != protected or changed[0] not in PROTECTED
            or not isinstance(evidence, dict)
            or set(evidence) != {"before_blob", "after_blob"}):
        return False
    return verify(pr, api, expected={"head": target.get("head"),
                                     "path": changed[0], **evidence})
