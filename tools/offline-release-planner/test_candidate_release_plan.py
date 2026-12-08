import copy
import unittest
from candidate_release_plan import plan, PROJECT, REGION, SERVICE, REPOSITORY, TAG

COMMIT='e8103e0afdc6ef2251b32eda190d2e86697e4b6f'
PROD=SERVICE+'-00098-ln5'
OLD=SERVICE+'-pr298-7df936d'
NEW=SERVICE+'-pr299-e8103e0'
IMAGE=REPOSITORY+'@sha256:'+'0e823462504257f41d9c79879d4def780d7f64969a141af5fc6cd39704a00a1e'
CFG={'syntheticFixture':True,'serviceAccount':'candidate-fixture','settings':{'mode':'candidate'}}

def fixture():
    def rev(name, image, cfg):
        return {'name':name,'image':image,'configuration':copy.deepcopy(cfg),'ready':True,'health':{'revision':name,'ok':True}}
    def snap(tag, include_new):
        revs={PROD:rev(PROD,REPOSITORY+'@sha256:'+'1'*64,{'syntheticProduction':True}),OLD:rev(OLD,REPOSITORY+'@sha256:'+'2'*64,CFG)}
        if include_new: revs[NEW]=rev(NEW,IMAGE,CFG)
        return {'traffic':[{'revision':PROD,'percent':100},{'revision':tag,'tag':TAG,'percent':0}], 'revisions':revs,'serviceConfiguration':copy.deepcopy(CFG),'latestReadyRevision':OLD}
    return {'schemaVersion':1,'target':{'project':PROJECT,'region':REGION,'service':SERVICE},'commit':COMMIT,'build':{'id':'6cd6eedc-75ee-49b3-8dee-8cd58b6578a6','status':'SUCCESS','commit':COMMIT,'project':PROJECT},'mergeEvidence':{'commit':COMMIT,'protectedMerge':True,'ciPassed':True,'preservationPassed':True},'registry':{'tag':REPOSITORY+':'+COMMIT,'image':IMAGE},'candidateRevision':NEW,'approvedConfiguration':copy.deepcopy(CFG),'before':snap(OLD,False),'staged':snap(OLD,True),'activated':snap(NEW,True),'rolledBack':snap(OLD,True)}

class PlannerTests(unittest.TestCase):
    def test_phases(self):
        for phase in ('preflight','staged','activated','rollbackNeeded','rolledBack'):
            with self.subTest(phase=phase):
                e=fixture(); e['phase']=phase; r=plan(e)
                self.assertFalse(r['liveExecutionAuthorized']); self.assertEqual(r['productionPercent'],100)
                self.assertEqual(r['rollbackPlan'][1]['to'],OLD)
    def test_failed_activation_can_plan_rollback(self):
        e=fixture(); e['phase']='rolledBack'; e['activated']['revisions'][NEW]['ready']=False; e['activated']['revisions'][NEW]['health']['ok']=False
        self.assertEqual(plan(e)['phase'],'rolledBack')
    def test_stop_conditions(self):
        cases=[('wrong project',lambda e:e['target'].update(project='wrong')),('wrong commit',lambda e:e['build'].update(commit='a'*40)),('failed build',lambda e:e['build'].update(status='FAILURE')),('missing preservation',lambda e:e['mergeEvidence'].update(preservationPassed=False)),('wrong tag',lambda e:e['registry'].update(tag=REPOSITORY+':latest')),('mutable image',lambda e:e['registry'].update(image=REPOSITORY+':latest')),('drift',lambda e:e['before']['serviceConfiguration'].update(unapproved=True)),('traffic shift',lambda e:e['before']['traffic'][0].update(percent=99)),('extra tag',lambda e:e['before']['traffic'].append({'revision':OLD,'tag':'other'})),('floating traffic',lambda e:e['before']['traffic'][0].update(latestRevision=True)),('prior unhealthy',lambda e:e['before']['revisions'][OLD]['health'].update(ok=False)),('named revision not ready',lambda e:(e.update(phase='staged'),e['staged']['revisions'][NEW].update(ready=False))),('digest mismatch',lambda e:(e.update(phase='staged'),e['staged']['revisions'][NEW].update(image=REPOSITORY+'@sha256:'+'f'*64))),('candidate health failure',lambda e:(e.update(phase='activated'),e['activated']['revisions'][NEW]['health'].update(ok=False))),('health wrong revision',lambda e:(e.update(phase='activated'),e['activated']['revisions'][NEW]['health'].update(revision=OLD))),('production drift',lambda e:(e.update(phase='activated'),e['activated']['revisions'][PROD]['configuration'].update(changed=True))),('rollback tag not restored',lambda e:(e.update(phase='rolledBack'),e['rolledBack']['traffic'][1].update(revision=NEW))),('rollback health failed',lambda e:(e.update(phase='rolledBack'),e['rolledBack']['revisions'][OLD]['health'].update(ok=False)))]
        for name,mutate in cases:
            with self.subTest(name=name):
                e=fixture(); mutate(e)
                with self.assertRaises(ValueError): plan(e)

if __name__=='__main__': unittest.main(verbosity=2)
