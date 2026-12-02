from pathlib import Path
import hashlib
import json

repo = Path('/tmp/evowork-sea-date-20261202-snapshot/evowork')
root = Path('/Users/jarod.ai/develop/evowork/evowork/docs/verification/assets/2026-12-02-hub-added-sea-date')
snapshot = json.loads((root / 'dependency-hashes.json').read_text())
mismatches = []
for name, expected in snapshot.items():
    path = repo / name
    actual = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None
    if actual != expected:
        mismatches.append({'path': name, 'expected': expected, 'actual': actual})
external = []
for base in [repo / 'node_modules', repo / 'build/office/mac-arm64/runtime']:
    for path in base.rglob('*'):
        if path.is_symlink() and not path.resolve().is_relative_to(repo.resolve()):
            external.append(str(path.relative_to(repo)))
result = {'files': len(snapshot), 'mismatches': mismatches, 'externalDependencySymlinks': external}
(root / 'dependency-integrity.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(result, ensure_ascii=False))
assert not mismatches and not external
