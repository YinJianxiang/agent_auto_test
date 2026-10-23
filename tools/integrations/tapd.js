'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('../common');

const DEFAULT_BASE_URL = 'https://api.tapd.cn';

class TapdFetchError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'TapdFetchError';
    this.cause = options.cause;
    this.status = options.status;
  }
}

function loadEnvFile(file = path.join(ROOT, '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1] in process.env) continue;
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

function parseTapdStoryRef(value) {
  const text = String(value || '').trim();
  const workspace = text.match(/tapd\.cn\/(?:tapd_fe\/)?(\d+)\//i)?.[1] || '';
  const story = text.match(/dialog_preview_id=story_(\d+)/i)?.[1]
    || text.match(/\/stories\/view\/(\d+)/i)?.[1]
    || text.match(/\/story\/detail\/(\d+)/i)?.[1]
    || text.match(/(?:^|[?&])story_id=(\d+)/i)?.[1]
    || (() => {
      try { return new URL(text).searchParams.get('id') || ''; } catch { return ''; }
    })();
  return { workspaceId: workspace, storyId: story || '' };
}

function toLongId(shortId, workspaceId, baseUrl = process.env.TAPD_API_BASE_URL || DEFAULT_BASE_URL) {
  const value = String(shortId || '').trim();
  if (!/^\d+$/.test(value) || value.length > 9) return value;
  const prefix = String(baseUrl).includes('api.tapd.cn') ? '11' : '10';
  return `${prefix}${workspaceId}${value.padStart(9, '0')}`;
}

function timeoutMs() {
  const seconds = Number(process.env.REQUIREMENT_FETCH_TIMEOUT_SEC || 30);
  return Math.max(Number.isFinite(seconds) ? seconds : 30, 5) * 1000;
}

function authHeaders() {
  const token = String(process.env.TAPD_ACCESS_TOKEN || '').trim();
  if (token) return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Via: 'mcp' };
  const user = String(process.env.TAPD_API_USER || '').trim();
  const password = String(process.env.TAPD_API_PASSWORD || '').trim();
  if (!user || !password) throw new TapdFetchError('TAPD credentials missing: set TAPD_ACCESS_TOKEN or TAPD_API_USER + TAPD_API_PASSWORD');
  return { Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`, 'Content-Type': 'application/json', Via: 'mcp' };
}

function htmlToMarkdown(html) {
  let text = String(html || '');
  if (!text.trim()) return '';
  text = text.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = tag.match(/\bsrc=["']([^"']+)["']/i)?.[1] || '';
    const alt = tag.match(/\balt=["']([^"']*)["']/i)?.[1] || 'image';
    if (!src) return '';
    return `![${alt}](${src.startsWith('/') ? `https://www.tapd.cn${src}` : src})`;
  });
  text = text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p\s*>/gi, '\n\n')
    .replace(/<\/(div|tr|li)\s*>/gi, '\n').replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '');
  return text.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#39;/gi, "'").replace(/&quot;/gi, '"').replace(/\n{3,}/g, '\n\n').trim();
}

async function request(endpoint, params = {}) {
  loadEnvFile();
  const base = String(process.env.TAPD_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');
  const url = new URL(`${base}/${String(endpoint).replace(/^\//, '')}`);
  url.searchParams.set('s', 'mcp');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const retries = Math.max(Number(process.env.TAPD_HTTP_RETRIES || 3), 1);
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs());
    try {
      const response = await fetch(url, { headers: authHeaders(), signal: controller.signal });
      const text = await response.text();
      let payload;
      try { payload = JSON.parse(text); } catch (error) { throw new TapdFetchError(`TAPD returned invalid JSON: ${text.slice(0, 200)}`, { cause: error, status: response.status }); }
      if (!response.ok) throw new TapdFetchError(`TAPD HTTP ${response.status}: ${text.slice(0, 300)}`, { status: response.status });
      if (!payload || typeof payload !== 'object') throw new TapdFetchError('TAPD response is not a JSON object');
      return payload;
    } catch (error) {
      lastError = error.name === 'AbortError' ? new TapdFetchError('TAPD request timed out', { cause: error }) : error;
      const retryable = lastError instanceof TypeError || lastError.name === 'AbortError' || [502, 503, 504].includes(lastError.status);
      if (attempt >= retries || !retryable) throw lastError;
      await new Promise((resolve) => setTimeout(resolve, Math.min(800 * 2 ** (attempt - 1), 5000)));
    } finally { clearTimeout(timer); }
  }
  throw lastError;
}

async function fetchStory(workspaceId, storyId) {
  loadEnvFile();
  if (!/^\d+$/.test(String(workspaceId || ''))) throw new TapdFetchError(`TAPD workspace_id missing or invalid: ${workspaceId}`);
  if (!/^\d+$/.test(String(storyId || ''))) throw new TapdFetchError(`TAPD story_id missing or invalid: ${storyId}`);
  const longId = toLongId(storyId, workspaceId);
  const payload = await request('stories', {
    workspace_id: workspaceId, entity_type: 'stories', id: longId,
    fields: 'id,name,description,status,owner,creator,modified', limit: 1, page: 1,
  });
  const first = Array.isArray(payload.data) ? payload.data[0] : null;
  const story = first && first.Story;
  if (!story || typeof story !== 'object') throw new TapdFetchError(`TAPD story not found: workspace=${workspaceId} id=${longId}`);
  const title = String(story.name || '').trim() || `story_${longId}`;
  const descriptionHtml = String(story.description || '');
  const markdown = htmlToMarkdown(descriptionHtml);
  return {
    title,
    content: [`# ${title}`, markdown || '_TAPD 描述为空_'].join('\n\n').trim(),
    description_html: descriptionHtml,
    story,
    workspace_id: String(workspaceId),
    story_id: String(longId),
  };
}

async function fetchStoryFromUrl(url) {
  const ref = parseTapdStoryRef(url);
  if (!ref.workspaceId || !ref.storyId) throw new TapdFetchError(`Cannot parse TAPD workspace/story id from URL: ${url}`);
  const story = await fetchStory(ref.workspaceId, ref.storyId);
  return { ...story, url: String(url), source: 'tapd' };
}

async function fetchImageDownloadUrl(workspaceId, imagePath) {
  const payload = await request('files/get_image', { workspace_id: workspaceId, image_path: imagePath });
  const attachment = payload.data?.Attachment;
  if (payload.status !== 1 || !attachment?.download_url) throw new TapdFetchError('TAPD image download URL unavailable');
  return attachment.download_url;
}

module.exports = { TapdFetchError, parseTapdStoryRef, toLongId, htmlToMarkdown, fetchStory, fetchStoryFromUrl, fetchImageDownloadUrl, loadEnvFile };


