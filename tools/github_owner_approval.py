"""Read-only GitHub API adapter for exact protected-document owner approvals.

The injected API must be authenticated and return parsed GitHub REST responses.
Any missing, ambiguous, paginated, or changed evidence fails closed.
"""
from owner_approval import approved, PROTECTED, SHA

REPO = "timbone72-CC/free-map-router"


def verify(pr_number, api):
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
        if pr["base"]["ref"] != "main" or pr["head"]["repo"]["full_name"] != REPO:
            return False
        files = api(f"{prefix}/pulls/{pr_number}/files?per_page=100")
        if not isinstance(files, list) or len(files) != 1 or files[0].get("filename") not in PROTECTED:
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
