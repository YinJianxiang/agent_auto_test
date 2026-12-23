# Allure 执行可视化

标准 `npm run execute -- --run <run.yaml>` 执行结束后，输出 Markdown 报告，并在 Run 同目录生成 `allure-results/`。Allure 导出只读运行记录，不重新执行、造数或提交业务任务。HTML 生成需要 Allure CLI；本机已安装 Allure 2.39.0。

旧 Run 可补导出。用实际 Run 文件定位轮次，不按 Run ID 拼目录：

```powershell
$runFile = '<实际 run.yaml 路径>'
$runDir = Split-Path -Parent $runFile
npm run allure-report -- export --run "$runFile"
allure generate "$runDir/allure-results" --output "$runDir/allure-report"
npm run allure-report -- serve --report "$runDir/allure-report" --port 5055
```

单个需求可由结构化业务判定文件关联多个 Run，并包含未执行用例。例如本轮 R3：

```powershell
npm run allure-report -- export --manifest docs/requirements/r3-material-boost-20261013/execution-assessment.json --output .test-workbench/allure/r3-material-boost-20261013/results
allure generate .test-workbench/allure/r3-material-boost-20261013/results --output .test-workbench/allure/r3-material-boost-20261013/report
npm run allure-report -- serve --report .test-workbench/allure/r3-material-boost-20261013/report --port 5055
```

每个需求判定文件配置 `case_source`、可选冻结版本 `case_source_revision` 和按用例 ID 的 `assessments`。`passed` 必须关联真实已结束的 PASS；`partial` 保存检查范围与未验证原因；`blocked` 保存缺口，不伪造 Attempt 或执行时间。普通 Run 未配置业务判定时显示“业务覆盖未评估”。

| 记录 | Allure 显示 |
|---|---|
| 实际执行 PASS 且业务检查通过 | 绿色 Passed |
| 已绑定断言 PASS，业务验证部分完成 | 黄色 Broken，分类“部分验证通过”并明确实际执行仍为 PASS |
| 实际执行 FAIL / ERROR | Failed / Broken，附真实错误 |
| 未执行、缺数据、阻塞 | 灰色 Skipped，附原因 |

报告附步骤截图、失败现场与执行依据 JSON。原用例文件与 Run 冻结版本不一致时，不拿当前动作冒充历史动作，只展示运行时已记录的步骤证据并提示版本缺口。原始记录缺少每步时间，旧报告中的步骤耗时会显示未知；不估算或编造耗时。Allure 百分比是工具的测试状态统计，不是需求覆盖率。

输出默认保存在 `.test-workbench/`，Git 忽略；需要保存或分享时打包整个 HTML 报告目录及附件。这里的本地服务只监听 `127.0.0.1`。本机首次 Java 生成曾因默认内存分配失败，使用 `JAVA_OPTS=-Xms32m -Xmx256m -XX:ReservedCodeCacheSize=32m -XX:CICompilerCount=2` 后生成成功。
