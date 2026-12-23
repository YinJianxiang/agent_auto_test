"""Package the exported test-case tree in the XMind XML workbook format."""
from collections import Counter
import json
import uuid
import zipfile
import xml.etree.ElementTree as ET

from artifact_paths import resolve_paths

OUT, = resolve_paths('artifacts/top-drama-test-cases-20261015')
tree = json.loads((OUT / 'mindmap-tree.json').read_text(encoding='utf-8'))
cases = json.loads((OUT / 'cases.json').read_text(encoding='utf-8'))
NS = 'urn:xmind:xmap:xmlns:content:2.0'
ET.register_namespace('', NS)

def element(parent, name, attributes=None, text=None):
    node = ET.SubElement(parent, '{' + NS + '}' + name, attributes or {})
    if text is not None:
        node.text = text
    return node

def add_topic(parent, item, depth=0):
    attrs = {'id': uuid.uuid4().hex}
    if depth == 0:
        attrs['structure-class'] = 'org.xmind.ui.logic.right'
    elif item.get('children'):
        attrs['branch'] = 'folded'
    topic = element(parent, 'topic', attrs)
    element(topic, 'title', text=item['title'])
    if item.get('children'):
        children = element(topic, 'children')
        attached = element(children, 'topics', {'type': 'attached'})
        for child in item['children']:
            add_topic(attached, child, depth + 1)
    return topic

content = ET.Element('{' + NS + '}xmap-content', {'version': '2.0'})
for sheet in tree['sheets']:
    node = element(content, 'sheet', {'id': uuid.uuid4().hex})
    element(node, 'title', text=sheet['title'])
    add_topic(node, sheet['root'])

xml_bytes = ET.tostring(content, encoding='utf-8', xml_declaration=True)
manifest = ET.Element('manifest', {'xmlns': 'urn:xmind:xmap:xmlns:manifest:1.0'})
for name, media in [('content.xml', 'text/xml'), ('META-INF/', ''), ('META-INF/manifest.xml', 'text/xml')]:
    ET.SubElement(manifest, 'file-entry', {'full-path': name, 'media-type': media})
manifest_bytes = ET.tostring(manifest, encoding='utf-8', xml_declaration=True)
target = OUT / 'TOP短剧测试用例_含业务线权限交集.xmind'
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as workbook:
    workbook.writestr('content.xml', xml_bytes)
    workbook.writestr('META-INF/manifest.xml', manifest_bytes)

# Verify package integrity, XML, workbook structure, and complete case-ID coverage.
with zipfile.ZipFile(target) as workbook:
    assert workbook.testzip() is None
    parsed = ET.fromstring(workbook.read('content.xml'))
    ET.fromstring(workbook.read('META-INF/manifest.xml'))
    sheets = parsed.findall('{' + NS + '}sheet')
    assert len(sheets) == 3
    primary_titles = [n.text or '' for n in sheets[0].iter('{' + NS + '}title')]
    ids = [c['case_id'] for c in cases['cases']]
    assert len(ids) == len(set(ids)) == 56
    for case_id in ids:
        assert sum(('] ' + case_id + '｜') in title for title in primary_titles) == 1, case_id
    permissions = [c for c in cases['cases'] if c['case_id'].startswith('TOPDRAMA-AUTH-')]
    assert len(permissions) == 7
    assert all(c['export_status'] == '新增未执行' and not c['actions'] for c in permissions)
    all_topic_ids = [n.get('id') for n in parsed.iter('{' + NS + '}topic')]
    assert len(all_topic_ids) == len(set(all_topic_ids))

validation = {
    'file': str(target), 'format': 'XMind XML workbook 2.0',
    'zip_integrity': 'passed', 'xml_parse': 'passed', 'sheets': 3,
    'cases': 56, 'existing': 49, 'new_unexecuted': 7,
    'case_id_coverage': '56/56',
    'statuses': dict(Counter(c['export_status'] for c in cases['cases'])),
    'bytes': target.stat().st_size,
    'format_reference': 'https://github.com/xmindltd/xmind-sdk-python/blob/master/xmind/core/const.py',
}
(OUT / 'validation.json').write_text(json.dumps(validation, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(validation, ensure_ascii=False))
