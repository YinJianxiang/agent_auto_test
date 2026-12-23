'use strict';

const path = require('node:path');

const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', colon: ':', sol: '/' };
function unescapePath(value) {
  return value.replace(/&(amp|quot|apos|lt|gt|colon|sol|#\d+|#x[\da-f]+);/gi, (raw, key) => {
    if (key[0] !== '#') return entities[key.toLowerCase()];
    const n = Number(key.slice(1).replace(/^x/i, '0x'));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw;
  });
}

// Keep the source text, including title, whitespace, BOM and line endings, outside
// the URL span. Only the migration plan knows which old targets have successors.
function rewrite(text, oldFile, newFile, map) {
  const paths = /^[a-z]:[\\/]|^\\\\/i.test(oldFile) ? path.win32 : path.posix;
  const from = paths.dirname(oldFile), to = paths.dirname(newFile);
  const markdown = /\.(?:md|markdown)$/i.test(oldFile);
  const missing = [];
  let changed = 0;

  function link(raw, md = false) {
    const url = raw.trim();
    if (/^data:/i.test(url)) return raw;
    const source = url.match(/^(?:&#(?:\d+|x[\da-f]+);|[^?#])*/i)[0];
    if (!source) return raw;
    let name = unescapePath(source);
    if (md) name = name.replace(/\\([ ()<>\[\]])/g, '$1');
    if (/^file:/i.test(name)) {
      if (!/^file:\/\/(?:localhost)?\/(?!\/)/i.test(name)) return raw;
      name = name.replace(/^file:\/\/(?:localhost)?/i, '').replace(/^\/(?=[a-z]:\/)/i, '');
    } else if (/^[a-z][\w+.-]*:/i.test(name) && !/^[a-z]:[\\/]/i.test(name)) return raw;
    if (/^[\\/]{2}/.test(name)) return raw;
    try {
      name = decodeURIComponent(name.replace(/(?<=\d)%(?![\da-f]{2})/gi,'%25')).replaceAll('\\', '/');
    } catch {
      missing.push(source);
      return raw;
    }
    const target = /^[a-z]:\//i.test(name) ? path.win32.normalize(name) : paths.resolve(from, name);
    const mapped = map(target);
    if (!mapped) {
      missing.push(source);
      return raw;
    }
    if (!paths.isAbsolute(name) && paths.resolve(to, name) === mapped) return raw;
    const relative = paths.relative(to, mapped) || '.';
    const encoded = relative.split(paths.sep).map(part => encodeURIComponent(part)
      .replace(/['()]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('/');
    const next = paths.isAbsolute(relative) ? 'file:///' + encoded.replace(/^([a-z])%3A/i, '$1:') : encoded;
    if (next === source) return raw;
    changed++;
    return raw.replace(source, () => next);
  }

  function tag(open) {
    // Consume other attributes too so markup quoted in a title is not a link.
    return open.replace(/(\s+([^\s=<>]+)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
      (all, prefix, key, double, single, bare) => {
        if (!/^(href|src)$/i.test(key)) return all;
        const quote = double != null ? '"' : single != null ? "'" : '';
        return prefix + quote + link(double ?? single ?? bare) + quote;
      });
  }

  const html = /<!--[\s\S]*?(?:-->|$)|<[a-z][\w:-]*(?=\s|\/?>)(?:[^'"<>]|"[^"]*"|'[^']*')*>/gi;
  const md = /^ {0,3}(`{3,}|~{3,})[^\r\n]*[\s\S]*?(?:^ {0,3}\1[ \t]*\r?$|(?![\s\S]))|(`+)[^\r\n]*?\2|(?<!\\)\[(?:\\.|[^\]\\\r\n])*\]\([ \t]*|^ {0,3}\[[^\]\r\n]+\]:[ \t]*/gm;
  const tokens = markdown ? new RegExp(html.source + '|' + md.source, 'gim') : html;
  let out = '', start = 0, match;
  while ((match = tokens.exec(text))) {
    const token = match[0];
    if (token.startsWith('<!--')) continue;
    if (token.startsWith('<')) {
      out += text.slice(start, match.index) + tag(token);
      start = tokens.lastIndex;
      const raw = token.match(/^<(script|style|textarea|title)\b/i);
      if (raw) {
        const close = new RegExp(`</${raw[1]}\\s*>`, 'ig');
        close.lastIndex = start;
        tokens.lastIndex = close.exec(text) ? close.lastIndex : text.length;
      }
    } else if (token.trimStart().startsWith('[')) {
      const offset = tokens.lastIndex;
      const dest = destination(text, offset, token.trimEnd().endsWith(':'));
      if (!dest) continue;
      out += text.slice(start, dest.start) + link(text.slice(dest.start, dest.end), true);
      start = dest.end;
      tokens.lastIndex = dest.after;
    }
  }
  return { text: out + text.slice(start), changed, missing };
}

// Legacy reports also contain unquoted spaces and balanced parentheses.
function destination(text, offset, definition) {
  let depth = 0, end = offset;
  let quote = text[offset] === '<' ? '>' : '';
  for (; end < text.length && !/[\r\n]/.test(text[end]); end++) {
    if (definition) continue;
    if (text[end] === '\\' && /[()"'<>]/.test(text[end + 1])) end++;
    else if (quote) {
      if (text[end] === quote) quote = '';
    } else if (/["']/.test(text[end]) && /\s/.test(text[end - 1])) quote = text[end];
    else if (text[end] === '(') depth++;
    else if (text[end] === ')' && depth-- === 0) break;
  }
  if (!definition && text[end] !== ')') return null;
  const body = text.slice(offset, end);
  const value = body.replace(/\s+(?:"[^"]*"|'[^']*'|\([^()]*\))\s*$/, '').trimEnd();
  if (!value) return null;
  const inset = /^<[^<>]*>$/.test(value) ? 1 : 0;
  return { start: offset + inset, end: offset + value.length - inset, after: end };
}

module.exports = { rewrite };
