#!/usr/bin/env python3
"""Read-only GitHub PR adapter. Never publishes or merges."""
import json, pathlib, re, subprocess, sys, tempfile, urllib.request
import protected_approval
from preservation_approval_gate import allowed as approval_allowed
from github_api_reader import read_api
import os
ROOT=pathlib.Path(__file__).resolve().parent
REPO='timbone72-CC/free-map-router'
URL='https://github.com/'+REPO+'.git'
ENV={'PATH':'/usr/bin:/bin','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_TERMINAL_PROMPT':'0'}
def api(path):
    request=urllib.request.Request('https://api.github.com/repos/'+REPO+'/'+path,headers={'User-Agent':'frn-preservation-dry-run','Accept':'application/vnd.github+json'})
    with urllib.request.urlopen(request,timeout=20) as response:
        return json.load(response)
def snapshot(n):
    p=api('pulls/'+str(n)); main=api('branches/main')['commit']['sha']
    if p['state']!='open' or p['draft'] or p['base']['ref']!='main' or p['base']['repo']['full_name'].lower()!=REPO.lower():
        raise ValueError('Open, non-draft PR targeting FRN main required')
    return {'pr':n,'base':p['base']['sha'],'head':p['head']['sha'],'main':main,'merge':p['merge_commit_sha'],'mergeable':p['mergeable']}
def git(d,*args):
    return subprocess.check_output(['/usr/bin/git','-C',d,*args],env=ENV,timeout=90,stderr=subprocess.PIPE).decode().strip()
def main():
    n=int(sys.argv[1]); assert n>0
    before=snapshot(n)
    print(json.dumps({'target':before}),flush=True)
    with tempfile.TemporaryDirectory(prefix='frn-check-') as d:
        git(d,'init','--bare','--quiet')
        git(d,'fetch','--quiet','--no-tags','--depth=1',URL,'refs/heads/main:refs/verify/main',f'refs/pull/{n}/head:refs/verify/head')
        base=git(d,'rev-parse','refs/verify/main'); head=git(d,'rev-parse','refs/verify/head')
        if base!=before['main'] or head!=before['head']: raise ValueError('Refs changed while fetching; retry')
        if before['mergeable'] is not True or not before['merge']:
            raise ValueError('No verifiable GitHub merge candidate')
        git(d,'fetch','--quiet','--no-tags','--depth=1',URL,f'refs/pull/{n}/merge:refs/verify/merge')
        merged=git(d,'rev-parse','refs/verify/merge')
        parents=[line.split()[1] for line in git(d,'cat-file','-p',merged).splitlines() if line.startswith('parent ')]
        exact=merged==before['merge'] and parents==[base,head]
        if not exact:
            print(json.dumps({'result':'blocked','reason':'GitHub merge ref is not based on exact current main and PR head','parents':parents,'merge':merged})); return 2
        result=subprocess.run([sys.executable,str(ROOT/'verify-pair.py'),d,base,merged],capture_output=True,text=True,timeout=45)
        if result.returncode not in (0,1) or not result.stdout: raise ValueError('Probe execution did not produce a report')
        report=json.loads(result.stdout)
        changed=git(d,'diff','--name-only',base,merged).splitlines()
        protected=[p for p in changed if p in {'CONTRACT.md','CHANGE_CONTROL_CONTRACT.md','TESTING_CONTRACT.md','REGRESSION_CHECKLIST.md','INTEGRATION_CONTRACT.md','AGENTS.md','package.json','package-lock.json'} or p.startswith('.github/workflows/')]
        after=snapshot(n)
        fresh=before==after
        evidence=None
        if len(changed)==1 and changed==protected and changed[0] in ('AGENTS.md','CONTRACT.md'):
            path=changed[0]
            evidence={'before_blob':git(d,'rev-parse',base+':'+path),'after_blob':git(d,'rev-parse',merged+':'+path)}
        candidate={'changed_paths':changed,'protected_changes':protected,'protected_evidence':evidence}
        # Nonprotected changes retain their existing behavior. For protected
        # instructions use the trusted authenticated API, never image-local JSON.
        allowed=approval_allowed(before,candidate,read_api(os.environ.get('FRN_GITHUB_READ_TOKEN',''))) if protected else True
        eligible=bool(report['pass'] and allowed and fresh and before['base']==base)
        print(json.dumps({'result':'eligible-for-review' if eligible else 'blocked','fresh':fresh,'up_to_date':before['base']==base,'protected_changes':protected,'changed_paths':changed,'protected_evidence':evidence,'report':report,'published':False},indent=2))
        return 0 if eligible else 2
if __name__=='__main__':
    try: sys.exit(main())
    except Exception as e: print(json.dumps({'result':'blocked','reason':str(e),'published':False})); sys.exit(2)
