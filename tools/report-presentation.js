'use strict';
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const decode = value => String(value).replace(/&(amp|lt|gt|quot|#39|#91|#93|#96|#124);/g, (_, entity) => ({ amp:'&', lt:'<', gt:'>', quot:'"', '#39':"'", '#91':'[', '#93':']', '#96':'`', '#124':'|' })[entity]);
const plain = value => decode(value).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/^#{1,6}\s+/gm, '').trim();
const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(s => s.trim());
const separator = line => /^\s*\|/.test(line || '') && cells(line).every(s => /^:?-{3,}:?$/.test(s));

function tableStats(lines, names) {
  for (let i = 0; i < lines.length - 2; i++) {
    if (!/^\s*\|/.test(lines[i]) || !separator(lines[i + 1])) continue;
    const headers = cells(lines[i]), values = cells(lines[i + 2]);
    if (!names.every(name => headers.includes(name)) || headers.length !== values.length) continue;
    const result = Object.fromEntries(headers.map((name, index) => [name, Number(values[index])]));
    if (names.every(name => /^\d+$/.test(values[headers.indexOf(name)]) && Number.isSafeInteger(result[name]))) return result;
  }
  return null;
}

function notificationSummary(run, report) {
  const lines = report.split(/\r?\n/);
  const title = plain(lines.find(line => /^任务：/.test(line)) || '测试执行报告');
  const resultLine = plain(lines.find(line => /本次结果：/.test(line)) || '');
  const result = resultLine.match(/本次结果：([^；。\n]+)/)?.[1] || '未提供结论，请查看完整报告';
  const plan = tableStats(lines, ['本次计划', '已结束', '执行中', '未执行']);
  const counts = tableStats(lines, ['通过', '失败', '执行错误', '缺数据', '阻塞', '跳过']);
  const states = { completed:'执行已结束', planned:'尚未执行', running:'执行中', interrupted:'已中断', cancelled:'已取消', error:'执行异常' };
  const message = ['测试报告', title, '', `结果：${result}（${states[run.status] || '状态待核对'}）`];
  if (plan) {
    message.push(`本次运行：${plan['本次计划']} 条；已结束 ${plan['已结束']} 条`);
    const pending = ['执行中', '未执行'].filter(name => plan[name] > 0).map(name => `${name} ${plan[name]} 条`);
    if (pending.length) message.push(pending.join('，'));
  }
  if (counts) {
    message.push(`通过 ${counts['通过']} 条，失败 ${counts['失败']} 条`);
    const other = ['执行错误', '缺数据', '阻塞', '跳过'].filter(name => counts[name] > 0).map(name => `${name} ${counts[name]} 条`);
    if (other.length) message.push(other.join('，'));
  }
  if (!counts) message.push('未取得可核对的用例统计，请查看完整报告。');
  message.push('', '以上为本次运行的用例结果，完整需求验收见附件。', '附件包含失败明细、预期与实际结果及可用截图。', `运行编号：${run.run_id}`);
  return message.join('\n');
}

// Render the Markdown subset emitted by run-report. Escape all source HTML;
// only headings, tables, emphasis, code and list markup are generated here.
function renderReportMarkdown(markdown) {
  const lines = markdown.split(/\r?\n/), html = [];
  const inline = text => escape(decode(text)).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  let fenced = false, code = [], list = null;
  const closeList = () => { if (list) html.push(`</${list}>`); list = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
      closeList();
      if (fenced) { html.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`); code = []; }
      fenced = !fenced; continue;
    }
    if (fenced) { code.push(line); continue; }
    if (/^\s*\|/.test(line) && separator(lines[i + 1])) {
      closeList();
      html.push('<div class="table-scroll"><table><thead><tr>' + cells(line).map(s => `<th>${inline(s)}</th>`).join('') + '</tr></thead><tbody>');
      i += 2;
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) html.push('<tr>' + cells(lines[i]).map(s => `<td>${inline(s)}</td>`).join('') + '</tr>');
      i--; html.push('</tbody></table></div>'); continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) { closeList(); html.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`); continue; }
    const item = line.match(/^\s*(?:([-*])|\d+\.)\s+(.+)$/);
    if (item) {
      const type = item[1] ? 'ul' : 'ol';
      if (type !== list) { closeList(); list = type; html.push(`<${type}>`); }
      html.push(`<li>${inline(item[2])}</li>`); continue;
    }
    closeList();
    if (line.trim()) html.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  if (code.length) html.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`);
  return html.join('\n');
}
module.exports = { notificationSummary, renderReportMarkdown };
