const origin = 'https://youhuo.tencent.com';
const status = document.getElementById('status');
const button = document.getElementById('export');

async function context() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  if (!tab?.url || new URL(tab.url).origin !== origin) throw Error('请在腾讯有货页面打开插件。');
  const stores = await chrome.cookies.getAllCookieStores();
  const store = stores.find(item => item.tabIds.includes(tab.id));
  if (!store) throw Error('无法识别当前标签页的 Cookie 存储区。');
  const allowed = await chrome.permissions.contains({
    permissions: ['cookies'], origins: [origin + '/*']
  });
  if (!allowed) throw Error('请在扩展设置中允许访问腾讯有货。');
  // No URL path filter. Include parent-domain cookies available to this host.
  const cookies = (await chrome.cookies.getAll({storeId: store.id})).filter(cookie => {
    const domain = cookie.domain.replace(/^\./, '');
    return 'youhuo.tencent.com' === domain || 'youhuo.tencent.com'.endsWith('.' + domain);
  });
  return {tab, cookies};
}

button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const {tab, cookies} = await context();
    const [frame] = await chrome.scripting.executeScript({
      target: {tabId: tab.id},
      func: () => {
        if (location.origin !== 'https://youhuo.tencent.com') throw Error('页面已切换');
        return Array.from({length: localStorage.length}, (_, i) => {
          const name = localStorage.key(i);
          return {name, value: localStorage.getItem(name)};
        });
      }
    });
    if (!frame || !Array.isArray(frame.result)) throw Error('无法读取页面存储，未导出。');
    const sameSite = {no_restriction: 'None', lax: 'Lax', strict: 'Strict', unspecified: 'Lax'};
    const state = {
      cookies: cookies.map(cookie => ({
        name: cookie.name, value: cookie.value, domain: cookie.domain,
        path: cookie.path, expires: cookie.expirationDate ?? -1,
        httpOnly: cookie.httpOnly, secure: cookie.secure,
        sameSite: sameSite[cookie.sameSite] || 'Lax',
        ...(cookie.partitionKey ? {partitionKey: cookie.partitionKey.topLevelSite} : {})
      })),
      origins: [{origin, localStorage: frame.result}]
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'storage-state_youhuo.tencent.com_' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    status.textContent = '已发起下载，Cookie ' + cookies.length + ' 个，localStorage ' + frame.result.length + ' 条。请确认下载完成。';
  } catch (error) {
    status.textContent = '导出失败，' + error.message;
  } finally {
    button.disabled = false;
  }
});

context().then(({cookies}) => {
  status.textContent = '已读取 ' + cookies.length + ' 个 Cookie。';
  button.disabled = false;
}).catch(error => { status.textContent = error.message; });
