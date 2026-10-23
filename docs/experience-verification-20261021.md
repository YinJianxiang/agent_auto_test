# 用户指导经验闭环验证

## 实现范围

- experience CLI：原话来源捕获、候选审阅、显式业务指导确认、执行验证、不可覆盖版本、失效版本、范围隔离、冲突键检查和冻结检索快照。
- 新workflow_version=2：knowledge审阅前置门禁、采用经验关联用例、feedback回流后置门禁。旧v1流程兼容并标记缺少经验门禁。
- Agent入口更新：收到可复用纠正时按Skill触发capture；没有后台监听客户端聊天。
- 默认本地存储，可指定独立store；尚无线上服务上传和远程检索。

## 实测

`npm test`：213/213通过，日志 `.test-workbench/experience-regression-final.log`。

新增经验与工作流定向检查：19/19通过，覆盖范围扩大、来源变化、候选误采用、显式规则无需重复批准、PASS标签不足、实际断言证据、版本冻结、失效、冲突、缺少检索审阅与缺少反馈。

已在配置工作区 `D:/Project/agent-auto-test-trial-20261020-navigation/agent-auto-test-1792476075135` 升级并通过doctor、正常及故意失败的实际Chromium全流程自检：

- capture → publish → retrieve → adopt → 用例关联 → 实际执行 → diagnosis → feedback → COMPLETE。
- 采用经验却未关联用例时拒绝登记cases。
- 采用经验却漏填反馈时拒绝COMPLETE。
- 故意失败用例保留FAIL，阻止自动重试。
- 回流不会把user-confirmed自动升级为verified，也不会创建额外版本。

升级备份：该工作区 `.test-workbench/experience-upgrade-1792559498871/`。升级前后比对确认.env、项目主配置、工作台配置及登录态原样保留；未执行真实业务写操作。

## 发布

ZIP：`.artifacts/releases/agent-auto-test-1792559447043.zip`。

SHA256：`390FBC30BA199F3E81D2D202B8CDEE24360C022A5EF78274EA27BCECE476A437`。

ZIP内92个清单文件均校验通过，不含本机.env、.auth、经验库或运行证据。

## 待验收

DeepSeek客户端自主提取指导、真实业务经验语义质量及线上服务接入仍需验收。哈希和门禁能检查记录完整性与引用关系，不能证明Agent真的理解经验或识别所有语义冲突。下一步在客户端新会话新建v2流程，用一次真实用户纠正验证“下次主动检索、在正确范围采用、不适用时说明原因”。操作细节见[经验闭环](experience-workflow.md)。
