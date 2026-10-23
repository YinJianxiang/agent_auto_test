'use strict';
// Do not persist raw HTML, form values, storage, cookies or request headers.
function safeUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:', 'about:'].includes(url.protocol)) return `${url.protocol}[REDACTED]`;
    url.username = ''; url.password = ''; url.search = '';
    url.hash = url.hash.split('?')[0].split('&')[0];
    if (/(token|secret|password|authorization)=/i.test(url.hash)) url.hash = '[REDACTED]';
    return url.href;
  } catch { return '[unavailable]'; }
}
async function captureFailure(page, routes) {
  const dom = await page.evaluate(() => {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('script,style,meta,link,noscript,iframe,object,embed,svg,textarea,select,[contenteditable],[type=password],[type=hidden]').forEach(e => e.remove());
    for (const element of [clone, ...clone.querySelectorAll('*')]) {
      for (const attr of [...element.attributes]) if (!['id','class','role','aria-label','aria-selected','aria-current','placeholder','data-testid'].includes(attr.name)) element.removeAttribute(attr.name);
    }
    return clone.outerHTML.slice(0, 150000);
  }).catch(() => '[DOM unavailable]');
  return { captured_at: new Date().toISOString(), url: safeUrl(page.url()), routes,
    dom, limitations: ['Sanitized DOM omits form values and active content; visible business text may remain. Screenshot is a separate local artifact.'] };
}
module.exports = { safeUrl, captureFailure };
