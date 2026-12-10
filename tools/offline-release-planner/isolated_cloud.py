"""Owner-operated isolated acceptance adapter. Read-only unless --execute.

Reuses existing authenticated release checks, transport and lock. No automatic
retry or resume. Private receipts never enter Git or stdout.
"""
import argparse
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import time
import urllib.error
import urllib.request

from candidate_release_plan import (DIGEST, PROJECT, REGION, REPOSITORY, SERVICE,
                                    TAG, config_hash, require, revision, revision_name)
from cloud_release_transport import CloudTransport, NAME, check_service, move_request
from collect_cloud_evidence import (gcloud_read, named_traffic, normalized_service,
                                    registry_digest, strict_json, without_image)
from isolated_release import (MODE, OWNER, PINS, TARGET_COMMIT, UNTIL, WORKSPACE,
                              WORKSPACE_KEY, env_rows, execute_isolated,
                              isolated_template, template_request, value, window)
from release_lock import release_lock
from release_procedure import approved_hash

ROOT = 'projects/free-map-router/databases/fmr-auth/documents/'
FIRESTORE = 'https://firestore.googleapis.com/v1/' + ROOT
PRIVATE_DIR = Path.home() / '.local/share/frn-acceptance/isolated-window-284'
RESTORE = SERVICE + '-restore-pr312-' + TARGET_COMMIT[:7]
NOW = lambda: int(time.time()*1000)


def private_read(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as f:
        info = os.fstat(f.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid() and
                stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1,
                'Unsafe private evidence file')
        raw = f.read(2*1024*1024+1)
        require(len(raw) <= 2*1024*1024, 'Private evidence exceeds limit')
    return strict_json(raw)


def save_receipt(directory, name, content):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        require(info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == 0o700,
                'Unsafe private recovery directory')
        require(re.fullmatch(r'[a-z0-9-]+\.json', name), 'Invalid receipt name')
        child = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
        with os.fdopen(child, 'wb') as f:
            raw = json.dumps(content, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
            require(len(raw) <= 2*1024*1024, 'Recovery receipt exceeds limit')
            f.write(raw); f.flush(); os.fsync(f.fileno())
        os.fsync(fd)
        require(private_read(Path(directory) / name) == content, 'Recovery readback mismatch')
    finally:
        os.close(fd)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("Unexpected inspection redirect")


def scoped_doc(path, token, open_url=None):
    require(re.fullmatch(r'fmr_(?:workspaces|workspace_resource_claims|drive_saves|auth_grants)/[A-Za-z0-9_-]+', path),
            'Unexpected private inspection target')
    url = FIRESTORE + path
    request = urllib.request.Request(url, headers={'Authorization': 'Bearer '+token}, method='GET')
    open_url = open_url or urllib.request.build_opener(NoRedirect()).open
    try:
        with open_url(request, timeout=30) as response:
            require(response.geturl() == url, 'Inspection redirect')
            raw = response.read(256*1024+1)
            require(len(raw) <= 256*1024, 'Inspection record too large')
            doc = strict_json(raw)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    require(doc['name'] == ROOT+path and isinstance(doc['updateTime'], str) and doc['updateTime'],
            'Inspection identity mismatch')
    return doc


def field(doc, key):
    require(doc is not None and set(doc['fields'][key]) == {'stringValue'}, 'Missing private field')
    return strict_json(doc['fields'][key]['stringValue'])


def claims(scope, original, read_doc, now):
    """Read-only check of existing exact registration, claims, grant and seats.

    Drive owner-only/app-grant receipt and isolated browser readiness are
    separately reviewed by the operator; this never reads grant secrets.
    """
    path = 'fmr_workspaces/candidate-' + WORKSPACE
    doc = read_doc(path)
    s = field(doc, 'state')
    owner, pins = scope['owner'], scope['pins']
    require(s['workspace'] == dict(schemaVersion=1, environment='candidate',
        workspaceId=WORKSPACE, ownerSubject=owner, status='active'), 'Wrong isolated workspace')
    require([m for m in s['memberships'] if m['status']=='active'] == [
        dict(workspaceId=WORKSPACE, subject=owner, role='owner', status='active')], 'Wrong active membership')
    file_ids = dict(zip(('backup','corrections','gigHandoff','manualWork','routeOrder','workbookInbox'),
                        (pins[k] for k in PINS[1:7])))
    require(s['resources']['grantSubject'] == owner and s['resources']['folderId'] == pins[PINS[0]] and
            s['resources']['fileIds'] == file_ids and s['sharedSyncFileId'] == pins[PINS[-2]] and
            s['activeRouteFileId'] == pins[PINS[-1]], 'Registered isolated resources differ')
    e = s['entitlements']
    require(e['schemaVersion']==1 and e['status']=='active' and type(e['expiresAt']) is int and
            e['expiresAt']==scope['entitlementExpiresAt'] and scope['until']<=e['expiresAt'] and
            now<e['expiresAt'] and e['userAllowance']==1 and e['deviceAllowance']==2 and
            {'routing','googleOptimize','permanentSync','workbook'} == set(e['features']) and
            not any(d['status']!='revoked' for d in s.get('devices',[])), 'Isolated license/seats unavailable')
    for k in PINS:
        pin = pins[k]
        claim = field(read_doc('fmr_workspace_resource_claims/'+hashlib.sha256(pin.encode()).hexdigest()),'claim')
        require(claim == dict(schemaVersion=1, environment='candidate', workspaceId=WORKSPACE,
                              resourceId=pin), 'Resource claim mismatch')
    env = env_rows(original)
    grant_path = 'fmr_auth_grants/candidate'
    grant_doc = read_doc(grant_path)
    grant = field(grant_doc,'state')
    require(grant['reconnect'] is False and grant['pending'] is None and
            grant['active']['subject']==owner and grant['active']['email']==value(env,'FMR_ALLOWED_EMAIL') and
            re.fullmatch(r'[A-Za-z0-9_-]{43}',grant['active']['generation']) and
            re.fullmatch(r'[1-9][0-9]{0,19}',grant['active']['version']), 'Owner grant unavailable')
    require_idle(original,read_doc)
    require(read_doc(path)==doc and read_doc(grant_path)==grant_doc, 'Private inspection changed')
    return {'workspaceVersion':doc['updateTime'],'grantVersion':grant_doc['updateTime'],
            'entitlementExpiresAt':e['expiresAt'],'availableSeats':2}


def require_idle(original, read_doc):
    for workspace in (WORKSPACE,value(env_rows(original),WORKSPACE_KEY)):
        require(re.fullmatch(r'[A-Za-z0-9_-]{1,128}',workspace),'Invalid writer scope')
        prefix = 'fmr_drive_saves/candidate-workspace-'+hashlib.sha256(workspace.encode()).hexdigest()+'-'
        for kind in ('manualWork','sharedSync','corrections','backup','handoff'):
            row = read_doc(prefix+kind)
            require(row is None or field(row,'pending') is None,'Writer reservation pending')


def projected_config(configuration, test_template, *, service):
    """Derive expected v1 non-image spec, retaining representation/order."""
    out = deepcopy(configuration)
    target = out['template']['spec'] if service else out
    rows = env_rows(target)
    approved = env_rows(test_template)
    keys = set(PINS) | {WORKSPACE_KEY, MODE, UNTIL}
    for name in keys.intersection(rows):
        value(rows,name)
        rows[name]['value'] = value(approved,name)
    target['containers'][0]['env'].extend(deepcopy(approved[name]) for name in sorted(keys-set(rows)))
    return out


class IsolatedTransport(CloudTransport):
    def patch_template(self, request, expected):
        token = self._token()
        raw = self._fresh(expected, token)
        template = request['template']
        require(request==template_request(raw,template,template['revision'],template['containers'][0]['image']),
                'Invalid template-only request')
        op = self._api(NAME+'?updateMask=template&allowMissing=false',token,request)
        path = op.get('name','')
        require(re.fullmatch(r'projects/'+PROJECT+'/locations/'+REGION+r'/operations/[a-zA-Z0-9-]+',path),
                'Unknown template operation')
        for _ in range(60):
            if op.get('done'):
                require('error' not in op,'Template operation failed; inspect')
                return path
            self.sleep(3)
            op = self._api(path,token)
        raise RuntimeError('Template outcome uncertain; inspect before retry')


class IsolatedBackend:
    def __init__(self, scope, transport, read, identity, probe, ask, *,
                 directory=PRIVATE_DIR, clock=NOW, read_doc=None):
        require(isinstance(transport,IsolatedTransport) and transport.account==scope['account'],'Wrong release transport/account')
        self.scope, self.transport, self.read = deepcopy(scope), transport, read
        self.identity, self.probe, self.ask = identity, probe, ask
        self.directory, self.clock, self.read_doc = directory, clock, read_doc
        self.health, self.key, self.authorized = {}, None, False
        self.before, self.inverse, self.test, self.completed = None, None, None, None
        self.reviewed = None
        self.routing = self.protected = None

    def capture(self):
        s = self.scope
        token = self.transport._token()
        raw = self.transport._api(NAME,token)
        prod, active = check_service(raw)
        require(prod==s['production'] and active in (s['previous'],s['candidate']) and raw['uid'], 'Wrong service routing')
        service = self.read(['run','services','describe',SERVICE,'--region='+REGION])
        protected = {k:deepcopy(raw[k]) for k in ('name','uid','labels','annotations','ingress','launchStage',
            'binaryAuthorization','customAudiences','scaling','defaultUriDisabled','iapEnabled','invokerIamDisabled') if k in raw}
        if self.protected is not None:
            require(protected==self.protected,'Protected service metadata changed')
            expected = deepcopy(self.routing)
            next(x for x in expected if x.get('tag')==TAG)['revision'] = active
            require(raw['traffic']==expected,'Unexpected traffic allocation change')
        require(named_traffic(service,'spec')==named_traffic(service,'status')==(prod,active),'Cloud routing mismatch')
        template = service['spec']['template']['metadata']['name']
        require(template==raw['template']['revision'] and template in (s['previous'],s['candidate'],s['restore']), 'Unexpected template')
        names = {r['metadata']['name'] for r in self.read(['run','revisions','list','--service='+SERVICE,'--region='+REGION])}
        needed = {prod,s['previous'],template,active}
        require(needed <= names, 'Missing named revision')
        names = needed | names.intersection({s['candidate'],s['restore']})
        revisions = {}
        for name in sorted(names):
            row = self.read(['run','revisions','describe',name,'--region='+REGION])
            require(row['metadata']['name']==name and DIGEST.fullmatch(row['status']['imageDigest']), 'Wrong revision identity')
            revisions[name] = dict(name=name,image=row['status']['imageDigest'],configuration=without_image(row),
                ready=any(x['type']=='Ready' and x['status']=='True' for x in row['status']['conditions']))
        key = (raw['etag'],active)
        if key!=self.key:
            proof = self.probe(raw,active,self.read)
            require(proof.get('revision')==active and type(proof.get('ok')) is bool,'Invalid correlated health')
            self.health[active],self.key = proof,key
        for name,proof in self.health.items():
            if name in revisions:
                revisions[name]['health'] = deepcopy(proof)
        require(self.transport._api(NAME,token)==raw,'Service changed during capture')
        return dict(version=raw,templateRevision=template,protected=protected,snapshot=dict(traffic=deepcopy(raw['traffic']),
                    serviceConfiguration=normalized_service(service),revisions=revisions))

    def prepare(self, approved):
        s = self.scope
        identity = self.identity()
        require(identity['pr']['number']==312 and identity['pr']['merge_commit_sha']==TARGET_COMMIT and
                identity['build']['commit']==TARGET_COMMIT and identity['build']['id']==s['buildId'], 'Wrong protected release build')
        s['image'] = registry_digest(self.read(['artifacts','docker','images','describe',REPOSITORY+':'+TARGET_COMMIT]))
        before = self.capture()
        snap,original = before['snapshot'],before['version']['template']
        require(before['templateRevision']==s['previous'] and check_service(before['version'])==(s['production'],s['previous']) and
                s['candidate'] not in snap['revisions'] and s['restore'] not in snap['revisions'] and
                config_hash(snap['serviceConfiguration'])==approved, 'Initial release state not approved')
        old = revision(snap,s['previous'],health=True)
        revision(snap,s['production'])
        require(registry_digest(self.read(['artifacts','docker','images','describe',old['image']]))==old['image'], 'Restore image unavailable')
        test = isolated_template(original,s,self.clock())
        s.update(originalTemplateHash=config_hash(original),originalConfigHash=approved,
                 originalRevisionHash=config_hash(old['configuration']),testTemplateHash=config_hash(test),
                 testConfigHash=config_hash(projected_config(snap['serviceConfiguration'],test,service=True)),
                 testRevisionHash=config_hash(projected_config(old['configuration'],test,service=False)))
        s['claimProof'] = self.inspect(s,original)
        return deepcopy(s),before,identity

    def inspect(self, scope, original):
        token = None if self.read_doc else self.transport._token()
        return claims(scope,original,self.read_doc or (lambda path: scoped_doc(path,token)),self.clock())

    def verify_authority(self, requested):
        self.authorized = False
        require(requested==self.scope and self.reviewed is not None,'Unreviewed isolated scope')
        scope,before,identity = self.prepare(requested['originalConfigHash'])
        require((scope,before,identity)==self.reviewed,'Preflight evidence changed')
        # User must review actual Drive metadata, pristine record/epoch,
        # owner grant and persistent isolated profiles through existing paths.
        # This is an operator gate, not a fabricated provider readback.
        phrase = 'RELEASE ISOLATED '+config_hash(scope)
        require(self.ask('Confirm off-work window, working queues settled, private Drive/epoch and two isolated profiles verified. Type '+phrase+': ')==phrase,
                'Exact owner approval missing')
        self.routing = deepcopy(before['version']['traffic'])
        self.protected = deepcopy(before['protected'])
        self.authorized = True
        return deepcopy(scope)

    def preserve_recovery(self, scope, before, inverse):
        require(self.authorized and scope==self.scope and self.capture()==before,'Recovery scope changed')
        self.test = isolated_template(before['version']['template'],scope,self.clock())
        require(self.inspect(scope,before['version']['template'])==scope['claimProof'],'Claim evidence changed after approval')
        save_receipt(self.directory,'pr312-isolated-recovery.json',dict(scope=scope,before=before,inverse=inverse))
        self.before,self.inverse = deepcopy(before),deepcopy(inverse)
        return True

    def patch_template(self, request, expected):
        require(self.authorized and self.before is not None,'No durable recovery receipt')
        name = request['template']['revision']
        target = self.test if name==self.scope['candidate'] else self.inverse
        require(request['template']==target and target is not None,'Template outside approval')
        if name==self.scope['candidate']:
            window(self.scope,self.clock())
            require(expected['version']==self.before['version'],'Staging base changed')
        else:
            require(expected['version']['template']==self.test,'Unexpected restoration base')
        self.transport.patch_template(request,expected['version'])

    def move(self, request, expected):
        require(self.authorized and self.before is not None,'No durable recovery receipt')
        s = self.scope
        _,source = check_service(expected['version'])
        target = s['candidate'] if source==s['previous'] else s['previous']
        action = dict(action='move_candidate_tag_only',tag=TAG,**{'from':source,'to':target})
        require(request==move_request(expected['version'],action),'Tag move outside approval')
        if target==s['candidate']:
            window(s,self.clock())
            require(expected['version']['template']==self.test,'Test template not staged')
        else:
            require(expected['version']['template']==self.inverse,'Original template not restored')
        self.transport.move(action,expected['version'])

    def accept(self, scope):
        answer = self.ask('Run the agreed actual-device matrix. Type PASS or FAIL when outcome is known; anything else stops: ')
        require(answer in ('PASS','FAIL'),'Unknown acceptance outcome')
        return answer=='PASS'

    def quiesce(self, scope):
        if self.ask('Preserve/settle test queues and close isolated profiles; type PRESERVED: ')!='PRESERVED':
            return False
        token = None if self.read_doc else self.transport._token()
        require_idle(self.before['version']['template'],self.read_doc or (lambda path:scoped_doc(path,token)))
        return True

    def verify_working(self, scope):
        if self.ask('Verify restored working profiles reconnect and saved data remain; type WORKING: ')!='WORKING':
            return False
        c = self.capture(); snap = c['snapshot']; old = scope['previous']
        require(check_service(c['version'])==(scope['production'],old) and c['version']['uid']==self.before['version']['uid'] and
                c['version']['template']==self.inverse and c['templateRevision']==scope['restore'] and
                config_hash(snap['serviceConfiguration'])==scope['originalConfigHash'],'Restoration changed')
        prod = self.before['snapshot']['revisions'][scope['production']]
        revision(snap,scope['production'],prod['image'],config_hash(prod['configuration']))
        previous = revision(snap,old,fingerprint=scope['originalRevisionHash'],health=True)
        revision(snap,scope['restore'],previous['image'],scope['originalRevisionHash'])
        save_receipt(self.directory,'pr312-isolated-restored.json',dict(schemaVersion=1,uid=c['version']['uid'],
            production=scope['production'],previous=old,template=scope['restore'],image=previous['image'],
            configurationHash=scope['originalConfigHash'],revisionHash=scope['originalRevisionHash']))
        self.completed = c
        return True


def load_restoration(path, production, previous, approved):
    r = private_read(path)
    require(set(r)=={'schemaVersion','uid','production','previous','template','image',
                     'configurationHash','revisionHash'} and type(r['schemaVersion']) is int and r['schemaVersion']==1 and
            re.fullmatch(r'[A-Za-z0-9_-]{1,128}',r['uid']) and r['production']==production and
            r['previous']==previous and r['template']==RESTORE and DIGEST.fullmatch(r['image']) and
            r['configurationHash']==approved and re.fullmatch(r'[0-9a-f]{64}',r['revisionHash']),
            'Invalid reviewed restoration receipt')
    return r


def validate_restoration(receipt, raw, config, revisions, production, active, previous):
    """Explicit normal release from an equivalent restored template, never tag-only rollback."""
    require(set(receipt)=={'schemaVersion','uid','production','previous','template','image',
                          'configurationHash','revisionHash'} and receipt['schemaVersion']==1 and
            receipt['uid']==raw['uid'] and raw['template']['revision']==RESTORE and receipt['production']==production and
            receipt['previous']==active==previous and receipt['template']==RESTORE and
            receipt['configurationHash']==config_hash(config), 'Restoration receipt mismatch')
    snapshot = {'revisions':revisions}
    revision(snapshot,previous,receipt['image'],receipt['revisionHash'])
    revision(snapshot,RESTORE,receipt['image'],receipt['revisionHash'])


def run(args, *, transport=None, read=None, identity=None, probe=None, ask=input, lock=release_lock, clock=NOW):
    # Lazy import reuses the existing CLI's authenticated identity path.
    from release_cli import fresh_identity
    from cloud_release_backend import correlated_health
    require(re.fullmatch(r'[^\s@]+@[^\s@]+',args.account),'Designated release account required')
    require(re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',args.build_id),'Exact build ID required')
    private = private_read(args.scope_file)
    require(set(private)=={'owner','pins','until','entitlementExpiresAt'},'Unexpected isolated scope fields')
    s = dict(private,account=args.account,buildId=args.build_id,commit=TARGET_COMMIT,
             production=revision_name(args.production),previous=revision_name(args.previous),
             candidate=SERVICE+'-pr312-'+TARGET_COMMIT[:7],restore=RESTORE)
    require(len({s[k] for k in ('production','previous','candidate','restore')})==4,'Overlapping revisions')
    window(s,clock())
    read = read or (lambda fields:gcloud_read([*fields,'--account='+args.account]))
    backend = IsolatedBackend(s,transport or IsolatedTransport(args.account),read,
        identity or (lambda:fresh_identity(312,args.build_id,read)),probe or correlated_health,ask,clock=clock)
    approved = approved_hash()
    with lock():
        backend.reviewed = backend.prepare(approved)
    scope = backend.reviewed[0]
    summary = {k:scope[k] for k in ('account','commit','buildId','production','previous','candidate','restore','image','until','originalConfigHash','testConfigHash')}
    summary['scopeHash'] = config_hash(scope)
    if not args.execute:
        return dict(mode='isolated-read-only-preflight',scope=summary,liveExecutionAuthorized=False)
    require(sys.stdin.isatty(),'Interactive owner terminal required')
    print(json.dumps(summary,indent=2))
    return execute_isolated(scope,backend,approved_baseline_hash=approved,clock=clock,lock=lock)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for key in ('scope-file','build-id','production','previous','account'):
        p.add_argument('--'+key,required=True)
    p.add_argument('--execute',action='store_true')
    try:
        result = run(p.parse_args())
        print(json.dumps(result,indent=2))
        return 1 if result.get('acceptancePassed') is False else 0
    except (Exception,KeyboardInterrupt):
        print('STOP: isolated release not confirmed. Inspect private receipt and current service; never retry a mutation blindly.',file=sys.stderr)
        return 1


if __name__=='__main__':
    raise SystemExit(main())
