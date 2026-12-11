"""Shared fail-closed gate for independently verified preservation reports.

This is trusted tooling, not candidate PR code. The worker and publisher each
must call it with independently acquired GitHub API evidence.
"""
from github_owner_approval import verify_preservation_report


def allowed(target, report, api):
    if not isinstance(target, dict) or not isinstance(report, dict):
        return False
    protected = report.get('protected_changes')
    if protected == []:
        return True
    if not isinstance(protected, list):
        return False
    return verify_preservation_report(target, report, api)
