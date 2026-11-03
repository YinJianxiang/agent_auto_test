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
  const documents = [], warnings = [], reviewItems = [], assets = [], visited = new Set();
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
      for (const item of source.review_items || []) reviewItems.push({ ...item, document_id: id });
      documents.push({ id, parent_id: parentId, status, content: source.content, fragments: inventory.fragments,
        meta: { title: source.title, source: source.source || kind, url: link, truncated: Boolean(source.truncated), sha256: sha256(source.content), content_revision_hash: contentRevisionHash(source.content), fetched_at: new Date().toISOString(), version: source.version || null, pagination: source.pagination, raw_structure: rawStructure } });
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
  if (options.previous) result.changes = compareEvidence(result, options.previous);
  return result;
}

module.exports = { fetchRequirementDocument };
