"""Trusted-side decision logic only. No live transport or credentials."""
import re
from preservation_approval_gate import allowed as approval_allowed
CONTEXT = 'frn/feature-preservation'
FEATURES = {'tolls-setting','tolls-optimizer','tolls-maps','field-insertion','home-garmin','field-garmin'}
KNOWN_ABSENT = FEATURES - {'home-garmin'}

def valid_target(t, pr):
    return (isinstance(t,dict) and type(t.get('pr')) is int and t['pr']==pr
            and all(isinstance(t.get(k),str) and re.fullmatch('[0-9a-f]{40}',t[k]) for k in ('base','head','main','merge'))
            and t.get('mergeable') is True and t['base']==t['main'])

def valid_report(result,t,approval_api=None):
    if not isinstance(result,dict) or result.get('result')!='eligible-for-review' or result.get('fresh') is not True or result.get('up_to_date') is not True or result.get('published') is not False:
        return False
    if result.get('protected_changes') != [] and (approval_api is None or not approval_allowed(t,result,approval_api)):
        return False
    r=result.get('report')
    if not isinstance(r,dict) or r.get('base')!=t['main'] or r.get('head')!=t['merge'] or r.get('pass') is not True or r.get('issues')!=[]:
        return False
    b,h=r.get('base_observations'),r.get('head_observations')
    if not isinstance(b,dict) or not isinstance(h,dict) or set(b)!=FEATURES or set(h)!=FEATURES: return False
    unresolved=set(); restored=set()
    for name in FEATURES:
        if not isinstance(b[name],dict) or not isinstance(h[name],dict): return False
        prev,cur=b[name].get('state'),h[name].get('state')
        if prev=='pass' and cur=='pass': continue
        if prev=='absent' and name in KNOWN_ABSENT:
            if cur=='absent': unresolved.add(name); continue
            if cur=='pass': restored.add(name); continue
        return False
    for key,expected in [('unresolved',unresolved),('restored',restored)]:
        value=r.get(key)
        if not isinstance(value,list) or any(not isinstance(x,str) for x in value) or len(value)!=len(expected) or set(value)!=expected: return False
    return True

def evaluate_and_publish(pr, snapshot, run_trusted_check, send_status):
    """Callbacks are trusted controller dependencies, never request-supplied.
    Transport intentionally absent. Success is tied to the tested merge SHA;
    actual GitHub required-check behavior must be confirmed before activation.
    """
    if type(pr) is not int or pr<=0: return 'blocked: invalid PR'
    try:
        before=snapshot(pr)
        if not valid_target(before,pr): return 'blocked: stale or invalid target'
        # Mark the exact candidate pending before evaluating it.
        send_status(before['merge'],CONTEXT,'pending','Independent verification in progress')
        tested,result=run_trusted_check(pr)
        after=snapshot(pr)
        if before!=tested or before!=after or not valid_target(after,pr): return 'blocked: target changed'
        passed=valid_report(result,before)
        send_status(before['merge'],CONTEXT,'success' if passed else 'failure','Independent feature probes passed' if passed else 'Independent feature verification blocked')
        return 'passed' if passed else 'blocked: check failed'
    except Exception:
        # A missing final result cannot grant success; never substitute a pass.
        return 'blocked: verification or transport error'
