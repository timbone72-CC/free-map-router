"""Offline adapter integration: real coordinator/transport/receipts, simulated I/O."""
from copy import deepcopy
import hashlib
import json
import io
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from candidate_release_plan import SERVICE, REPOSITORY, config_hash
from cloud_release_transport import NAME, TAG, check_service
from collect_cloud_evidence import normalized_service
from release_cli import fresh_identity, run as normal_run
from cloud_release_backend import CloudBackend
from release_identity_adapter import REPO, WORKFLOW_ID, VERIFIER_LOGIN, VERIFIER_ID
import isolated_cloud as ic
import isolated_release as ir
from test_isolated_release import Fake, NOW, OLD, PROD, NEW, OLD_IMAGE, NEW_IMAGE


class Platform(ic.IsolatedTransport):
    def __init__(self):
        super().__init__('owner@example.test', sleep=lambda _:None)
        f=Fake(); self.raw=f.raw
        self.raw['template']['containers'][0]['env'].append({'name':'FMR_ALLOWED_EMAIL','value':self.account})
        self.scope={k:f.scope[k] for k in ('owner','pins','until','entitlementExpiresAt','buildId','commit','production','previous','candidate')}
        self.scope.update(account=self.account,restore=ic.RESTORE)
        self.digest=f.digest; self.writes=[]; self.revisions={OLD:deepcopy(self.raw['template']),PROD:deepcopy(self.raw['template'])}
        self.revisions[PROD]['revision']=PROD
        self.fail_health=False; self.fail_patch=False; self.docs={}
        def doc(path,key,value):
            self.docs[path]={'name':ic.ROOT+path,'updateTime':'2026-12-10T05:00:00Z','fields':{key:{'stringValue':json.dumps(value)}}}
        p=self.scope['pins']; owner=self.scope['owner']; w=ir.WORKSPACE
        self.ws='fmr_workspaces/candidate-'+w
        state={'workspace':dict(schemaVersion=1,environment='candidate',workspaceId=w,ownerSubject=owner,status='active'),
               'memberships':[dict(workspaceId=w,subject=owner,role='owner',status='active')],
               'resources':dict(grantSubject=owner,folderId=p[ir.PINS[0]],fileIds=dict(zip(('backup','corrections','gigHandoff','manualWork','routeOrder','workbookInbox'),(p[k] for k in ir.PINS[1:7])))),
               'sharedSyncFileId':p[ir.PINS[-2]],'activeRouteFileId':p[ir.PINS[-1]],'devices':[],
               'entitlements':dict(schemaVersion=1,status='active',expiresAt=self.scope['entitlementExpiresAt'],userAllowance=1,deviceAllowance=2,
                                   features=['routing','googleOptimize','permanentSync','workbook'])}
        doc(self.ws,'state',state)
        for pin in p.values():
            doc('fmr_workspace_resource_claims/'+hashlib.sha256(pin.encode()).hexdigest(),'claim',
                dict(schemaVersion=1,environment='candidate',workspaceId=w,resourceId=pin))
        doc('fmr_auth_grants/candidate','state',dict(active=dict(subject=owner,email=self.account,generation='a'*43,version='1'),reconnect=False,pending=None))
        self.approved=config_hash(normalized_service(self.v1()))

    def _token(self): return 'offline-token'
    def read_doc(self,path): return deepcopy(self.docs.get(path))
    def _api(self,path,token,body=None):
        assert token=='offline-token'
        if body is None:
            assert path==NAME
            return deepcopy(self.raw)
        assert body['name']==NAME and body['etag']==self.raw['etag']
        self.writes.append(path)
        if path==NAME+'?updateMask=template&allowMissing=false':
            assert set(body)=={'name','etag','template'}
            if self.fail_patch: raise RuntimeError('unknown operation')
            self.raw['template']=deepcopy(body['template']); self.revisions[body['template']['revision']]=deepcopy(body['template'])
        elif path==NAME+'?updateMask=traffic&allowMissing=false':
            assert set(body)=={'name','etag','traffic'}
            self.raw['traffic']=deepcopy(body['traffic']);self.raw['trafficStatuses']=deepcopy(body['traffic'])
        else: raise AssertionError(path)
        for k in ('etag','generation','observedGeneration'): self.raw[k]=str(int(self.raw[k])+1)
        assert check_service(self.raw)[0]==PROD
        return dict(name='projects/free-map-router/locations/us-central1/operations/fake-op',done=True)

    def v1(self):
        t=deepcopy(self.raw['template']); name=t.pop('revision')
        traffic=[dict(revisionName=x['revision'],percent=x.get('percent',0),**({'tag':x['tag']} if 'tag' in x else {})) for x in self.raw['traffic']]
        return {'metadata':{'name':SERVICE},'spec':{'template':{'metadata':{'name':name},'spec':t},'traffic':traffic},'status':{'traffic':deepcopy(traffic)}}

    def read(self,args):
        args=[x for x in args if not x.startswith('--account=')]
        if args[:3]==['run','services','describe']: return self.v1()
        if args[:3]==['run','revisions','list']: return [{'metadata':{'name':k}} for k in self.revisions]
        if args[:3]==['run','revisions','describe']:
            t=deepcopy(self.revisions[args[3]]); name=t.pop('revision')
            return dict(metadata={'name':name},spec=t,status={'imageDigest':t['containers'][0]['image'],'conditions':[dict(type='Ready',status='True')]})
        if args[:3]==['artifacts','docker','images']:
            return {'image_summary':{'fully_qualified_digest':NEW_IMAGE if args[-1].endswith(':'+ir.TARGET_COMMIT) else OLD_IMAGE}}
        if args[:2]==['builds','describe']:
            return dict(id=self.scope['buildId'],projectId='free-map-router',status='SUCCESS',substitutions={'COMMIT_SHA':ir.TARGET_COMMIT},createTime='2026-12-10T04:58:00Z',finishTime='2026-12-10T04:59:00Z')
        raise AssertionError(args)

    def gh(self,path):
        head='32b66774c8e77f24b5d0d74e36da9f3bd73fdcee'; start='2026-12-10T04:50:00Z'; end='2026-12-10T04:54:00Z'
        if path=='branches/main/protection':
            return dict(required_status_checks=dict(strict=True,checks=[dict(context='verify',app_id=15368),dict(context='frn/feature-preservation',app_id=6059437)]),enforce_admins={'enabled':True},allow_force_pushes={'enabled':False},allow_deletions={'enabled':False})
        if path=='pulls/312':
            return dict(number=312,base=dict(repo=dict(full_name=REPO),ref='main'),head=dict(repo=dict(full_name=REPO),sha=head),merge_commit_sha=ir.TARGET_COMMIT,merged=True,state='closed',merged_at='2026-12-10T04:57:19Z')
        if path.startswith('actions/workflows/'):
            return dict(total_count=1,workflow_runs=[dict(id=1,workflow_id=WORKFLOW_ID,status='completed',conclusion='success',head_sha=head,event='pull_request',created_at=start,updated_at=end)])
        if '/check-runs?' in path:
            return dict(total_count=1,check_runs=[dict(head_sha=head,name='verify',status='completed',conclusion='success',app={'id':15368,'slug':'github-actions'},started_at=start,completed_at=end)])
        status=dict(id=1,context='frn/feature-preservation',state='success',created_at=end,updated_at=end)
        if '/status?' in path: return dict(total_count=1,sha=head,statuses=[status])
        if '/statuses?' in path: return [dict(status,creator=dict(login=VERIFIER_LOGIN,id=VERIFIER_ID))]
        if path=='compare/'+ir.TARGET_COMMIT+'...main':return dict(status='ahead',merge_base_commit={'sha':ir.TARGET_COMMIT})
        raise AssertionError(path)

    def identity(self):return fresh_identity(312,self.scope['buildId'],self.read,self.gh)
    def probe(self,raw,name,read):return dict(revision=name,ok=not(self.fail_health and name==NEW))


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.c=Platform(); self.temp=TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.directory=Path(self.temp.name);self.directory.chmod(0o700)
        self.answer='PASS';self.owner=True;self.quiet=True;self.working=True
        self.p=patch.object(ir,'SCOPE_DIGEST',self.c.digest);self.p.start();self.addCleanup(self.p.stop)
        self.b=ic.IsolatedBackend(self.c.scope,self.c,self.c.read,self.c.identity,self.c.probe,self.ask,
                                  directory=self.directory,clock=lambda:NOW,read_doc=self.c.read_doc)
    def ask(self,prompt):
        if 'RELEASE ISOLATED ' in prompt:return prompt.split('Type ')[-1].removesuffix(': ') if self.owner else 'NO'
        if 'PASS or FAIL' in prompt:return self.answer
        if 'PRESERVED' in prompt:return 'PRESERVED' if self.quiet else 'NO'
        if 'WORKING' in prompt:return 'WORKING' if self.working else 'NO'
        raise AssertionError(prompt)
    def prepare(self):self.b.reviewed=self.b.prepare(self.c.approved);return self.b.reviewed[0]
    def execute(self):
        scope=self.prepare()
        from release_lock import _locked_home
        return ir.execute_isolated(scope,self.b,approved_baseline_hash=self.c.approved,clock=lambda:NOW,lock=lambda:_locked_home(self.directory))
    def test_real_adapter_transaction_and_receipts(self):
        result=self.execute();self.assertTrue(result['acceptancePassed']);self.assertEqual(check_service(self.c.raw),(PROD,OLD))
        self.assertEqual([x.split('?')[1] for x in self.c.writes],['updateMask=template&allowMissing=false','updateMask=traffic&allowMissing=false','updateMask=template&allowMissing=false','updateMask=traffic&allowMissing=false'])
        self.assertEqual(config_hash(normalized_service(self.c.v1())),self.c.approved)
        r=ic.private_read(self.directory/'pr312-isolated-recovery.json');self.assertEqual(r['before']['version']['template']['revision'],OLD)
        receipt=ic.load_restoration(self.directory/'pr312-isolated-restored.json',PROD,OLD,self.c.approved)
        self.assertEqual(receipt['template'],ic.RESTORE)
        normal_scope=dict(self.c.scope,candidate=SERVICE+'-next-release',restoration=receipt)
        backend=CloudBackend(scope=normal_scope,expected_hash=self.c.approved,authorize=lambda _:None,transport=self.c,read=self.c.read,probe=self.c.probe)
        self.assertEqual(backend._capture()['templateRevision'],ic.RESTORE)
        del backend.scope['restoration']
        with self.assertRaisesRegex(ValueError,'Unexpected template'):backend._capture()
    def test_preflight_read_only(self):
        scope=self.prepare();self.assertEqual(self.c.writes,[]);self.assertEqual(list(self.directory.iterdir()),[]);self.assertEqual(scope['claimProof']['availableSeats'],2)
    def test_owner_denial(self):
        self.owner=False
        with self.assertRaisesRegex(ValueError,'owner approval'):self.execute()
        self.assertEqual(self.c.writes,[])
    def test_bad_claim(self):
        path=next(k for k in self.c.docs if 'resource_claims/' in k);self.c.docs.pop(path)
        with self.assertRaises(ValueError):self.prepare()
        self.assertEqual(self.c.writes,[])
    def test_known_health_failure_restores(self):
        self.c.fail_health=True;self.assertFalse(self.execute()['acceptancePassed']);self.assertEqual(check_service(self.c.raw),(PROD,OLD))
    def test_unknown_operation_leaves_receipt_no_retry(self):
        self.c.fail_patch=True
        with self.assertRaisesRegex(RuntimeError,'unknown operation'):self.execute()
        self.assertEqual(len(self.c.writes),1);self.assertTrue((self.directory/'pr312-isolated-recovery.json').exists())
        self.assertFalse((self.directory/'pr312-isolated-restored.json').exists())
    def test_no_overwrite_recovery(self):
        ic.save_receipt(self.directory,'pr312-isolated-recovery.json',{'old':True})
        with self.assertRaises(FileExistsError):self.execute()
        self.assertEqual(self.c.writes,[])
    def test_unsettled_test_state_stops(self):
        self.quiet=False
        with self.assertRaisesRegex(ValueError,'not safely preserved'):self.execute()
        self.assertEqual(len(self.c.writes),2)
    def test_untrusted_publisher_stops(self):
        gh=self.c.gh
        def bad(path):
            r=gh(path)
            if '/statuses?' in path:r[0]['creator']['id']=2
            return r
        self.c.gh=bad
        with self.assertRaisesRegex(ValueError,'Wrong preservation publisher'):self.prepare()
        self.assertEqual(self.c.writes,[])
    def test_receipt_mode_required(self):
        path=self.directory/'unsafe.json';path.write_text('{}');path.chmod(0o644)
        with self.assertRaisesRegex(ValueError,'Unsafe private'):ic.private_read(path)
    def test_mutation_guard_before_approval(self):
        with self.assertRaisesRegex(ValueError,'No durable'):self.b.patch_template({}, {})
    def normal_preflight(self, receipt=None):
        args=SimpleNamespace(pr=312,account=self.c.account,build_id=self.c.scope['buildId'],production=PROD,previous=OLD,execute=False,restoration_receipt=receipt)
        from release_lock import _locked_home
        def backend(**kw):return CloudBackend(**kw,probe=self.c.probe)
        with patch('release_cli.CloudTransport',return_value=self.c),patch('release_cli.CloudBackend',side_effect=backend),patch('release_cli.approved_hash',return_value=self.c.approved),redirect_stdout(io.StringIO()):
            return normal_run(args,gh=self.c.gh,cloud_read=self.c.read,lock=lambda:_locked_home(self.directory))
    def test_ordinary_preflight_remains_read_only(self):
        self.assertEqual(self.normal_preflight()['mode'],'read-only-preflight')
        self.assertEqual(self.c.writes,[])
    def test_explicit_receipt_rejects_wrong_config(self):
        p=self.directory/'bad.json';p.write_text(json.dumps({'secret':'not for output'}));p.chmod(0o600)
        with self.assertRaisesRegex(ValueError,'Invalid reviewed restoration receipt'):self.normal_preflight(p)
        self.assertEqual(self.c.writes,[])
    def test_exact_read_only_document_transport(self):
        path=self.c.ws; raw=json.dumps(self.c.docs[path]).encode()
        class Response(io.BytesIO):
            def geturl(self):return ic.FIRESTORE+path
        def open_url(req,timeout):
            self.assertEqual(req.get_method(),'GET');self.assertEqual(req.full_url,ic.FIRESTORE+path)
            self.assertEqual(req.headers['Authorization'],'Bearer offline-token');return Response(raw)
        self.assertEqual(ic.scoped_doc(path,'offline-token',open_url),self.c.docs[path])
        with self.assertRaisesRegex(ValueError,'Unexpected private inspection target'):
            ic.scoped_doc('../not-allowed','offline-token',open_url)
    def test_actual_cli_default_no_mutation(self):
        p=self.directory/'scope.json';p.write_text(json.dumps({k:self.c.scope[k] for k in ('owner','pins','until','entitlementExpiresAt')}));p.chmod(0o600)
        args=SimpleNamespace(account=self.c.account,scope_file=p,build_id=self.c.scope['buildId'],production=PROD,previous=OLD,execute=False)
        with patch.object(ic,'approved_hash',return_value=self.c.approved),patch.object(ic,'scoped_doc',side_effect=lambda path,token:self.c.read_doc(path)):
            from release_lock import _locked_home
            result=ic.run(args,transport=self.c,read=self.c.read,identity=self.c.identity,probe=self.c.probe,lock=lambda:_locked_home(self.directory),clock=lambda:NOW)
        self.assertFalse(result['liveExecutionAuthorized']);self.assertNotIn('pins',result['scope']);self.assertEqual(self.c.writes,[])

if __name__=='__main__':unittest.main()
