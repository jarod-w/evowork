from pathlib import Path
import json,hashlib,collections
repo=Path('/tmp/evowork-sea-date-20261202-snapshot/evowork');root=Path('/Users/jarod.ai/develop/evowork/evowork/docs/verification/assets/2026-12-02-hub-added-sea-date')
name='full'
d=json.loads((root/(name+'-results.json')).read_text());rows=[]
def walk(s):
 for spec in s.get('specs',[]):
  for test in spec.get('tests',[]):
   result=test['results'][-1] if test.get('results') else {}
   rows.append({'title':spec['title'],'status':result.get('status','not-run'),'durationSeconds':round(result.get('duration',0)/1000,3),'attempts':len(test.get('results',[])),'errors':[x.get('message','') for x in result.get('errors',[])]})
 for child in s.get('suites',[]):walk(child)
for suite in d['suites']:walk(suite)
wire=[]
unpaired=[]
for case in (root/name).iterdir():
 if not case.is_dir():continue
 p=case/'wire.json'
 if p.exists():
  captured=json.loads(p.read_text());wire.extend(captured)
  responses={(x.get('pid'),x.get('id')) for x in captured if x['type']=='response'}
  unpaired.extend({'case':case.name,'pid':x.get('pid'),'id':x.get('id'),'at':x.get('at')} for x in captured if x['type']=='request' and (x.get('pid'),x.get('id')) not in responses)
 else:
  for p in (case/'attachments').glob('upstream-request-metadata*.jsonl'):
   wire.extend(json.loads(line) for line in p.read_text().splitlines() if line.strip())
requests=[x for x in wire if x['type']=='request'];responses=[x for x in wire if x['type']=='response']
eligible=[x for x in requests if 'exec_command' in x['toolNames'] and any(n.startswith('mcp__') for n in x['toolNames'])]
wrong=[]
for project,snapshot in json.loads((root/'source-hashes.json').read_text()).items():
 files=snapshot['files']
 for file,digest in files.items():
  p=repo.parent/project/file
  if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=digest:wrong.append(project+'/'+file)
result={'scope':'36 additions since previously tested 38; no revoked-case substitution','stats':d['stats'],'cases':rows,'wire':{'requests':len(requests),'requestsWithoutCapturedResponse':unpaired,'responses':len(responses),'statuses':dict(collections.Counter(str(x['status']) for x in responses)),'allSpecifiedModel':all(x['model']=='mimo-v2.6-flash' for x in requests),'allSpecifiedEndpoint':all(x['endpoint']=='https://api.xiaomimimo.com/v1/chat/completions' for x in requests),'eligibleRoleRequests':len(eligible),'allNativeRoleHints':all(x.get('hasNativeRoleHint') is True for x in eligible),'anyUnavailableExecGuidance':any(x.get('hasUnavailableExecGuidance') is True for x in requests),'transportErrors':[x for x in wire if x['type']=='transport-error']},'sourceHashMismatches':wrong,'runtimeHashMismatches':[file for file,digest in json.loads((root/'runtime-hashes.json').read_text()).items() if not (repo/file).is_file() or hashlib.sha256((repo/file).read_bytes()).hexdigest()!=digest]}
(root/'full-summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
print(json.dumps({k:v for k,v in result.items() if k!='cases'},ensure_ascii=False))
for row in rows:print(row['status'],row['title'],row['durationSeconds'])
