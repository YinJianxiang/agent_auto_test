from pathlib import Path
import json
import uuid
import zipfile
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
import subprocess

OUT = Path(subprocess.check_output(
    ['node', 'tools/output-path.js', 'TAPD-1166882899001027455', 'cases', 'v003'],
    cwd=ROOT, encoding='utf-8').strip())
TARGET = OUT / "客户端付费短剧广点通三看板测试用例_汇总版.xmind"
NS = "urn:xmind:xmap:xmlns:content:2.0"
ET.register_namespace("", NS)


def node(title, *children):
    return {"title": title, "children": list(children)}


def add(parent, item, depth=0):
    attrs = {"id": uuid.uuid4().hex}
    if depth == 0:
        attrs["structure-class"] = "org.xmind.ui.logic.right"
    topic = ET.SubElement(parent, f"{{{NS}}}topic", attrs)
    ET.SubElement(topic, f"{{{NS}}}title").text = item["title"]
    if item["children"]:
        children = ET.SubElement(topic, f"{{{NS}}}children")
        topics = ET.SubElement(children, f"{{{NS}}}topics", {"type": "attached"})
        for child in item["children"]:
            add(topics, child, depth + 1)


summary = node(
    "客户端付费短剧广点通三看板测试用例（汇总）",
    node("需求范围", node("看板：项目、广告、渠道"), node("媒体：广点通为主，字节样本用于版本对照"), node("粒度：日表、小时表、合计")),
    node("核心变更", node("投放版本：智投投放、竞价投放"), node("提示：智能投放包括广点通智能投放和字节标准智擎投放"), node("新增指标：一键起量消耗、消耗占比、目标转化量"), node("项目/广告属性字段补充及自定义列分组")),
    node("指标公式", node("一键起量消耗占比 = 一键起量消耗 ÷ 消耗 × 100%"), node("合计占比必须用合计原始值重新计算，不能平均行占比"), node("消耗为0时占比按0.00%展示，不报错")),
    node("覆盖统计", node("项目看板：7条"), node("广告看板：6条"), node("渠道看板：3条"), node("通用交互：2条"), node("合计：18条")),
    node("执行数据", node("日期：2026-12-02"), node("广点通：media=1"), node("字节：media=2"), node("竞价：release_ver=1"), node("智投：release_ver=2")),
)


cases = node(
    "完整测试用例（18条）",
    node(
        "项目看板（7条）",
        node("CP-P-01 自定义列与分组", node("步骤：打开项目→自定义列，检查属性指标与数据指标"), node("预期：投放版本可选；起量三指标可选；出价位于属性指标")),
        node("CP-P-02 新增属性显示", node("数据：项目7996179621360037503"), node("预期：首选位置、营销内容、转化目标、预算1234.56、出价7.89及完善字段显示正确")),
        node("CP-P-03 起量指标正值与公式", node("数据：消耗120、起量消耗30、目标转化7"), node("预期：占比30÷120=25.00%，其余值准确")),
        node("CP-P-04 起量指标零值", node("数据：项目7996179621360037504"), node("预期：0、0.00%、0，页面正常显示")),
        node("CP-P-05 起量占比排序", node("步骤：竞价投放下分别升序、降序"), node("预期：升序504(0%)→501(20%)→503(25%)，降序相反")),
        node("CP-P-06 小时数据与汇总", node("数据：项目503，10点40/12/2，11点80/18/5"), node("预期：小时占比分别30.00%、22.50%；合计120/30/7，占比25.00%")),
        node("CP-P-07 投放版本筛选", node("智投预期：505、502；排除501/503/504"), node("竞价预期：501/503/504；排除502/505"), node("请求参数：智投release_ver=2，竞价release_ver=1")),
    ),
    node(
        "广告看板（6条）",
        node("CP-A-01 自定义列与新增属性", node("数据：广告148323072670"), node("预期：版位/首选位置、营销内容、转化目标、深度优化目标、项目预算、项目出价及项目状态/时间正确")),
        node("CP-A-02 起量指标正值与公式", node("广告670：40/12/3→30.00%"), node("广告671：80/18/4→22.50%")),
        node("CP-A-03 起量指标零值", node("数据：广告148323072672"), node("预期：0、0.00%、0")),
        node("CP-A-04 起量占比排序", node("预期升序：672(0%)→671(22.50%)→670(30%)；降序相反")),
        node("CP-A-05 小时数据与日表对账", node("670小时：10点10/4/1，11点30/8/2"), node("671小时：10点30/8/1，11点50/10/3"), node("预期：小时原始值加总等于日表，占比按各小时分母计算")),
        node("CP-A-06 投放版本筛选", node("智投预期：673；排除670/671/672"), node("竞价预期：670/671/672；排除673")),
    ),
    node(
        "渠道看板（3条）",
        node("CP-C-01 投放版本列与提示", node("预期：投放版本可作为属性列"), node("提示文案必须完整准确")),
        node("CP-C-02 投放版本筛选", node("智投预期：OTIIZYM1000069"), node("竞价预期：QA1027455GDTBID")),
        node("CP-C-03 日小时回归", node("数据：OTIIZYM1000069，日消耗120；08点40、12点80"), node("预期：小时合计120，与日表一致")),
    ),
    node(
        "通用交互（2条）",
        node("CP-F-01 枚举与提示文案", node("三个看板选项仅：智投投放、竞价投放"), node("三个看板问号提示一致且符合需求")),
        node("CP-F-02 清空恢复", node("三个看板分别选中版本并搜索，再清空重搜"), node("预期：release_ver清空，数据按其余条件正常恢复")),
    ),
    node(
        "筛选与导出补充回归",
        node("项目：渠道号+产品+媒体+平台+部门+投放版本组合筛选"),
        node("广告：产品+平台+部门+投放版本组合筛选"),
        node("渠道：渠道号+产品+媒体+平台+部门+投放版本组合筛选"),
        node("无结果：不存在的渠道号返回空集"),
        node("导出：三个看板导出行数、筛选范围、字段值与页面一致"),
        node("待补：负责人、书籍/短剧、日期边界、一键清空、项目/广告联想ID筛选"),
    ),
)


issues = node(
    "已知问题、回归项与边界",
    node("已发现问题", node("项目/广告/渠道自定义列及导出均缺少投放版本"), node("枚举显示智能投放，确认口径为智投投放"), node("项目/广告出价仍在数据指标，需求要求属性指标"), node("广告页面显示首选位置，需求字段名为版位")),
    node("既有指标回归", node("转化成本（计费时间）"), node("当日ROI（回传时间）"), node("付费金额（回传时间）"), node("开始有消耗时间"), node("正文标记为非新增，但需保证原功能无回归")),
    node("不以模拟数据证明", node("广点通上游adgroups/get真实字段映射"), node("版位取值规则"), node("投放模式补全"), node("新老剧边界和转化目标兜底")),
    node("验收原则", node("页面显示值必须与造数原始值一致"), node("公式独立计算后比对"), node("日表与小时表分别验证并对账"), node("筛选需同时验证命中与排除"), node("导出不能只验证下载成功，还要核对内容与表头")),
)


content = ET.Element(f"{{{NS}}}xmap-content", {"version": "2.0"})
for title, root in [("测试汇总", summary), ("完整用例", cases), ("问题与边界", issues)]:
    sheet = ET.SubElement(content, f"{{{NS}}}sheet", {"id": uuid.uuid4().hex})
    ET.SubElement(sheet, f"{{{NS}}}title").text = title
    add(sheet, root)

manifest = ET.Element("manifest", {"xmlns": "urn:xmind:xmap:xmlns:manifest:1.0"})
for name, media in [("content.xml", "text/xml"), ("META-INF/", ""), ("META-INF/manifest.xml", "text/xml")]:
    ET.SubElement(manifest, "file-entry", {"full-path": name, "media-type": media})

OUT.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(TARGET, "w", zipfile.ZIP_DEFLATED) as book:
    book.writestr("content.xml", ET.tostring(content, encoding="utf-8", xml_declaration=True))
    book.writestr("META-INF/manifest.xml", ET.tostring(manifest, encoding="utf-8", xml_declaration=True))

with zipfile.ZipFile(TARGET) as book:
    assert book.testzip() is None
    parsed = ET.fromstring(book.read("content.xml"))
    assert len(parsed.findall(f"{{{NS}}}sheet")) == 3
    titles = [item.text or "" for item in parsed.iter(f"{{{NS}}}title")]
    case_ids = [f"CP-P-{i:02d}" for i in range(1, 8)] + [f"CP-A-{i:02d}" for i in range(1, 7)] + [f"CP-C-{i:02d}" for i in range(1, 4)] + [f"CP-F-{i:02d}" for i in range(1, 3)]
    assert all(sum(case_id in title for title in titles) == 1 for case_id in case_ids)
    assert len(case_ids) == 18

validation = {
    "file": str(TARGET),
    "format": "XMind XML workbook 2.0",
    "sheets": 3,
    "cases": 18,
    "case_id_coverage": "18/18",
    "zip_integrity": "passed",
    "xml_parse": "passed",
    "bytes": TARGET.stat().st_size,
}
(OUT / "xmind-validation.json").write_text(json.dumps(validation, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(validation, ensure_ascii=False))
