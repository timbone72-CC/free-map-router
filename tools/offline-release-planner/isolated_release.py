"""Isolated configuration transaction, with no live adapter or CLI authority.

An authenticated backend must bind the exact scope, independent approval,
private claim/device preflight, complete snapshots and reconciled operations.
No evidence file, test callback or hash grants execution permission.
"""
from copy import deepcopy
import hashlib
import json
import re
import time

from candidate_release_plan import DIGEST, TAG, config_hash, require, revision, revision_name
from cloud_release_transport import NAME, check_service, move_request
from release_lock import release_lock

WORKSPACE = 'frn-284-isolated-acceptance'
SCOPE_DIGEST = '3e919baf5812c6b44912290db4f4bfcbcae1852a5cab4fc7dce8c54ef7151840'
TARGET_COMMIT = '9cc91397ca924e6a71103e70b83d3c3181548685'
LICENSE_LIMIT = 1797472207726
MAX_WINDOW = 7 * 86400000
FIXED = dict(FMR_AUTH_MODE='candidate', FMR_WORKSPACE_AUTH_MODE='candidate',
    FMR_WORKSPACE_BUSINESS_MODE='owner-migration', FMR_WORKSPACE_ROUTING_UI='owner-offline',
    FMR_WORKSPACE_LOCAL_OWNER_DATA_VERIFIED='confirmed', FMR_WORKSPACE_SHARED_SYNC_MODE='owner-sync',
    FMR_AUTH_PERMANENT_READS='read-only', FMR_AUTH_PERMANENT_WRITES='exclusive-writer',
    FMR_AUTH_LEGACY_WRITERS_QUIESCED='confirmed', FMR_WORKSPACE_LEGACY_RESOURCE_ISOLATION='confirmed',
    FMR_WORKSPACE_SHARED_SYNC_ISOLATION='confirmed')
PINS = ('FMR_WORKSPACE_DRIVE_FOLDER_ID', 'FMR_AUTH_BACKUP_FILE_ID',
    'FMR_AUTH_CORRECTIONS_FILE_ID', 'FMR_AUTH_GIG_HANDOFF_FILE_ID', 'FMR_AUTH_MANUAL_WORK_FILE_ID',
    'FMR_AUTH_ROUTE_ORDER_FILE_ID', 'FMR_AUTH_WORKBOOK_INBOX_FILE_ID',
    'FMR_WORKSPACE_SHARED_SYNC_FILE_ID', 'FMR_WORKSPACE_ACTIVE_ROUTE_FILE_ID')
OWNER = 'FMR_WORKSPACE_SHARED_SYNC_OWNER_SUBJECT'
MODE = 'FMR_WORKSPACE_ACTIVE_ROUTE_MODE'
UNTIL = 'FMR_WORKSPACE_ACTIVE_ROUTE_TEST_UNTIL'
WORKSPACE_KEY = 'FMR_WORKSPACE_ID'


def env_rows(template):
    containers = template['containers']
    require(len(containers) == 1, 'Unexpected containers')
    rows = containers[0]['env']
    require(isinstance(rows, list), 'Invalid environment')
    result = {r['name']: r for r in rows}
    require(len(result) == len(rows), 'Duplicate environment name')
    return result


def value(rows, name):
    row = rows.get(name, {})
    require(not row or set(row) == {'name', 'value'}, 'Nonliteral scope field')
    return row.get('value')


def window(scope, now):
    until = scope['until']
    limit = scope['entitlementExpiresAt']
    require(type(until) is int and type(limit) is int and type(now) is int and
            1000000000000 <= until <= min(limit, LICENSE_LIMIT) and
            0 < until - now <= MAX_WINDOW, 'Invalid isolated test window')


def isolated_template(original, scope, now):
    window(scope, now)
    rows = env_rows(original)
    require(all(value(rows, k) == v for k, v in FIXED.items()), 'Baseline mode mismatch')
    require(value(rows, MODE) in (None, 'disabled') and value(rows, UNTIL) is None and
            value(rows, WORKSPACE_KEY) not in (None, WORKSPACE), 'Not ordinary disabled candidate')
    pins = scope['pins']
    require(set(pins) == set(PINS), 'Incomplete isolated pins')
    owner = scope['owner']
    ids = [pins[k] for k in PINS]
    require(all(isinstance(x, str) and re.fullmatch(r'[A-Za-z0-9_-]{1,256}', x)
                for x in [owner, *ids]) and len(set(ids)) == 9, 'Invalid isolated resource identity')
    working = [value(rows, k) for k in PINS]
    require(all(working[:-1]) and not set(ids).intersection(working), 'Working resource overlap')
    require(owner == value(rows, OWNER), 'Owner scope changed')
    digest = hashlib.sha256(json.dumps([WORKSPACE, owner, *ids], separators=(',', ':')).encode()).hexdigest()
    require(digest == SCOPE_DIGEST, 'Isolated resource scope mismatch')
    delta = {**pins, WORKSPACE_KEY: WORKSPACE, MODE: 'isolated-test', UNTIL: str(scope['until'])}
    out = deepcopy(original)
    target = out['containers'][0]['env']
    for row in target:
        if row['name'] in delta:
            value(rows, row['name'])
            row['value'] = delta.pop(row['name'])
    target.extend({'name': k, 'value': v} for k, v in sorted(delta.items()))
    out['revision'] = scope['candidate']
    out['containers'][0]['image'] = scope['image']
    return out


def template_request(service, template, revision_id, image):
    prod, active = check_service(service)
    require(revision_name(revision_id) not in (prod, active) and DIGEST.fullmatch(image),
            'Invalid no-traffic template target')
    require(template['revision'] == revision_id and template['containers'][0]['image'] == image,
            'Wrong template identity')
    return {'name': NAME, 'etag': service['etag'], 'template': deepcopy(template)}


def execute_isolated(scope, backend, *, approved_baseline_hash,
                     clock=lambda: int(time.time()*1000), lock=release_lock):
    """Run a single bounded test and restoration using a trusted adapter.

    Backend contract: verify_authority(scope) authenticates exact PR/build,
    registry, pinned baseline, explicit owner approval, claims and profiles;
    capture() returns complete version/snapshot/templateRevision evidence;
    patch_template(request, expected) uses template-only mask (never traffic);
    move(request, expected) uses traffic-only mask; both reconcile or raise.
    preserve_recovery(scope, before, inverse) verifies a private durable receipt
    before any mutation (including original immutable image and routing);
    accept(scope) returns True/False only after actual known test outcome;
    quiesce(scope) confirms test queues/profiles preserved before restoration.
    Unknown outcomes and drift stop, never trigger blind rollback/retry.
    approved_baseline_hash must come from the existing pinned approved_hash(),
    not from the supplied scope. verify_working checks restored device use.
    The ordinary CLI is intentionally not connected to this function.
    """
    s = deepcopy(scope)
    with lock():
        window(s, clock())
        names = [revision_name(s[k]) for k in ('production', 'previous', 'candidate', 'restore')]
        require(len(set(names)) == 4 and DIGEST.fullmatch(s['image']), 'Overlapping release targets')
        prod, old, new, restore = names
        require(s['commit'] == TARGET_COMMIT and new.endswith('-'+TARGET_COMMIT[:7]) and
                re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', s['buildId']),
                'Wrong isolated release identity')
        require(s['originalConfigHash'] == approved_baseline_hash, 'Approved baseline mismatch')
        require(backend.verify_authority(deepcopy(s)) == s, 'Exact independent approval required')
        before = backend.capture()
        original = deepcopy(before['version']['template'])
        initial = before['snapshot']
        require(before['templateRevision'] == old and original['revision'] == old and
                new not in initial['revisions'] and restore not in initial['revisions'], 'Unexpected initial template')
        old_rev = revision(initial, old, fingerprint=s['originalRevisionHash'], health=True)
        prod_rev = revision(initial, prod)
        uid = before['version']['uid']
        require(bool(uid), 'Missing service identity')
        test = isolated_template(original, s, clock())
        inverse = deepcopy(original)
        inverse['revision'] = restore
        inverse['containers'][0]['image'] = old_rev['image']
        require(config_hash(test) == s['testTemplateHash'] and
                config_hash(original) == s['originalTemplateHash'], 'Unapproved template')

        def verify(c, tag, template, config, name, image, revhash, healthy=False):
            raw, snap = c['version'], c['snapshot']
            require(raw['uid'] == uid and check_service(raw) == (prod, tag) and
                    raw['template'] == template and c['templateRevision'] == name and
                    config_hash(snap['serviceConfiguration']) == config and
                    snap['traffic'] == raw['traffic'], 'Unexpected protected state')
            revision(snap, prod, prod_rev['image'], config_hash(prod_rev['configuration']))
            revision(snap, old, old_rev['image'], s['originalRevisionHash'])
            revision(snap, name, image, revhash)
            if tag == new:
                revision(snap, new, s['image'], s['testRevisionHash'])
            if healthy:
                revision(snap, tag, health=True)

        def unchanged(c):
            require(backend.capture() == c, 'State changed before mutation')

        def patch(c, template, name, image):
            unchanged(c)
            backend.patch_template(template_request(c['version'], template, name, image), c)
            return backend.capture()

        def move(c, source, target):
            unchanged(c)
            request = move_request(c['version'], {'action': 'move_candidate_tag_only',
                'tag': TAG, 'from': source, 'to': target})
            backend.move(request, c)
            return backend.capture()

        verify(before, old, original, s['originalConfigHash'], old, old_rev['image'],
               s['originalRevisionHash'], True)
        require(backend.preserve_recovery(deepcopy(s), deepcopy(before), deepcopy(inverse)) is True,
                'Private recovery receipt not established')
        window(s, clock())
        staged = patch(before, test, new, s['image'])
        verify(staged, old, test, s['testConfigHash'], new, s['image'], s['testRevisionHash'], True)
        # If the window expired during staging, restore without exposing the test.
        activated = False
        passed = False
        try:
            window(s, clock())
        except ValueError:
            pass
        else:
            active = move(staged, old, new)
            activated = True
            verify(active, new, test, s['testConfigHash'], new, s['image'], s['testRevisionHash'])
            proof = active['snapshot']['revisions'][new].get('health')
            require(proof in ({'revision': new, 'ok': True}, {'revision': new, 'ok': False}),
                    'Missing exact candidate health')
            if proof['ok'] and clock() < s['until']:
                passed = backend.accept(deepcopy(s))
                require(type(passed) is bool, 'Unknown acceptance outcome')
                passed = passed and clock() < s['until']
            # No restoration if queues, profiles or writes are uncertain.
            require(backend.quiesce(deepcopy(s)) is True, 'Test state not safely preserved')
            staged = backend.capture()
            verify(staged, new, test, s['testConfigHash'], new, s['image'], s['testRevisionHash'])
        # Restore complete template first; the old tagged revision remains immutable.
        require(restore not in staged['snapshot']['revisions'], 'Restore revision already exists')
        restored = patch(staged, inverse, restore, old_rev['image'])
        verify(restored, new if activated else old, inverse, s['originalConfigHash'],
               restore, old_rev['image'], s['originalRevisionHash'])
        if activated:
            restored = move(restored, new, old)
        verify(restored, old, inverse, s['originalConfigHash'], restore, old_rev['image'],
               s['originalRevisionHash'], True)
        require(backend.verify_working(deepcopy(s)) is True, 'Working-device restoration unverified')
        return {'phase': 'restored', 'acceptancePassed': passed, 'candidate': old,
                'restoredTemplateRevision': restore, 'productionPercent': 100}
