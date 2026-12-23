"""Prepare reviewed business designs and call the existing case generator."""
import hashlib
import json
import subprocess
from collections import Counter
import os
from artifact_paths import ROOT, resolve_paths

DIR, CATALOG, SOURCE, OUTPUT = resolve_paths(
    'docs/requirements/client-paid-novel-20261012',
    'docs/requirements/client-paid-novel-20261012/rule-catalog.json',
    'cases/sources/client-paid-novel.json',
    'cases/generated/client-paid-novel-v4.json',
)
catalog = json.loads(CATALOG.read_text(encoding='utf-8'))
rules = {r['id']: r for r in catalog['rules']}
for r in rules.values():
    r['case_ids'] = []
cases = []
PARTS = {'page': '一、页面内功能', 'creation': '二、正常发起创建', 'media': '三、创建结果符合配置'}
knowledge_files = [
    'docs/business-knowledge/architecture.md',
    'docs/business-knowledge/batch-creation-testing.md',
    'docs/business-knowledge/batch-creation/client-paid-novel.md',
    'docs/business-knowledge/batch-creation/execution-experience.md',
]
pins = [{'file': f, 'sha256': hashlib.sha256((ROOT / f).read_bytes()).hexdigest()} for f in knowledge_files]
common = ['本次内部测试环境及账号权限已落实；未沿用历史账号授权',
          '按test-preparation.md准备可清理的测试数据和独立预期；占位符必须替换成真实已知ID']

def add(part, key, title, ids, inputs, expected, gaps=(), data=None):
    selected = [rules[i] for i in ids]
    missing = list(dict.fromkeys([*gaps, *[r['blocked_reason'] for r in selected if r.get('blocked_reason')]]))
    external = part == 'media'
    pre = [*common, *dict.fromkeys(p for r in selected for p in r.get('preconditions', []))]
    if part != 'page':
        pre += ['本次允许创建、实际投放及清理的范围已明确；创建前冻结独立预期清单',
                '已准备对应项目、账户、主体、应用包、商品、素材、文案及其已知关联']
    if external:
        pre += ['已登录巨量引擎并有目标广告账户、项目及素材读取权限',
                '已取得内部批次与媒体项目ID关联，仅用返回ID定位产物，不用实际参数生成预期']
    cid = f'NOVEL-V4-{part.upper()}-{key.upper()}'
    if missing:
        pre.append('待补规则/依据：' + '；'.join(missing))
    steps = [*inputs]
    if part != 'page':
        steps.insert(0, '创建前持久化本例配置快照和独立预期，记录用例ID、配置版本、各组合及预期字段；禁止创建后用实际值覆盖')
        if external:
            steps += ['先完成对应配置的广告创建并等待终态，记录本次批次ID、媒体项目ID和逐项目预期关联；未创建或无对应快照时不得进入媒体核验']
        else:
            steps += ['保存用例ID→配置快照与独立预期→本次批次ID→媒体项目ID的关联，供本次媒体结果用例核验']
    if external:
        steps += ['在巨量引擎进入本次对应项目的详情或编辑页，只读核对实际字段值和选中状态；列表仅作定位和摘要佐证，媒体API补充模式与单位；保存账户、项目ID、查询时间及清晰配置截图，不发布或保存修改',
                  '逐项对照创建前冻结的预期；列出缺失、多出、错配及字段差异，不以内部“创建成功”代替核对']
    if part != 'page':
        steps += ['先保存配置快照、独立预期、批次及项目ID、实际值、差异和核验结论；同批次共用用例全部核验完再执行清理',
                  '遵循本轮保留要求；需要清理时仅删除本次创建记录，按本次批次和任务ID定位，不涉及历史或其他用例记录',
                  '使用前确认业务入口仅影响创建记录；不删除媒体项目、策略、模板、账户关联和资产，不直接写库绕过业务处理',
                  '回查创建记录删除结果及其余数据保留情况，执行证据继续保留；要求保留现场时跳过清理，后续通过独立批次及ID隔离']
    else:
        steps += ['保存证据并遵循本轮保留要求；清理仅限本次创建记录，配置及资产保留，无创建记录时不执行删除']
    refs = [ref for r in selected for ref in r['evidence_refs']]
    cases.append({'case_id': cid, 'module': PARTS[part] + '／' + ('媒体核验' if external else selected[0]['module']),
                  'title': title, 'priority': 'P0' if part != 'page' else 'P1',
                  'preconditions': list(dict.fromkeys(pre)), 'steps': steps, 'expected': expected, 'actions': [],
                  'metadata': {'test_part': part, 'case_layer': 'module' if part == 'page' else 'flow',
                               'rule_ids': ids, 'evidence_refs': refs, 'test_inputs': inputs,
                               'data_design': data or {}, 'knowledge_refs': pins,
                               'traceability': {'required': part != 'page', 'chain': ['case_id', 'configuration_snapshot', 'independent_expected', 'batch_id', 'media_project_ids', 'actual_diff', 'verification_result', 'batch_deletion_evidence', 'residual_cleanup_status'] if part != 'page' else []},
                               'cleanup': {'delete_test_batch_after_verification': part != 'page', 'after_all_shared_batch_checks': True, 'retain_evidence_before_deletion': True, 'batch_delete_does_not_imply_media_delete': True},
                               'review_status': 'needs-binding', 'rule_gaps': missing,
                               'required_assets': ['本次账号及权限确认', '测试配方和清理绑定', '独立业务断言绑定',
                                                   *(['仅删除创建记录的入口范围确认、动作及保留项回查绑定；保留现场时不执行删除', '逐项目配置快照和独立预期持久化'] if part != 'page' else []),
                                                   *(['巨量媒体账号及最终结果查询绑定'] if external else []), *missing],
                               'verification': {'level': 'business', 'bindings': [],
                                                'limitations': ['测试设计未执行；账号、数据及媒体字段仍待绑定', *missing]}}})
    for r in selected:
        r['case_ids'].append(cid)

# Keep independent module checks; use the rule inputs rather than legacy output.
for r in rules.values():
    if r['module'] == '发起创建':
        continue
    add('page', r['id'], r['expected'], [r['id']], r['inputs'], r['expected'])

add('page', 'account-upload-valid', '有效账户上传后的归属和可用性', ['R-075'],
    ['准备模板中属于主体A的有效字节账户A1，选择小说业务线上传', '按账户ID核对入库字段并查询可选账户'],
    '已知有效账户A1的主体及小说业务线正确；创建时可选该账户；去重、覆盖及字段转换按复用基准核对',
    ['账户上传模板及付费短剧复用基准未提供'])
add('page', 'account-upload-invalid', '账户上传无效和主体不匹配样本', ['R-075'],
    ['分别准备无效账户和主体不匹配账户，按已确认模板分别上传', '对照上传结果与实际入库记录'],
    '逐行处理和入库符合事先确认的上传规则；当前不推断整批失败、部分成功或具体提示文案',
    ['账户上传异常处理、主体校验及部分成功策略需确认'])

add('creation', 'android-main', '安卓主包单组合完整创建', ['R-080', 'R-081', 'R-031', 'R-032'],
    ['准备一个短剧、安卓主包和一个已确认竞价策略，固定A1账户及完整资产',
     '冻结一项目预期，选剧和策略核对待创建配置，发起一次创建并记录批次',
     '跟踪资产准备和创建到终态，记录媒体项目ID并交给媒体结果用例'],
    '批次可追踪至终态，配置到媒体项目映射明确；完整业务通过还需媒体用例确认一项目、无广告层级',
    ['当前可用竞价组合需核对关联附件'])
add('creation', 'android-subpackage', '安卓分包按剧匹配及监测资产创建', ['R-080', 'R-031', 'R-032'],
    ['准备短剧D1、D2及各自已知分包，分别以分包模式创建', '核对所用包及监测链接资产与对应短剧关联'],
    'D1和D2分别使用独立预期中的分包；监测链接资产准备成功，内部结果可关联媒体项目')
add('creation', 'ios-harmony', 'IOS和鸿蒙各自完成创建', ['R-080', 'R-028', 'R-029', 'R-030', 'R-033'],
    ['准备IOS的type=3应用和鸿蒙type=4且含harmony的应用，并设置其他平台干扰应用',
     '分别创建IOS及鸿蒙组合并记录独立批次及项目关联'],
    '两种平台均可完成符合配置的创建路径，未使用错误平台应用，未要求主分包选项')
add('creation', 'multi-combination', '多剧多平台批次的组合与完成性', ['R-080', 'R-081'],
    ['事先明确两组不同的剧/平台/竞价策略组合及每组账户，不把账号数量自行当乘数',
     '一次发起本次支持的批量创建，逐组合记录终态和项目ID'],
    '每个预期组合可追溯，内部记录与媒体项目关联齐全；应创建2个项目的最终结论由媒体用例核对')
add('creation', 'uploaded-account', '上传的小说账户参与实际创建', ['R-075', 'R-080'],
    ['完成有效账户A1上传并核对主体和业务线', '选用A1及已知合规资产发起创建，核对批次账户与项目归属'],
    '上传账户进入创建链路且结果关联A1；最终媒体账户归属由媒体核验确认',
    ['账户上传模板及复用基准需核实'])
add('creation', 'record-consistency', '创建批次、状态和素材明细一致', ['R-077', 'R-078', 'R-081'],
    ['以已知测试批次查创建记录和项目明细', '将内部成功/失败项目及搭建素材ID逐项与媒体实际结果关联'],
    '本批次状态和项目明细与实际一致，没有把其他批次或旧项目计入；失败/重提状态细节不擅自定义',
    ['可控失败数据及状态/重提规则尚未完整提供'])

media = [
 ('count-hierarchy', '按组合核对项目数及无广告层级', ['R-081'], '预期两组不同组合，各一个项目，媒体侧恰有2个对应项目且无广告层级；无漏建、多建或错配', []),
 ('account-subject', '核对实际广告账户与主体', ['R-021', 'R-075'], '每个项目所属账户ID和主体与创建前指定的已知归属一致', []),
 ('budget-stable', '稳定成本预算实际落地', ['R-023'], '分别用合法预算300和9999999.99的受控配置，媒体预算与各配置精确一致；范围外输入不得被当成成功合法配置', ['稳定成本优化目标/竞价组合与媒体字段单位需核实']),
 ('budget-max', '最大转化预算实际落地', ['R-024'], '分别用合法预算100和999999.99的受控配置，媒体预算与各配置精确一致', ['最大转化组合与媒体字段单位需核实']),
 ('bid-goal', '优化目标竞价策略及项目出价', ['R-022', 'R-025'], '媒体目标、竞价策略、出价和单位与确认后的配置一致；当前不使用图片旧出价范围', []),
 ('app-packages', '三平台应用主分包及监测资产', ['R-028','R-029','R-030','R-031','R-032','R-033'], '安卓主包/对应剧分包、IOS及鸿蒙应用ID与预期一致；监测链接关联正确，不误用干扰应用', []),
 ('callback-episode', '行为回传与固定第一集', ['R-034','R-035'], '媒体资产及可验证的业务提交参数对应确认的回传事件和第一集；媒体不提供的字段通过独立资产证据核对，不假装媒体直接可读', ['回传事件和第一集的跨系统字段映射待绑定']),
 ('audience', 'UBA排除人群包最终生效', ['R-037','R-038','R-041'], '实际排除包ID集合与预期相同，不含已删除账户残留人群包或定向包', []),
 ('download', '下载方式与各主体落地页', ['R-042','R-043','R-044','R-045'], '实际直接/落地页下载方式、平台及落地页ID符合配置，分主体时不串主体', []),
 ('default-template', '平台与模板类型选中正确默认模板', ['R-047','R-049'], '三平台×三类型组合分别使用对应默认模板的可区分配置，媒体字段与该模板一致，不借用其他组合', []),
 ('product-normal', '常规商品库同管家和同名商品', ['R-051'], '所用库在同管家允许集合内，最终商品ID对应已准备的渠道号-短剧同名商品，不选异管家或异名干扰商品', []),
 ('product-random', '乱用模式随机及指定商品', ['R-052'], '指定模式商品ID精确一致；随机模式商品属于已冻结允许集合，不要求某一固定随机ID', []),
 ('aigc', '两种商品模式AIGC配置落地', ['R-053'], '常规和乱用模式实际AIGC开关与配置一致；不从开关开启推断生成质量', ['AIGC实际媒体参数及结果证据映射需核实']),
 ('schedule', '投放时间及时段落地', ['R-057','R-058'], '实际起止时间和时段集合与确认配置一致，默认不限时不误带指定时段', []),
 ('brand', '品牌否不传及品牌是的默认参数', ['R-059','R-060','R-083'], '品牌否无品牌字段；品牌是按已确认品牌参数核对，不把截图示例自动作为固定默认', []),
 ('content-naming', '产品内容行动号召及项目命名', ['R-055','R-062','R-063','R-064','R-065','R-076'], '实际产品内容、主图、文案、行动号召和名称与预期一致；固定前缀不变且无已删除通配符残留', ['文案复用基准、项目前缀具体值和媒体字段映射需核实']),
 ('material-selection', '圈素材实际命中排除及边界集合', ['R-067','R-069','R-070','R-071','R-073'], '冻结预期入选素材M-IN和排除素材M-OUT，实际圈选集合精确匹配；不以时间下拉或指标名称检查替代；阈值/去重/边界口径未明确前保持待确认', ['素材筛选公式、比较符、时间边界、去重及排序规则需确认']),
 ('material-limit', '1000上限与最终素材集合', ['R-068'], '配置400/401/999/1000可合法保存、1001不可合法提交；实际使用集合按独立分配预期核对，不推断项目必须挂满1000条', ['媒体单项目素材容量与截取/分配规则需核实']),
 ('material-allocation', '逐项目核对素材分配结果', ['R-074','R-078'], '按确认的分配规则事先列出项目组合到素材ID的映射，媒体每项目实际集合精确一致，无漏分或错配', []),
 ('material-result', '内部素材结果和媒体搭建素材关联', ['R-078'], '内部结果展示具体搭建素材，业务素材ID与媒体素材ID通过独立资产映射对应，逐项目集合一致；删除线分类不作确定要求', ['业务素材ID到媒体素材ID独立映射需提供']),
]
for key, title, ids, expected, gaps in media:
    add('media', key, title, ids,
        ['按对应配置和已知测试样本，创建前填写并冻结expected-creation.template.json的本例预期，不能留空或复制实际值',
         '发起本例支持的创建组合或使用本次有完整配置快照的批次；记录规则、模板、批次及项目关联'],
        expected, gaps, {'expected_manifest': 'docs/requirements/client-paid-novel-20261012/expected-creation.template.json',
                         'identifiers': 'A1/D1/M-IN/M-OUT均为设计符号，不是真实环境ID'})

catalog['scope'] = '本地需求快照84条规则；V4按页面/创建/媒体结果及核验后批次清理设计；附件及复用基准保持待确认'
CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
source = {'schema_version': 1, 'title': '客户端付费小说批创三部分测试设计V4',
          'scope': list(PARTS.values()),
          'metadata': {'target_system': 'dasheng', 'generation_mode': 'business-knowledge-plan',
                       'rule_catalog': os.path.relpath(CATALOG, SOURCE.parent).replace(os.sep, '/'),
                       'generate_from_rule_catalog': False, 'business_flow_modules': ['发起创建'],
                       'knowledge_refs': pins, 'source_freshness': '本地需求快照；本轮未重新获取在线文档',
                       'preparation_document': 'docs/requirements/client-paid-novel-20261012/test-preparation.md',
                       'excluded_knowledge': '字节广告管控造数配方不适用于批创，不借用其指标或数据表',
                       'parts': PARTS}, 'cases': cases}
SOURCE.write_text(json.dumps(source, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
subprocess.run(['node', 'tools/case-generator.js', 'generate', '--input', str(SOURCE), '--output', str(OUTPUT)], cwd=ROOT, check=True)
generated = json.loads(OUTPUT.read_text(encoding='utf-8'))
lines = ['# 客户端付费小说批创V4测试清单', '',
         '按现有框架生成，未执行。账号、测试数据、独立预期及媒体查询仍待落实。设计符号不是实际ID。', '',
         '[测试准备](test-preparation.md) · [完整框架表](<' + os.path.relpath(str(OUTPUT) + '.table.md', DIR).replace(os.sep, '/') + '>)', '',
         '所有创建及媒体结果用例先冻结配置和独立预期，再按本次媒体项目进入详情或编辑页核对；列表只作辅助。遵循本轮保留要求，清理仅删除本次创建记录并回查，媒体项目、策略模板、账户关联及资产保留；先确认入口不会联动扩大范围。', '']
for part, name in PARTS.items():
    selected = [c for c in generated['cases'] if c['metadata']['test_part'] == part]
    lines += ['## ' + name + f'（{len(selected)}条）', '', '| ID | 测试内容 | 核心预期 | 待确认规则 |', '|---|---|---|---|']
    for c in selected:
        cells = [c['case_id'], c['title'], c['expected'], '；'.join(c['metadata']['rule_gaps']) or '无额外规则缺口；仍须落实准备和绑定']
        lines.append('| ' + ' | '.join(v.replace('|', '\\|').replace('\n', '<br>') for v in cells) + ' |')
    lines.append('')
(DIR / 'test-cases-v4.md').write_text('\n'.join(lines), encoding='utf-8')
print(json.dumps({'parts': dict(Counter(c['metadata']['test_part'] for c in generated['cases'])),
                  'total': len(generated['cases']), 'rule_gaps_cases': sum(bool(c['metadata']['rule_gaps']) for c in generated['cases'])}))
