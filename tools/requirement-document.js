'use strict';

const { fetchStoryFromUrl, parseTapdStoryRef } = require('./integrations/tapd');
const { fetchDingTalkDocument, parseDingTalkUrl, extractDingTalkUrls } = require('./integrations/dingtalk');
const { sha256, safeUrl, contentRevisionHash, evidenceInventory, downloadAsset, compareEvidence } = require('./requirement-evidence');

const recovery = code => {
  if (/CLI_NOT_FOUND/.test(code)) return '检查当前项目的 DWS 安装和 PATH；DINGTALK_CLI_PATH 可指定原生可执行文件。';
  if (/PROFILE_REQUIRED/.test(code)) return '在当前项目 .env 设置 DINGTALK_CLI_PROFILE，明确读取所用组织和账号。';
  if (/AUTH_FAILED|HTTP_401/.test(code)) return '授权已失效或认证失败，请使用 dws auth login 登录对应组织和账号。';
  if (/PERMISSION_DENIED|HTTP_403/.test(code)) return '当前授权身份无文档读取权限，请由文档所有者授予权限后重试。';
  if (/NOT_FOUND|HTTP_404/.test(code)) return '检查文档链接及文档是否已删除；服务可能也会对无权限文档返回不存在。';
  if (/TIMEOUT|RATE_LIMITED|HTTP_429/.test(code)) return '连接超时或服务限流，请稍后重试，必要时检查网络和超时配置。';
  if (/EMPTY|UNSTRUCTURED|UNSUPPORTED_NODE/.test(code)) return 'CLI 未返回可解析正文，请检查节点类型及 DWS 返回格式，不能按已读处理。';
  return '检查网络和文档服务状态；本次未取得完整证据，保留成功部分后重试。';
};

async function fetchRequirementDocument(url, options = {}) {
  if (options.assetDir) options = {...options, assetDir:require('./output-store').resolve(options.assetDir)};
  const documents = [], warnings = [], reviewItems = [], assets = [], embeddedLinks = [], visited = new Set();
  const referenceLinks = options.referenceLinks ?? {};
  if (!referenceLinks || typeof referenceLinks !== 'object' || Array.isArray(referenceLinks) ||
      Object.entries(referenceLinks).some(([id, link]) => !/^[A-Za-z0-9_-]{1,128}$/.test(id) || typeof link !== 'string' || !parseDingTalkUrl(link))) {
    throw Error('--reference-links must be a JSON object mapping block or resource IDs to DingTalk document URLs');
  }
  const maxDocuments = options.maxDocuments || 20, maxDepth = options.maxDepth ?? 3;
  const tapd = options.fetchTapd || fetchStoryFromUrl, dingtalk = options.fetchDingTalk || fetchDingTalkDocument;
  const add = async (link, fn, kind, parentId = null, depth = 0) => {
    const key = parseDingTalkUrl(link) ? 'dingtalk:' + parseDingTalkUrl(link) : link;
    if (visited.has(key)) return;
    if (documents.length >= maxDocuments || depth > maxDepth) {
      warnings.push('LINKED_DOCUMENT_LIMIT_REACHED');
      reviewItems.push({ kind: 'linked-document', url: safeUrl(link), status: 'not-fetched', reason: '读取数量或深度达到上限，正文未取得。' }); return;
    }
    visited.add(key);
    const id = 'document-' + (documents.length + 1);
    try {
      const source = await fn(link, options);
      if (!source.content?.trim()) throw Error('EMPTY_DOCUMENT');
      if (!parentId && options.reserveAssets) options = {...options,assetDir:options.reserveAssets(source.title)};
      const status = source.truncated ? 'PARTIAL' : 'FETCHED';
      const inventory = evidenceInventory(source.content, id);
      let rawStructure;
      if (source.raw_jsonml && options.assetDir) {
        const path = require('node:path');
        const file = path.resolve(options.assetDir, `${id}.jsonml.json`);
        const raw = typeof source.raw_jsonml === 'string' ? source.raw_jsonml : JSON.stringify(source.raw_jsonml);
        require('./atomic-write').atomicWrite(file, raw);
        rawStructure = { file, sha256: sha256(raw) };
      }
      documents.push({ id, parent_id: parentId, status, content: source.content, fragments: inventory.fragments,
        meta: { title: source.title, source: source.source || kind, url: link, truncated: Boolean(source.truncated), sha256: sha256(source.content), content_revision_hash: contentRevisionHash(source.content), fetched_at: new Date().toISOString(), version: source.version || null, pagination: source.pagination, raw_structure: rawStructure } });
      const sourceLines = source.content.split('\n');
      for (const item of source.review_items || []) {
        const marker = item.kind === 'embedded-reference' && `[待审阅嵌入引用：${item.block_id || item.resource_id || item.node_type}]`;
        const line = marker ? sourceLines.findIndex(text => text.includes(marker)) + 1 : 0;
        const review = { ...item, document_id: id, ...(line ? { line } : {}) };
        if (item.kind !== 'embedded-reference') { reviewItems.push(review); continue; }
        const lookup = key => key && Object.hasOwn(referenceLinks, key) ? referenceLinks[key] : undefined;
        const target = parseDingTalkUrl(item.target_url || lookup(item.block_id) || lookup(item.resource_id));
        if (target) {
          const targetUrl = `https://alidocs.dingtalk.com/i/nodes/${target}`;
          await add(targetUrl, dingtalk, 'dingtalk', id, depth + 1);
          const child = documents.find(document => parseDingTalkUrl(document.meta.url) === target);
          embeddedLinks.push({ document_id: id, target_document_id: child?.id, block_id: item.block_id,
            resource_id: item.resource_id, line: review.line, url: targetUrl, status: child?.status || 'not-fetched' });
          if (child?.status === 'FETCHED') continue;
          review.url = targetUrl;
          review.reason = '已定位关联文档，但正文未完整取得；请检查读取状态或递归上限。';
        }
        reviewItems.push(review);
      }
      for (const fragment of inventory.fragments) if (['table-row', 'diagram', 'unclosed-code'].includes(fragment.kind)) {
        reviewItems.push({ kind: fragment.kind, source_ref: fragment.id, document_id: id, line: fragment.line_start, status: 'pending', reason: fragment.kind === 'table-row' ? '核对表头、行列与合并单元格语义，Markdown结构不代表原表完整。' : '需审阅图或代码块含义，未自动推导业务规则。' });
      }
      for (const asset of inventory.assets) {
        const item = await downloadAsset(asset, options.assetDir, { ...options, workspaceId: source.workspace_id,
          ...(asset.kind === 'image' && source.read_image ? { readAsset: source.read_image } : {}) });
        const { original_url, ...publicItem } = item;
        assets.push(publicItem);
        reviewItems.push({ kind: item.kind, asset_id: item.id, document_id: id, line: item.line, status: 'pending', reason: item.status === 'downloaded' ? '文件已落地，仍需实际查看或解析后核对业务规则。' : item.error_detail?.message || item.error });
      }
      if (source.truncated) reviewItems.push({ kind: 'incomplete-document', document_id: id, status: 'pending', reason: '服务返回截断或后续分页标记；未自动假定未公开的分页参数。' });
      for (const nested of extractDingTalkUrls(source.content + '\n' + (source.description_html || ''))) await add(nested, dingtalk, 'dingtalk', id, depth + 1);
    } catch (error) {
      // TAPD errors may include remote response content; keep failure output bounded.
      const code = error.code?.startsWith('DINGTALK_') ? error.code : error.message === 'EMPTY_DOCUMENT' ? 'DOCUMENT_EMPTY' : `${kind.toUpperCase()}_FETCH_FAILED`;
      documents.push({ id, parent_id: parentId, status: 'FAILED', content: '', meta: { url: link, source: kind }, error: code, error_detail: { code, message: recovery(code) } });
      warnings.push(code);
      reviewItems.push({ kind: 'unavailable-document', document_id: id, status: 'pending', reason: recovery(code) });
    }
  };
  if (parseDingTalkUrl(url)) await add(url, dingtalk, 'dingtalk');
  else if (parseTapdStoryRef(url).workspaceId && parseTapdStoryRef(url).storyId) {
    await add(url, tapd, 'tapd');
  } else return { operation: 'requirement_document_fetch', status: 'UNSUPPORTED', requirement_documents: [], warnings: ['UNSUPPORTED_REQUIREMENT_URL'] };
  const usable = documents.filter(d => d.content);
  const status = !usable.length ? 'FAILED' : documents.some(d => d.status !== 'FETCHED') || warnings.includes('LINKED_DOCUMENT_LIMIT_REACHED') ? 'PARTIAL' : 'READY_FOR_CODEX';
  if (documents.some(d => d.meta.truncated)) warnings.push('DOCUMENT_TRUNCATED');
  const imageCount = assets.filter(a => a.kind === 'image').length;
  if (imageCount) warnings.push('IMAGE_LINKS_PRESERVED_NOT_VISUALLY_REVIEWED');
  if (assets.some(a => a.status === 'failed')) warnings.push('ASSET_DOWNLOAD_INCOMPLETE');
  if (assets.some(a => a.kind === 'attachment')) warnings.push('ATTACHMENTS_REQUIRE_CONTENT_REVIEW');
  const downloadable = assets.filter(a => ['image', 'attachment'].includes(a.kind));
  const duplicateImages = new Map();
  for (const asset of assets.filter(a => a.kind === 'image' && a.status === 'downloaded')) {
    const key = `${asset.document_id}:${asset.sha256}`;
    if (!duplicateImages.has(key)) duplicateImages.set(key, new Set());
    duplicateImages.get(key).add(asset.url);
  }
  if ([...duplicateImages.values()].some(urls => urls.size > 1)) warnings.push('DUPLICATE_IMAGE_CONTENT_REQUIRES_REVIEW');
  const result = { schema_version: 2, operation: 'requirement_document_fetch', status, requirement_documents: documents, assets, review_items: reviewItems,
    analysis_readiness: { status: !usable.length ? 'BLOCKED' : status === 'PARTIAL' || reviewItems.length ? 'NEEDS_REVIEW' : 'TEXT_AVAILABLE',
      pending_review_count: reviewItems.length, automatic_rule_confirmation: false, executable_cases_generated: false,
      assets: { status: !downloadable.length ? 'NOT_REQUIRED' : downloadable.some(a => a.status !== 'downloaded') ? 'INCOMPLETE' : 'DOWNLOADED_NOT_REVIEWED',
        total: downloadable.length, downloaded: downloadable.filter(a => a.status === 'downloaded').length,
        failed: downloadable.filter(a => a.status === 'failed').length, not_fetched: downloadable.filter(a => a.status === 'not-fetched').length } }, warnings: [...new Set(warnings)] };
  if (reviewItems.some(item => item.kind === 'embedded-reference')) result.warnings.push('EMBEDDED_REFERENCES_UNRESOLVED');
  result.embedded_links = embeddedLinks;
  if (options.previous) result.changes = compareEvidence(result, options.previous);
  return result;
}

function writeReviewBundle(packet, output) {
  const path = require('node:path');
  const { atomicWrite } = require('./atomic-write');
  const folder = require('./output-store').resolve(path.resolve(output)) + '.review';
  const lines = ['# 需求关联文档审阅', '', `正文获取：${packet.status}；审阅：${packet.analysis_readiness?.status || 'BLOCKED'}。`,
    '', '正文获取成功不代表关联内容或原型已审阅。', '', '## 正文与关联关系', ''];
  for (const [index, document] of (packet.requirement_documents || []).entries()) {
    const name = `document-${index + 1}.md`;
    if (document.content) atomicWrite(path.join(folder, name), document.content);
    lines.push(`- ${document.id}（${document.status}；上级：${document.parent_id || '无'}）：${document.content ? `[正文](${name})` : document.error || '正文未取得'}`);
  }
  const priorities = ['embedded-reference', 'linked-document', 'unavailable-document', 'incomplete-document'];
  for (const link of packet.embedded_links || []) {
    lines.push(`- 嵌入引用：${link.document_id} → ${link.target_document_id || link.url}（${link.status}；块：${link.block_id || '未知'}）`);
  }
  const items = packet.review_items || [];
  const ordered = [...items.filter(item => priorities.includes(item.kind)), ...items.filter(item => !priorities.includes(item.kind))];
  lines.push('', '## 待审阅清单', '');
  for (const item of ordered) {
    const asset = (packet.assets || []).find(entry => entry.id === item.asset_id);
    const local = asset?.file && asset.status === 'downloaded'
      ? ` [本地文件](${encodeURI(path.relative(folder, require('./output-store').resolve(asset.file)).split(path.sep).join('/'))})` : '';
    const locator = [item.document_id, item.line && `第 ${item.line} 行`, item.block_id && `块 ${item.block_id}`,
      item.resource_id && `资源 ${item.resource_id}`, item.asset_id, item.url].filter(Boolean).join(' / ');
    lines.push(`- ${item.kind}（${item.status}）${locator ? `：${locator}` : ''}${local}。 ${item.reason || ''}`);
  }
  if (!ordered.length) lines.push('- 当前证据未报告待审阅项。');
  const file = path.join(folder, 'README.md');
  atomicWrite(file, lines.join('\n') + '\n');
  return file;
}

module.exports = { fetchRequirementDocument, writeReviewBundle };
