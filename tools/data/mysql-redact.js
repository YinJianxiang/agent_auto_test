'use strict';
const sensitive = /pass(word|wd)?|pwd|secret|token|credential|auth|cookie|session|keymaterial|apikey|privatekey|salt|phone|mobile|email|idcard/i;
const mask = '[REDACTED]';
function normalized(text) {
  return text.normalize('NFKC').replace(/\\u([a-f\d]{4})|\\x([a-f\d]{2})/gi,
    (_, u, x) => String.fromCharCode(parseInt(u || x, 16))).replace(/[\s_.\-\p{Cf}]/gu, '');
}
function secretKey(key) {
  const name = normalized(key);
  return sensitive.test(name) || /密码|密钥|验证码|手机号|accesskey|apikey|privatekey|idcard|keymaterial/i.test(name)
    || /%[\da-f]{2}|&#|\\/i.test(name);
}
function clean(value, depth) {
  if (depth > 12 || ArrayBuffer.isView(value)) return mask;
  if (Array.isArray(value)) return value.map(v => clean(v, depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,v]) =>
    [key, secretKey(key) ? mask : clean(v, depth + 1)]));
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (/\b(?:mysql2?|rediss?|jdbc:mysql):\/\/|\b(?:DB_PASSWORD|REDIS_PASS|access_token|passwd|pwd)\s*[:=]/i.test(text)) return mask;
  if (text.length >= 8 && /^[A-Za-z0-9+/_-]+=*$/.test(text)) {
    const decoded = Buffer.from(text, 'base64').toString('utf8').trim();
    if (!decoded.includes('\uFFFD') && (/^[{[\"]/.test(decoded) || secretKey(decoded))) return mask;
  }
  // Do not echo opaque encoded payloads, malformed structured data or JSON
  // strings with escaped keys. Preserve ordinary scalar values and IDs.
  if (/^[\[{\"]|%[a-f\d]{2}|\\[ux][a-f\d]{2}|&#|^data:|^0x[\da-f]+$|^eyJ|^W3s|^W3si|^7b22|^5b7b/i.test(text)
      || /(?:password|secret|token|authorization|api_?key)\s*[:=]|\bbearer\s/i.test(text)) return mask;
  return value;
}
function redact(row) { return clean(row, 0); }
function maskDDL(value) {
  return String(value).replace(/'(?:''|\\[\s\S]|[^'\\])*'|"(?:""|\\[\s\S]|[^"\\])*"|\b0x[\da-f]+\b|\/\*[\s\S]*?\*\//gi, "'[REDACTED]'");
}
module.exports = { redact, maskDDL, secretKey };
