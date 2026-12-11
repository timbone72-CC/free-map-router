#!/usr/bin/env python3
"""Credential-free, read-only feature observation for two pinned git revisions."""
import json, pathlib, re, subprocess, sys, os
ROOT=pathlib.Path(__file__).resolve().parent
NODE=pathlib.Path(os.environ.get('FRN_NODE_BINARY','/usr/local/bin/node')).resolve()
PATHS=('app.js','settings.js','routing.js','google-route-contract.js','google-route-provider.js','google-route-browser.js','route-plan.js','route-history.js','address-filters.js','remaining-replan.js','assumed-route-location.js','garmin-gpx.js','garmin-export-ui.js')
REQUIRED=('tolls-setting','tolls-optimizer','tolls-maps','field-insertion','home-garmin','field-garmin')
KNOWN_ABSENT=set(REQUIRED)-{'home-garmin'}
ENV={'PATH':'/usr/bin:/bin','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_TERMINAL_PROMPT':'0','GIT_NO_LAZY_FETCH':'1'}
def git(repo,*args):
    return subprocess.run(['/usr/bin/git','--no-optional-locks','-C',repo,*args],env=ENV,capture_output=True,timeout=10,check=True).stdout

def observe(repo,sha):
    if not re.fullmatch(r'[0-9a-f]{40}',sha): raise ValueError('Full commit SHA required')
    if git(repo,'rev-parse','--verify',sha+'^{commit}').decode().strip()!=sha: raise ValueError('Commit not found')
    names=set(git(repo,'ls-tree','--name-only',sha,'--',*PATHS).decode().splitlines())
    sources={p:git(repo,'show',sha+':'+p).decode() for p in PATHS if p in names}
    cmd=['/usr/bin/bwrap','--unshare-all','--die-with-parent','--new-session','--clearenv','--ro-bind','/usr','/usr','--ro-bind','/lib','/lib','--ro-bind','/lib64','/lib64','--dev','/dev','--tmpfs','/tmp','--ro-bind',str(NODE),'/node','--ro-bind',str(ROOT/'observe.cjs'),'/observe.cjs','--chdir','/tmp','/node','--permission','--allow-fs-read=/observe.cjs','/observe.cjs']
    result=subprocess.run(cmd,input=json.dumps(sources),text=True,capture_output=True,env={'PATH':'/usr/bin:/bin'},timeout=15,check=True)
    observations=json.loads(result.stdout)
    return {name:observations.get(name,{'state':'missing'}) for name in REQUIRED}

def evaluate(base,head):
    issues=[]; unresolved=[]; restored=[]
    for name in REQUIRED:
        prev=base[name]['state']; cur=head[name]['state']
        if prev=='pass' and cur!='pass': issues.append(name)
        elif prev=='absent' and name in KNOWN_ABSENT:
            if cur=='pass': restored.append(name)
            elif cur=='absent': unresolved.append(name)
            else: issues.append(name)
        elif prev!='pass' or cur!='pass': issues.append(name)
    return {'pass':not issues,'issues':issues,'unresolved':unresolved,'restored':restored}

if __name__=='__main__':
    if len(sys.argv)!=4: raise SystemExit('Usage: verify-pair.py REPOSITORY BASE_SHA HEAD_SHA')
    repo,base,head=sys.argv[1:]
    b=observe(repo,base); h=observe(repo,head)
    report={'base':base,'head':head,'base_observations':b,'head_observations':h,**evaluate(b,h)}
    print(json.dumps(report,indent=2)); sys.exit(0 if report['pass'] else 1)
