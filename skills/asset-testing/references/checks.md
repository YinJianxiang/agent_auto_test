# 导入与授权分流

- **[客户端 APP 导入](../../../docs/test-data/assets/client-app-import.md)**：核导入前的渠道与绑定状态，保留模板表头，用文本保存长 ID。提交后按原始 ID 查关联，避免截断或同名误绑。
- **[书单／剧单上传](../../../docs/test-data/assets/book-list-upload.md)**：选目录中未上传的书剧，保存后对照 ID、名称和投放阶段。配置抽屉出现不能证明广告已提交。
- **空资产**：对照[组织与应用映射](../../../docs/business-knowledge/shared/account-assets.md)查实际选中组织、平台标识、分包和审核状态，不凭单个空字段判断无授权。
- **授权异常**：先排除后台会话、账户停用及网络问题。仅对获准账户按[恢复指引](../../../docs/business-knowledge/shared/account-authorization.md)使用[同步工具](../../../docs/runtime/tool-execution.md)。只有刷新明确限流才按提示等待重试一次，仍失败则阻塞；恢复后只读确认，不重发业务请求。
