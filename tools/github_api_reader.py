"""Read-only GitHub REST client for trusted owner-approval verification.

Uses GitHub's authenticated API when supplied a trusted installation token.
Never obtains credentials from candidate PR content.
"""
import json
import urllib.error
import urllib.request

BASE = 'https://api.github.com/'


def read_api(token=None, *, opener=None):
    if token is not None and (not isinstance(token, str) or not token.strip() or '\n' in token or '\r' in token):
        raise ValueError('Invalid GitHub installation token')
    open_request = opener or urllib.request.urlopen

    def read(path):
        if not isinstance(path, str) or not path.startswith('repos/timbone72-CC/free-map-router/'):
            raise ValueError('Repository-scoped GitHub API path required')
        headers = { 
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'frn-owner-approval-verifier',
            'X-GitHub-Api-Version': '2022-11-28',
        }
        if token is not None:
            headers['Authorization'] = 'Bearer ' + token
        request = urllib.request.Request(BASE + path, headers=headers)
        with open_request(request, timeout=20) as response:
            # Refuse incomplete paginated evidence instead of approving partial results.
            if 'rel="next"' in response.headers.get('Link', ''):
                raise ValueError('Incomplete GitHub evidence page')
            return json.load(response)

    return read
