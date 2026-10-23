"""Index knowledge sources without loading credentials or changing execution."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTROL = Path('D:/Project/ad_control_skill')
OUTPUT = ROOT / 'docs/business-knowledge/source-inventory.json'

def classify(path):
    name = path.as_posix()
    if '/ad_control_skill/' in name or '/business-knowledge/control/' in name:
        return 'control-bytedance'
    if 'client-paid-novel' in name or 'r3-material-boost' in name or 'batch-creation' in name:
        return 'batch-creation'
    if any(part in name for part in ('external-material-review', 'material-review', 'account-classification', '账户分类')):
        return 'other'
    if any(part in name for part in ('top-drama', 'process-management', 'drama-confirmed-rules', 'metric-baseline', 'drama-process-report', 'drama-report-query', '字节渠道过程管理', 'dashboards')):
        return 'dashboards'
    return 'other-unclassified'

sources = set()
if CONTROL.exists():
    knowledge = CONTROL / '.cursor/skills/ad-control-knowledge'
    sources.update((knowledge / 'knowledge').rglob('*.md'))
    for ref in (
        'README.md', 'docs/knowledge-catalog.md', 'docs/safety-contract.md',
        'docs/workflow-artifact-contract.md',
        '.cursor/skills/ad-control-knowledge/SKILL.md',
        '.cursor/skills/ad-control-seed-data/SKILL.md',
        '.cursor/skills/ad-control-result-validation/SKILL.md',
        '.cursor/skills/ad-control-knowledge/catalog/manifest.json',
    ):
        sources.add(CONTROL / ref)
    sources.update((CONTROL / 'configs/knowledge/frontend-metric-matrix').glob('*.json'))
    manifest_file = knowledge / 'catalog/manifest.json'
    compatibility_file = knowledge / 'authorized-scenarios.json'
    if manifest_file.exists() and compatibility_file.exists():
        # Hash bytes only; never publish the compatibility authorization contents.
        recorded = json.loads(manifest_file.read_text(encoding='utf-8-sig')).get('sourceSha256')
        actual = hashlib.sha256(compatibility_file.read_bytes()).hexdigest()
        status = {
            'review_date': '2026-10-15',
            'platform': 'bytedance-ad-control-only',
            'source_root': CONTROL.as_posix(),
            'catalog_recorded_source_sha256': recorded,
            'current_source_sha256': actual,
            'catalog_status': 'consistent' if recorded == actual else 'stale',
            'authorization_status': 'not-revalidated; knowledge skill states whitelist empty',
            'scope': 'Read-only knowledge organization; no rule creation, DB access, trigger, cleanup or authorization writeback.',
            'formula_status': 'candidate-or-pending; not executable authorization',
        }
        status_file = ROOT / 'docs/business-knowledge/control/bytedance/source-status.json'
        status_file.parent.mkdir(parents=True, exist_ok=True)
        status_file.write_text(json.dumps(status, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        sources.add(status_file)
for directory in ('docs/business-knowledge', 'docs/requirements'):
    sources.update((ROOT / directory).rglob('*.md'))
sources.update((ROOT / 'docs/requirements').rglob('rule-catalog*.json'))
for ref in (
    'docs/runtime/drama-confirmed-rules.md',
    'docs/runtime/drama-standard-task.md',
    'projects/market-system/domains/drama/metric-baseline.js',
    'projects/market-system/pages/drama-process-report.json',
    'projects/market-system/flows/drama-report-query.json',
):
    sources.add(ROOT / ref)
sources.update((ROOT / 'projects/market-system/snapshots').glob('*'))
special = Path('D:/Project/market/market-admin/字节渠道过程管理-ad_book_needle_report-造数知识.md')
if special.exists():
    sources.add(special)

items = []
for file in sorted(sources):
    if not file.is_file():
        continue
    data = file.read_bytes()
    local = file.is_relative_to(ROOT)
    title = None
    if file.suffix == '.md':
        title = next((line.lstrip('#').strip() for line in data.decode('utf-8-sig').splitlines() if line.startswith('# ')), file.stem)
    items.append({
        'file': file.relative_to(ROOT).as_posix() if local else file.as_posix(),
        'location': 'workspace' if local else 'external',
        'title': title or file.name,
        'category': classify(file),
        'kind': 'topic-or-index' if '/docs/business-knowledge/' in file.as_posix() else 'source-evidence',
        'review_status': 'catalogued-not-revalidated',
        'sha256': hashlib.sha256(data).hexdigest(),
        'bytes': len(data),
    })
manifest = {
    'schema_version': 1,
    'inventory_date': '2026-10-15',
    'complete': False,
    'scope': 'Business documents, requirement Markdown and rule catalogs, selected reporting assets, source/browser snapshots, and selected ByteDance ad-control knowledge documents and frontend matrices. No authentication, task state or secret files indexed; compatibility authorization source is hashed only in source-status.',
    'limitations': ['Full prior ByteDance dashboard write-up not yet located.', 'Source and deployment versions not revalidated.', 'Mixed service references remain other-unclassified.', 'Execution artifacts are linked by topic, not exhaustively inventoried.'],
    'source_count': len(items),
    'sources': items,
}
OUTPUT.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'sources': len(items), 'external': sum(x['location'] == 'external' for x in items)}, ensure_ascii=False))
