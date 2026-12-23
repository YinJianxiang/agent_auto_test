---
name: test-experience-loop
description: 在测试任务中检索、采用和回流经验，捕获可复用的用户纠正或业务指导。
---

核对[知识包](../../docs/knowledge.md)中的经验版本与原范围。可提取经验证的页面、造数、原因及解决、遗漏边界、断言和媒体差异作为脱敏候选；用 `experience published` 检查重复、冲突和失效，用 `experience feedback --workflow <workflow.json>` 查采用结果。推断与单次观测不是正式口径。

用户纠正操作、补充业务口径或确认测试方法时，按[经验闭环](../../docs/experience-workflow.md)将脱敏原话、消息来源及明确范围写入指导文件，运行experience capture形成候选；Agent审阅类别、触发条件、处理方式和例外后再publish。明确用户业务指导可在原范围内登记user-confirmed，不重复索要确认；操作经验验证后才登记verified。任务开始检索并逐项记录采用/参考/拒绝，采用项关联实际用例；任务结束按Run证据回流，单次PASS不自动发布、扩大范围或替代旧经验。

检索结果和采用关系交给当前工作流；反馈引用实际用例与 Run，实例和清理记录留在本地。
