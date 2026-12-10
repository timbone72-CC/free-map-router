"""Offline transaction tests; no real provider, approval or device access."""
from contextlib import contextmanager
from copy import deepcopy
import hashlib
import json
import unittest
from unittest.mock import patch

from candidate_release_plan import REPOSITORY, config_hash
from cloud_release_transport import NAME, TYPE, TAG, check_service
import isolated_release as ir

NOW = ir.LICENSE_LIMIT - 3600000
OLD = 'fmr-route-optimizer-working'
PROD = 'fmr-route-optimizer-production'
NEW = 'fmr-route-optimizer-pr312-9cc9139'
RESTORE = 'fmr-route-optimizer-restore-312'
OLD_IMAGE = REPOSITORY + '@sha256:' + 'a'*64
NEW_IMAGE = REPOSITORY + '@sha256:' + 'b'*64


def cfg(template):
    obj = deepcopy(template)
    obj.pop('revision')
    obj['containers'][0].pop('image')
    return obj


class Fake:
    def __init__(self):
        self.now = NOW
        self.events = []
        self.locked = False
        self.pass_test = True
        self.health = True
        self.safe = True
        self.working = True
        self.approve = True
        self.recovery = True
        self.expire_accept = False
        self.expire_stage = False
        self.unknown = None
        self.drift = None
        rows = {**ir.FIXED, **{k: 'working-'+str(i) for i,k in enumerate(ir.PINS[:-1])},
                ir.OWNER:'same-owner', ir.WORKSPACE_KEY:'working', ir.MODE:'disabled'}
        template = {'revision':OLD, 'serviceAccount':'same-service-account', 'containers':[
            {'image':OLD_IMAGE, 'env':[{'name':k,'value':v} for k,v in rows.items()] +
             [{'name':'SECRET','valueSource':{'secretKeyRef':{'secret':'existing','version':'2'}}}]}]}
        pins = {k:'isolated-'+str(i) for i,k in enumerate(ir.PINS)}
        self.digest = hashlib.sha256(json.dumps([ir.WORKSPACE,'same-owner',*pins.values()],separators=(',',':')).encode()).hexdigest()
        self.scope = dict(production=PROD, previous=OLD, candidate=NEW, restore=RESTORE,
            image=NEW_IMAGE, owner='same-owner', pins=pins, until=NOW+60000,
            entitlementExpiresAt=ir.LICENSE_LIMIT, commit=ir.TARGET_COMMIT,
            buildId='12345678-1234-1234-1234-123456789abc', originalTemplateHash=config_hash(template),
            originalConfigHash=config_hash(cfg(template)), originalRevisionHash=config_hash(cfg(template)))
        with patch.object(ir,'SCOPE_DIGEST',self.digest):
            test = ir.isolated_template(template,self.scope,NOW)
        self.scope.update(testTemplateHash=config_hash(test), testConfigHash=config_hash(cfg(test)),
                          testRevisionHash=config_hash(cfg(test)))
        traffic = [{'type':TYPE,'revision':PROD,'percent':100},{'type':TYPE,'revision':OLD,'percent':0,'tag':TAG}]
        self.raw = dict(name=NAME, uid='uid', etag='0', generation='0', observedGeneration='0',
                        traffic=traffic, trafficStatuses=deepcopy(traffic), template=template)
        self.revs = {OLD:self.rev(template),PROD:{'name':PROD,'image':OLD_IMAGE,'ready':True,'configuration':{'production':True}}}
        self.revs[OLD]['health'] = {'revision':OLD,'ok':True}
        self.original = deepcopy(template)

    @staticmethod
    def rev(template):
        return {'name':template['revision'],'image':template['containers'][0]['image'],
                'ready':True,'configuration':cfg(template)}

    @contextmanager
    def lock(self):
        assert not self.locked
        self.locked=True
        try:
            yield
        finally:
            self.locked=False

    def verify_authority(self,s):
        assert self.locked
        self.events.append('authorize')
        return deepcopy(s) if self.approve else {}

    def capture(self):
        assert self.locked
        return deepcopy({'version':self.raw,'templateRevision':self.raw['template']['revision'],
                         'snapshot':{'serviceConfiguration':cfg(self.raw['template']),
                                     'traffic':self.raw['traffic'],'revisions':self.revs}})

    def bump(self):
        for k in ('etag','generation','observedGeneration'):
            self.raw[k] = str(int(self.raw[k])+1)

    def preserve_recovery(self,scope,before,inverse):
        assert self.locked and before==self.capture()
        assert cfg(inverse)==cfg(self.original)
        assert inverse['revision']==RESTORE
        self.events.append('recovery')
        return self.recovery

    def patch_template(self,request,expected):
        assert self.locked and expected==self.capture()
        assert set(request)=={'name','etag','template'}
        assert request['etag']==self.raw['etag']
        t=deepcopy(request['template']); name=t['revision']
        self.events.append('stage' if name==NEW else 'restore-template')
        if self.unknown==self.events[-1]:
            raise RuntimeError('unknown mutation outcome')
        self.raw['template']=t
        self.revs[name]=self.rev(t)
        if name==NEW and self.expire_stage:
            self.now=self.scope['until']
        if name==NEW and self.drift=='stage':
            self.revs[PROD]['configuration']['production']=False
        self.bump()

    def move(self,request,expected):
        assert self.locked and expected==self.capture()
        assert set(request)=={'name','etag','traffic'}
        assert request['etag']==self.raw['etag']
        self.raw['traffic']=deepcopy(request['traffic'])
        self.raw['trafficStatuses']=deepcopy(request['traffic'])
        _,tag=check_service(self.raw)
        self.events.append('activate' if tag==NEW else 'restore-tag')
        self.revs[tag]['health']={'revision':tag,'ok':self.health if tag==NEW else True}
        self.bump()

    def accept(self,scope):
        assert self.locked
        self.events.append('accept')
        if self.unknown=='accept':
            raise RuntimeError('unknown acceptance')
        if self.expire_accept:
            self.now=self.scope['until']
        return self.pass_test

    def quiesce(self,scope):
        assert self.locked
        self.events.append('quiesce')
        return self.safe

    def verify_working(self,scope):
        assert self.locked
        self.events.append('working')
        return self.working

    def run(self, use_pin=True, baseline=None):
        with patch.object(ir,'SCOPE_DIGEST',self.digest if use_pin else ir.SCOPE_DIGEST):
            return ir.execute_isolated(self.scope,self,approved_baseline_hash=baseline or self.scope['originalConfigHash'],
                                      clock=lambda:self.now,lock=self.lock)


class TransactionTests(unittest.TestCase):
    def test_success_restores_full_config_and_original_tag(self):
        f=Fake(); r=f.run()
        self.assertTrue(r['acceptancePassed'])
        self.assertEqual(f.events,['authorize','recovery','stage','activate','accept','quiesce','restore-template','restore-tag','working'])
        self.assertEqual(check_service(f.raw),(PROD,OLD))
        self.assertEqual(cfg(f.raw['template']),cfg(f.original))
        self.assertEqual(f.raw['template']['containers'][0]['image'],OLD_IMAGE)
        self.assertEqual(f.raw['template']['revision'],RESTORE)
        self.assertFalse(f.locked)

    def test_known_failed_acceptance_restores(self):
        f=Fake(); f.pass_test=False
        self.assertFalse(f.run()['acceptancePassed']); self.assertEqual(check_service(f.raw),(PROD,OLD))

    def test_known_health_failure_restores(self):
        f=Fake(); f.health=False
        self.assertFalse(f.run()['acceptancePassed']); self.assertNotIn('accept',f.events)
        self.assertEqual(check_service(f.raw),(PROD,OLD))

    def test_expired_preflight_stops(self):
        f=Fake(); f.now=f.scope['until']
        with self.assertRaises(ValueError): f.run()
        self.assertEqual(f.events,[])

    def test_expired_during_stage_restores_without_tag_move(self):
        f=Fake(); f.expire_stage=True
        self.assertFalse(f.run()['acceptancePassed'])
        self.assertEqual(f.events,['authorize','recovery','stage','restore-template','working'])

    def test_pin_not_mocked_rejects_fixture(self):
        f=Fake()
        with self.assertRaisesRegex(ValueError,'scope mismatch'): f.run(use_pin=False)
        self.assertEqual(f.events,['authorize'])

    def test_working_overlap_stops(self):
        f=Fake(); f.scope['pins'][ir.PINS[0]]='working-0'
        with self.assertRaisesRegex(ValueError,'overlap'): f.run()
        self.assertEqual(f.events,['authorize'])

    def test_wrong_approval_stops(self):
        f=Fake(); f.approve=False
        with self.assertRaisesRegex(ValueError,'approval'): f.run()
        self.assertEqual(f.events,['authorize'])

    def test_baseline_mismatch_stops(self):
        f=Fake()
        with self.assertRaisesRegex(ValueError,'baseline'): f.run(baseline='0'*64)
        self.assertEqual(f.events,[])

    def test_config_hash_mismatch_stops(self):
        f=Fake(); f.scope['testTemplateHash']='0'*64
        with self.assertRaisesRegex(ValueError,'Unapproved template'): f.run()
        self.assertEqual(f.events,['authorize'])

    def test_missing_recovery_receipt_stops(self):
        f=Fake(); f.recovery=False
        with self.assertRaisesRegex(ValueError,'recovery receipt'): f.run()
        self.assertEqual(f.events,['authorize','recovery'])

    def test_expired_during_acceptance_not_accepted_but_restores(self):
        f=Fake(); f.expire_accept=True
        self.assertFalse(f.run()['acceptancePassed'])
        self.assertEqual(check_service(f.raw),(PROD,OLD))

    def test_unknown_staging_no_retry(self):
        f=Fake(); f.unknown='stage'
        with self.assertRaises(RuntimeError): f.run()
        self.assertEqual(f.events,['authorize','recovery','stage']); self.assertFalse(f.locked)

    def test_drift_stops_before_activation(self):
        f=Fake(); f.drift='stage'
        with self.assertRaisesRegex(ValueError,'configuration drift'): f.run()
        self.assertEqual(f.events,['authorize','recovery','stage'])

    def test_unknown_acceptance_no_blind_restore(self):
        f=Fake(); f.unknown='accept'
        with self.assertRaises(RuntimeError): f.run()
        self.assertEqual(f.events,['authorize','recovery','stage','activate','accept'])

    def test_unsettled_queues_stop_restore(self):
        f=Fake(); f.safe=False
        with self.assertRaisesRegex(ValueError,'not safely preserved'): f.run()
        self.assertNotIn('restore-template',f.events)

    def test_unknown_restore_no_retry(self):
        f=Fake(); f.unknown='restore-template'
        with self.assertRaises(RuntimeError): f.run()
        self.assertEqual(f.events[-1],'restore-template'); self.assertNotIn('restore-tag',f.events)

    def test_working_acceptance_required(self):
        f=Fake(); f.working=False
        with self.assertRaisesRegex(ValueError,'Working-device'): f.run()
        self.assertEqual(check_service(f.raw),(PROD,OLD))

    def test_wrong_commit_stops(self):
        f=Fake(); f.scope['commit']='0'*40
        with self.assertRaisesRegex(ValueError,'release identity'): f.run()
        self.assertEqual(f.events,[])

    def test_secret_reference_and_non_env_fields_preserved(self):
        f=Fake()
        with patch.object(ir,'SCOPE_DIGEST',f.digest): t=ir.isolated_template(f.original,f.scope,NOW)
        self.assertEqual(t['containers'][0]['env'][len(f.original['containers'][0]['env'])-1],f.original['containers'][0]['env'][-1])
        self.assertEqual(t['serviceAccount'],f.original['serviceAccount'])

    def test_wrong_mode_stops(self):
        f=Fake(); next(r for r in f.raw['template']['containers'][0]['env'] if r['name']=='FMR_AUTH_MODE')['value']='production'
        with self.assertRaisesRegex(ValueError,'mode mismatch'): f.run()
        self.assertEqual(f.events,['authorize'])


if __name__=='__main__': unittest.main()
