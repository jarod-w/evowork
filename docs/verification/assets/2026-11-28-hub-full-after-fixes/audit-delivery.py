from pathlib import Path
import json
root=Path(__file__).resolve().parent;rows=[]
def ok(call):
 if call.get('server')!='workspace_files' or call.get('status')!='completed' or call.get('error'):return False
 result=call.get('result') or {}
 if (result.get('structuredContent') or {}).get('ok') is True:return True
 for part in result.get('content',[]):
  try:
   if part.get('type')=='text' and json.loads(part['text']).get('ok') is True:return True
  except (ValueError,AttributeError):pass
 return False
for p in sorted((root/'full').glob('*/execution.json')):
 d=json.loads(p.read_text());files=p.parent/'delivered-files.json'
 if not files.exists():continue
 generated=[x for x in json.loads(files.read_text()) if x not in ['SPEC.md','CODING_STANDARDS.md']]
 calls=[x for x in d['history']['items'] if x['type']=='mcpToolCall' and x.get('server')=='workspace_files']
 successful=[x for x in calls if ok(x)];row={'item':d['item'],'generatedWorkspaceNames':generated,'fileCalls':[{'tool':x['tool'],'path':(x.get('arguments') or {}).get('path'),'status':x.get('status'),'ok':ok(x)} for x in calls],'hasSuccessfulRegister':any(x['tool']=='register_file' for x in successful),'hasSuccessfulOpen':any(x['tool']=='open_file' for x in successful)}
 rows.append(row)
(root/'native-delivery-observations.json').write_text(json.dumps({'scope':'supplemental observation; original matrix result unchanged','cases':rows},ensure_ascii=False,indent=2))
print(json.dumps({'withWorkspaceOutputButMissingNativeDelivery':[x['item'] for x in rows if x['generatedWorkspaceNames'] and not(x['hasSuccessfulRegister'] and x['hasSuccessfulOpen'])]},ensure_ascii=False))
