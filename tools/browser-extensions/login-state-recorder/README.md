# 腾讯有货登录态 2.2.0

在扩展管理页重新加载插件并确认新增权限。在腾讯有货页面点击插件，选择“导出登录态 JSON”。导出 Playwright storageState 格式，包含可访问的当前站点 Cookie 和页面 localStorage。Cookie 按域匹配，不按 URL 路径过滤。文件包含登录凭证，请保存在可信位置。导出成功不保证服务端会话仍有效。
