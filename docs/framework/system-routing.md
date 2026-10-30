# 通用系统识别与项目配置

框架只提供配置加载、识别、导航和页面身份检查。系统名称、品牌、URL、功能特征、入口及源码仓库/词表由项目配置提供；业务知识库解释业务含义，不替代执行配置。默认仍按黑盒功能流程执行，系统识别只负责进入正确页面。

## 接入其他项目

1. 参考[通用项目目录示例](../examples/system-catalog.example.yaml)创建项目配置，登记自己的`systems`、`navigation`和`runtime`。
2. 在`test-workbench.yaml`设置`project_config`，或使用`HARNESS_PROJECT_CONFIG`，命令支持时也可传`--project-config`。优先级为显式参数、环境变量、工作区配置；工作区只设置`project_id`时使用其目录下的`system-catalog.yaml`。
3. 输入目标页面的名称、路由或已观察的页面证据，框架按该项目规则分类并导航。实际地址可由环境配置覆盖。

未选择项目时返回`SYSTEM_CATALOG_NOT_CONFIGURED`，不会默认加载智投。仅导入框架模块或显式传入独立目录进行识别时，不要求预先加载某个业务项目。没有足够页面信息时保留待定位，不猜业务系统。

源码扫描是可选辅助能力。仓库清单和业务词表配置在`intelligence.source_scan.projects`和`business_terms`；源码根目录通过命令`--source-root`、`HARNESS_SOURCE_ROOT`或项目`intelligence.source_root`提供。`MARKET_SOURCE_ROOT`仅为旧配置兼容别名。扫描器识别通用路由/接口语法，不包含某业务的URL前缀白名单。

```powershell
npm run requirements -- classify --project-config docs/examples/system-catalog.example.yaml --text "Fulfillment Portal /fulfillment/orders"
```

以下智投系统是本仓库项目的配置实例，不是框架内置系统列表。

## 目标

测试框架在生成页面用例前，先判断需求属于哪个系统。**系统归属未确认时，不允许继续猜菜单、猜路由或生成可执行 UI 用例。**

## 两套系统

| 系统 | 标识 | 主要证据 | 导航方式 |
|---|---|---|---|
| Market Admin 旧系统 | `market-admin` | `旧后台`、`点众智投平台`、`/market-admin/`，以及菜单/角色/权限/组织机构管理 | 登录后留在旧后台，使用旧菜单或 iframe |
| 大圣新系统 | `dasheng` | `大圣系统`、`点众智投系统`、`/newdz/`，以及投放过程管理、素材生产、自动投放等功能簇 | 先登录 Market Admin，再通过已配置的大圣入口切换到 `/newdz` |
| 跨系统流程 | `cross-system` | 同一需求同时出现旧系统和大圣系统的明确品牌或路由 | 按“旧系统前置操作 → 大圣入口 → 新系统页面”分阶段执行 |
| 待确认 | `unknown` | 没有足够品牌、路由、截图文字或功能证据 | 阻断 UI 自动执行，要求补充截图、菜单路径或目标 URL |

## Harness 决策顺序

1. **明确品牌和路由优先**：`/newdz`、`/market-admin`、系统名称权重最高。
2. **截图/OCR 文字参与判断**：通过 `visualEvidence` 输入页面标题、菜单、URL 或静态资源路径。
3. **功能簇辅助判断**：例如“投放过程管理 + 素材生产”归入大圣；单个弱关键词不会强行归类。
4. **冲突即跨系统**：同时命中新旧系统明确证据时，生成 `cross-system` 导航计划。
5. **证据不足即阻断**：输出 `unknown` 和原因，而不是打开页面后无目标地搜索。

## 输出结构

`classifyRequirementSystem()` 输出：

- `target_system`：最终系统归属；
- `confidence`：置信度；
- `scores`：新旧系统证据分数；
- `evidence` / `reasons`：命中的规则和原因；
- `navigation_plan`：入口系统、目标系统、是否需要跳转及推荐的 `goto-system` 启动动作；
- `requires_manual_confirmation`：是否必须人工确认。

TAPD 分析生成的草稿用例会把上述内容写入 `metadata.system_classification` 和 `metadata.navigation_plan`。如果结果是 `unknown`，`executableIssues()` 会阻止执行。

## 命令示例

```powershell
npm run --silent requirements -- classify --text "先登录 Market Admin，再跳转大圣系统 /newdz/home"

npm run --silent requirements -- classify `
  --file docs/requirement.md `
  --visual-evidence "浏览器地址包含 /newdz/，页面标题为大圣投放系统"
```

## 环境配置

实际导航地址和入口选择器不写死在用例中，由 `environments/<环境>.json` 的 `systems` 提供：

```json
{
  "systems": {
    "market-admin": {
      "baseURL": "http://host/market-admin/",
      "urlIncludes": "/market-admin/"
    },
    "dasheng": {
      "baseURL": "http://host/newdz/home",
      "entrySystem": "market-admin",
      "entrySelector": "a[href*=\"/newdz/\"]",
      "urlIncludes": "/newdz/"
    }
  }
}
```

因此，需求分析负责判定“去哪套系统”，环境配置负责说明“在这个环境怎么进去”，页面用例只负责验证具体业务功能。
