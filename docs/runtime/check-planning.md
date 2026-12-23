# 按检查点准备和执行

适用于已有正式用例、部分依赖暂缺或已有样本可复用的工作流。所有实例、样本清单、证据和新用例版本都保存在当前需求的 output 目录。旧版用例和执行证据保持不变。

## 规划

在登记 cases 后查看 next 返回的 check_plan。带本地样本清单时运行

```powershell
npm run agent -- plan-checks --workflow <workflow.json> --inventory <inventory.json>
```

没有清单时省略 --inventory。使用当前登记的 cases 文件，检查其哈希。命令只读取文件。每个原编号列出 independent、deferred 和各点的 blockers。independent 表示可进入设计复核，不代表通过准备核验。

- 在 first_generation_review.checks 里分别描述页面提示、提交受理、逐对象终态、恢复核对。requires 只引用实际所需资源。步骤的 requires 同时生效。depends_on 仅指向排在前面的必要检查点，后续检查继承阻塞和日期。
- 一个目标保留原编号。把多广告、跨日、跨账户等条件分配给实际依赖它的检查点。区分原需求和补充探索。旧版只有单个 result 的用例需先按证据细化，框架不会据标题猜测业务语义。
- 有部分缺口时，review_draft 提供保留步骤的原索引、重排后的检查点和 deferred_checks。检查 shared_step_indices，分开共享步骤中的提交动作和页面断言。核对隐含的登录、选择和导航依赖，不可直接执行草稿。
- 从最新完整基线生成新版本，保留原编号及所有未选用例。更新 steps、expected、test_design、规则映射及 first_generation_review。把未验项写到 first_generation_review.deferred_checks，每项含 id、origin、expected、reason。已延期的步骤不能留在可执行动作里。重算复核版本后登记 cases，再按 next 完成绑定、准备和预检。延期需求会让业务验收保持 partial，补充探索单列。
- 只有本次实际核对通过的检查点才能从未验清单移除。单独陈述所选范围通过率、原文件执行比例及规则覆盖。恢复时结合历史执行记录，避免再次提交已有结果的业务操作。

## 样本清单与日期

以下是清单结构示例。时间、更换后的证据文件和 SHA-256 都以本地核验结果为准。attributes 中使用字符串，包含足以唯一识别对象和业务条件的字段。

```json
{
  "environment_ref":"market-admin-test",
  "account_profile":"market-admin-env",
  "samples":[{
    "id":"row-a","environment_ref":"market-admin-test","account_profile":"market-admin-env",
    "date":"2026-01-02","object_id":"A","attributes":{"object_id":"A","state":"paused"},
    "checked_at":"2026-01-03T00:00:00Z","valid_until":"2026-01-03T01:00:00Z",
    "evidence":{"file":"<本地核验文件>","sha256":"<文件哈希>"}
  }]
}
```

在 first_generation_review.resources 对应资源增加 match，例如 `{"object_id":"A","state":"paused"}`。可用清单顶层 date 限定查询日期。只有唯一匹配且证据仍有效的记录会成为候选。资源和步骤复核后才能改成 ready。跨用例复用时，资源和样本同时填 from_case，样本还要有 verified_state 为 true 和匹配的 object_id。核实上一轮最终读数、是否已恢复和当前对象状态，不能凭上一轮提交成功推定。使用前重新确认账号授权和恢复条件。

绑定计划顶层 inventory 填入清单的 file 和 sha256，单个绑定项增加 sample_check 指向检查点 id。日期输入的 fill 和回显的 expect-value 使用 `"value":"{{sample_date}}"`。绑定会固定日期并要求存在回显断言。日历控件按实测选择年月日，再分别核对起止输入框的值后搜索。多日期冲突时分别设计各日期查询，不猜测默认日期。任务登记及执行前会再核对配置身份、清单哈希、有效期及证据。

## 失败排查

根据 next 的 binding_hints 和报告定位最后一次失败步骤。先核对截图、当前路由和已提交状态。导航需等待目标页面可操作，按钮优先用 role 和 name，列表按业务 ID 唯一定位。用新版本修复并重新绑定，保留原预期。定位器未验证、写入结果不明或清理未完成时不得自动重试业务操作。

智投首页在默认跳转完成前可能已显示菜单。执行器对仍处于首页初始化路由的导航点击，在原超时预算内等待路由稳定及控件可见。超时返回 `MARKET_MENU_NOT_READY`，不补点。到达业务页后仍按 `page_ready` 核对路由与独立页面标识。

`binding_hints[].navigation` 按同一 Run 的最新尝试核对系统、页面范围、操作者、就绪条件和动作版本。若有 `same_path_pass`，先对比成功与失败的步骤时间和失败现场的路由记录，不凭单次失败改定位器。若有 `alternative`，按用例编号审阅前 `steps` 步，隔离验证后再绑定。相同位置的失败可合并排查，`related_failures` 最多列出五个其他编号。提示不执行动作，不替代预检，也不改变业务结果。
