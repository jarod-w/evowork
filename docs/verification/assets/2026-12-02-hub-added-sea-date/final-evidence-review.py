from pathlib import Path
import collections
import hashlib
import json
import shutil

repo = Path('/tmp/evowork-sea-date-20261202-snapshot/evowork')
root = Path('/Users/jarod.ai/develop/evowork/evowork/docs/verification/assets/2026-12-02-hub-added-sea-date')
bundle = Path('/tmp/evowork-hub-added-sea-date-20261202-v1')

def read(path):
    return json.loads(path.read_text())

def save(name, value):
    (root / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

scope = read(root / 'scope.json')
summary = read(root / 'full-summary.json')
envelope = read(root / 'signed-index.json')
payload = json.loads(envelope['payloadJson'])
expected = {f"{x['kind']}: {x['id']}" for x in scope}
actual = [x['title'] for x in summary['cases']]
packages = []
for item in payload['items']:
    package = item['package']
    path = bundle / 'bundle' / package['path']
    packages.append({
        'kind': item['kind'], 'id': item['id'], 'version': item['version'],
        'expectedSha256': package['sha256'], 'actualSha256': digest(path),
        'expectedBytes': package['size'], 'actualBytes': path.stat().st_size,
    })
content = read(root / 'content-source-hashes.json')
content_mismatches = [name for name, sha in content.items()
                      if digest(repo.parent / 'evowork-hub' / name) != sha]
source = read(root / 'source-hashes.json')
integrity = {
    'scopeCounts': dict(collections.Counter(x['kind'] for x in scope)),
    'scopeMatchesExactly': set(actual) == expected and len(actual) == len(expected) == 36,
    'eachCaseOnePassedAttempt': all(x['status'] == 'passed' and x['attempts'] == 1
                                  for x in summary['cases']),
    'eachCaseOneAttempt': all(x['attempts'] == 1 for x in summary['cases']),
    'passed': sum(x['status'] == 'passed' for x in summary['cases']),
    'nonPassedCases': [x for x in summary['cases'] if x['status'] != 'passed'],
    'signedIndexUnchanged': (root / 'signed-index.json').read_bytes() == (bundle / 'bundle/index.json').read_bytes(),
    'publicKeysUnchanged': (root / 'public-keys.json').read_bytes() == (bundle / 'public-keys.json').read_bytes(),
    'packageScopeMatchesExactly': {f"{x['kind']}: {x['id']}" for x in packages} == expected,
    'packageCount': len(packages),
    'packageHashOrSizeMismatches': [x for x in packages if x['expectedSha256'] != x['actualSha256'] or x['expectedBytes'] != x['actualBytes']],
    'packages': packages,
    'contentFileCount': len(content), 'contentMismatches': content_mismatches,
    'sourceFileCount': sum(len(x['files']) for x in source.values()),
    'sourceMismatches': summary['sourceHashMismatches'],
    'runtimeFileCount': len(read(root / 'runtime-hashes.json')),
    'runtimeMismatches': summary['runtimeHashMismatches'],
    'matrixSnapshotUnchanged': (root / 'matrix-source.mjs').read_bytes() == (repo / 'apps/desktop/test/e2e/ui/hub-added.real.spec.mjs').read_bytes(),
    'casesSnapshotUnchanged': (root / 'cases-source.mjs').read_bytes() == (repo / 'apps/desktop/test/e2e/ui/hub-added-cases.mjs').read_bytes(),
}
assert integrity['scopeMatchesExactly'] and integrity['eachCaseOneAttempt']
assert integrity['signedIndexUnchanged'] and integrity['publicKeysUnchanged']
assert integrity['packageScopeMatchesExactly'] and not integrity['packageHashOrSizeMismatches']
assert not content_mismatches and not integrity['sourceMismatches'] and not integrity['runtimeMismatches']
assert integrity['matrixSnapshotUnchanged'] and integrity['casesSnapshotUnchanged']
save('full-integrity.json', integrity)

def execution(id):
    return read(root / 'full' / f'hub-added.real-connector-{id}-real' / 'execution.json')

def calls(id):
    return [x for x in execution(id)['history']['items'] if x['type'] == 'mcpToolCall']

def answer(id):
    return '\n\n'.join(x['text'] for x in execution(id)['history']['items'] if x['type'] == 'agentMessage')

def decoded(call):
    result = call['result']
    if isinstance(result.get('structuredContent'), dict):
        return result['structuredContent']
    for part in result.get('content', []):
        try:
            return json.loads(part.get('text', ''))
        except (ValueError, TypeError):
            pass
    raise ValueError('No structured result')

efunds_call = calls('efunds')[0]
efunds = decoded(efunds_call)
sea_call = next(x for x in calls('oneaix-sea-rate-connector') if x['tool'] == 'fetch_sea_rate')
records = decoded(sea_call)['records']
correspondence = read(root / 'full/hub-added.real-connector-oneaix-sea-rate-connector-real/rate-record-correspondence.json')
assert correspondence['samples'] == correspondence['expectedSamples'] and len(correspondence['samples']) == min(2, len(records))
xq = decoded(calls('xq-fund-data')[0])
youzan = calls('youzan-content-search')[0]['result']
save('connector-business-review.json', {
    'basis': 'Fresh complete 36-case real MiMo / Electron / Playwright run; one decoded representation per tool call',
    'efunds': {
        'arguments': efunds_call['arguments'], 'errors': efunds['errors'],
        'baseInfoNonempty': bool(efunds['modules']['baseInfo']),
        'generatedAt': efunds['generated_at'],
        'navDate': efunds['modules']['baseInfo']['nav']['nav_date'],
        'answer': answer('efunds'),
        'review': 'Original 005827/baseInfo queried again. Remote availability is time-specific; no provider root-cause claim.',
    },
    'sea': {
        'arguments': sea_call['arguments'], 'recordCount': len(records),
        'allRequestedRouteAndBoxType': all(x['pol'] == 'CNSHA' and x['pod'] == 'DEHAM' and x['boxType'] == '20GP' for x in records),
        'answer': answer('oneaix-sea-rate-connector'),
        'recordCorrespondence': correspondence,
        'automatedSamplesExactlyMatchOriginalRows': True,
        'manualNarrativeReview': 'See independent sea review; automated match alone does not certify all free prose.',
    },
    'xq': {
        'arguments': calls('xq-fund-data')[0]['arguments'],
        'fundRows': xq['data']['tables'][0]['rows'],
        'sources': xq['data']['sources'],
        'answer': answer('xq-fund-data'),
    },
    'youzan': {'arguments': calls('youzan-content-search')[0]['arguments'],
               'rawResponse': youzan, 'answer': answer('youzan-content-search')},
    'limits': 'Only named read-only tools and scenarios tested; no trade, booking, merchant write, or supplier data accuracy certification.',
})
shutil.copyfile('/tmp/hub-added-sea-date-20261202-full.log', root / 'full-playwright.log')
shutil.copyfile('/tmp/hub-added-sea-date-20261202-isolated-final-check.log', root / 'final-product-check.txt')
print(json.dumps({k:v for k,v in integrity.items() if k != 'packages'}, ensure_ascii=False))
print('connector review saved; current two-row correspondence validated')
