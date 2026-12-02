import sys,json,pathlib,zipfile,tarfile,io,subprocess
repo=pathlib.Path('/Users/jarod.ai/develop/evowork/evowork')
root=repo/'docs/verification/assets/2026-12-02-hub-added-sea-date'
needle=sys.stdin.buffer.readline().strip()
if len(needle)<20:raise SystemExit('Missing scan credential')
files=set(root.rglob('*'))
snapshot_repo=pathlib.Path('/tmp/evowork-sea-date-20261202-snapshot/evowork')
for project,snapshot in json.loads((root/'source-hashes.json').read_text()).items():
 for name in snapshot['files']:files.add(snapshot_repo.parent/project/name)
for name in json.loads((root/'runtime-hashes.json').read_text()):files.add(snapshot_repo/name)
for bundle in [pathlib.Path('/tmp/evowork-hub-added-sea-date-20261202-v1')]:
 files.update((bundle/'bundle').rglob('*'))
 files.add(bundle/'public-keys.json')
 files.add(bundle/'verification.json')
for project in [repo,repo.parent/'evowork-hub']:
 for args in [['git','diff','--name-only'],['git','ls-files','--others','--exclude-standard']]:
  for name in subprocess.check_output(args,cwd=project,text=True).splitlines():files.add(project/name)
result={'files':0,'archiveEntries':0,'matches':[],'errors':[],'skippedSymlinks':[]}
def inspect(name,body):
 if needle in body:result['matches'].append(name)
for p in sorted(files):
 name=str(p.relative_to(repo.parent)) if p.is_relative_to(repo.parent) else str(p)
 if p.is_symlink():result['skippedSymlinks'].append(name);continue
 if not p.is_file():continue
 try:
  body=p.read_bytes();result['files']+=1;inspect(name,body)
  if p.suffix.lower() in ['.zip','.pptx','.docx','.xlsx']:
   with zipfile.ZipFile(io.BytesIO(body)) as archive:
    for e in archive.infolist():
     if e.is_dir():continue
     if e.file_size>100_000_000:raise ValueError('Archive member too large')
     result['archiveEntries']+=1;inspect(name+'!'+e.filename,archive.read(e))
  elif p.name.endswith(('.tar.gz','.tgz')):
   with tarfile.open(fileobj=io.BytesIO(body),mode='r:gz') as archive:
    for e in archive.getmembers():
     if not e.isfile():continue
     if e.size>100_000_000:raise ValueError('Archive member too large')
     result['archiveEntries']+=1;inspect(name+'!'+e.name,archive.extractfile(e).read())
 except Exception as e:result['errors'].append({'path':name,'type':type(e).__name__})
(root/'credential-scan.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
print(json.dumps(result,ensure_ascii=False))
if result['matches'] or result['errors']:raise SystemExit(1)
