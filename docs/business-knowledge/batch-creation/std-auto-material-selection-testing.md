# 头条智擎版素材圈选：测试执行经验

更新：2026-10-20。来源：本轮对圈选实现、4421、三类造数与落库验收的讨论确认。  
配套规则观察：[素材圈选知识](std-auto-material-selection.md)；通用批创方法：[批创测试方法](../batch-creation-testing.md)；清理与批创执行：[执行经验](execution-experience.md)。  
不改变执行框架、Action 契约或权限模型。具体账号、规则 ID、素材 ID 只放本次 TestTask，不写进通用知识。

## 后续方法补充（2026-11-07）

生成及执行书籍模式素材圈选用例时，结合[提交批创后触发素材圈选测试方法](material-selection-trigger-testing.md)：用户日常测试先提交批创，再发起圈选素材流程。必须关联本次任务、核实实际入口及参数，区分圈选与分配结果；若已自动处理不得重复触发。具体Job/流程名称和测试环境配置仍待核实。下文2026-10-20算法、字段与样本条件保留原范围，不自动视为当前业务契约。

## 1. 分层怎么测

| 层 | 目标 | 主手段 | 产物口径 |
|---|---|---|---|
| A. 页面功能 | 抽屉字段、开关联动、校验 | UI；保存可用 **mock 保存**（拦截写接口回假响应，不落库） | 请求体／提示／DOM |
| B. 圈选与分配（调试） | 三类各几个、临时看 ID | 可选 `POST /adminNew/api/4421` | `hq/new/adx` ID 列表 + `sqlList` |
| C. 创建后落库（正式验收优先） | 项目最终素材对不对 | 真实批创 + `db-query` | 项目行上的扁平素材 ID |

**验收默认走 C，不默认走 B。** 4421 只用于调试圈选逻辑或实现回归；不能把 4421 返回值反抄成「独立预期」。完整业务验收仍按批创三部分：页面、能发起创建、创建产物符合配置。

### mock 保存

页面点保存，但用框架网络 mock 截住保存 URL 并返回假成功。只验前端校验与提交字段，不污染规则表。与 `data_fixtures` 造数不是一回事。

### 4421 是什么

智擎版素材规则的**测试圈选接口**：`POST /adminNew/api/4421`。按规则 ID 调用与批创相同的 `batchSelectAndDistributeByRule`，返回每项目三类 ID 与 SQL，**不创建广告**。走批量池语义：请求里的 `account` **不会**做「账户已用新素材排除」。随机新素材开关开启时会推进 Redis 游标，有副作用，须 `api-write` 授权并说明。

`scenarios.json` 是无动作知识设计清单，不是可执行 case；须补 `actions` 并走规则审阅／绑定／Task／Run。

## 2. 正式验收：校验落库表（优先）

智擎 STD 主路径创建成功后，以项目表扁平素材 ID 为准（库中**没有** hq／new／adx 分类列）。

| 表 | 用途 |
|---|---|
| `ad_tt_uni_project_job` | `batch_id`、任务／构建状态 |
| **`ad_tt_uni_project`** | **`video_material_ids`**（智投素材 ID JSON 数组）、`video_material_list`；成功参考 `sync_status=30` |
| `ad_tt_auto_fill_material_detail` | STD 尾部补素材时的 `material_submit_ids`（有开才查） |

新媒体 ubmax：`ad_tt_ubmax_project.material_id_list`，`project_status=30`。

推荐步骤：

1. 创建前冻结独立预期：闭集候选 ID、每项目大约数量（来自分配配置；池不足／复用时放宽）、命中与排除样本。
2. 提交批创，保存 `batch_id`。
3. `db-query`（须 `db-read`）按 `batch_id` 查项目，等待成功态。
4. 解析 `video_material_ids`，断言：非空（业务要求时）、全部 ID ⊆ 闭集、不含排除样本、数量落在可解释区间。
5. 清理仅删本次创建记录（见执行经验）；不删素材主数据、策略、媒体项目，除非本轮另有授权。

跨类去重后的最终集合以落库为准，优于「4421 三类简单拼接」。若必须证明分类来源，用闭集特征（是否 ADX、是否有 HQ 日表行、二级标签）在断言侧解释，或额外用 4421 作调试旁证，不以旁证覆盖落库结论。

## 3. 三类素材怎么造（闭集）

公共硬规格（三类都要过）：`source_type=video`、`audit_status=5`、`0 < material_size ≤ 524288000`、`material_duration ≥ 4000`(ms)、`bit_rate ≥ 516`，宽高比 round 两位为 `0.56`（竖）或 `1.78`（横）且宽在对应区间；测试账号可见。

| 类型 | 关键条件 | 附属 |
|---|---|---|
| 新素材 | `adx_material_id IS NULL`；`properties_first` 非 NULL 且 ≠`原始外采`；网赚 `second_level_label=网赚`，剧场=`通用口播` | 按规则 `materialCdate` 设 `cdate`；剧情设 `book_id` |
| 三方 ADX | `adx_material_id` 非空；规则 `needAdxMaterial=1` | `ad_adx_material` 写曝光／转发等排序字段 |
| 优质 HQ | 素材合格；对应业务线日表在 **`MAX(cdate)` 最新分区** 有 `self_material_id` 行 | 网赚用 `ad_material_pline_wz_day_v2_syhplay`，剧情／剧场用 book 表；`excludeAdx=false`，可与 ADX 同 ID |

名称前缀隔离（如 `AUTO_BATCH_T_`），规则名称包含同前缀，避免捞到脏数据。HQ 日表样本常不足，优质用例通常要自插统计行。有租约列优先 `data_fixtures`；无合适租约列时按[公共造数说明](../../test-data/execution.md)使用本轮完整唯一身份管理隔离行，或走授权业务入口。名称前缀不能单独证明归属。

## 4. 「该几个」怎么算（独立预期）

分配配置（自定义模式取 `materialConfigs` 中 index=0 匹配项）：每项目 `H=materialHqNum`、`N=materialNewNum`（需开新素材）、`A=materialAdxNum`（需开三方），项目数 `P`。

- 每项目目标：HQ=`H`，新=`N`，ADX=`A`（落库为扁平合计，跨类同 ID 去重后可能 `< H+N+A`）。
- 新／三方池目标约 `N×P`、`A×P`。
- **HQ 每条配置只按 `targetNum` 查询，不按项目数放大**；多项目时池常小于 `H×P`，切片允许跨项目复用；单项目只取 `min(配置数, 池大小)`，不自复制凑满。
- 批量入口不排除账户已用新素材。

独立预期只能来自事先记下的闭集 ID 与上式数量，不能来自 4421／创建响应反抄。

- **强断言（闭集）**：落库 ID 集合等于或可解释地等于准备集合的切片结果。
- **弱断言（复用现成库）**：数量区间 + ID ⊆ 事先查好的候选集；不验绝对洗牌顺序。

## 5. agent-auto-test 落地顺序

1. 读本文件与[圈选知识](std-auto-material-selection.md)；冻结场景（业务线／场景／是否真实创建）。
2. 准备闭集样本与规则；写出独立预期（数量＋候选／排除 ID）。
3. A 层需要时用 mock 保存；C 层建可执行 case：`api-request` 提交批创 → 轮询／查询 `batch_id` → `db-query` 断言 `video_material_ids`。
4. B 层仅在调试圈选时加 4421；预期仍用闭集 oracle。
5. `cases validate` → Task（授权：`api-write`／`db-read`，造数另加 `direct-db-write`）→ Run → dry-run → execute。
6. 报告分层写结论：页面／创建／落库；缺媒体账号时媒体侧标待验证，不能用内部成功冒充媒体验收。

## 6. 易错点

- 用 4421 返回当唯一预期；或期望库表分出 hq／new／adx。
- 把 HQ 查询量按 `×P` 算；或认为 4421 带 account 即排除已用。
- 剧场／网赚新素材缺二级标签导致空池。
- HQ 统计未落在最新 `cdate` 分区。
- 把 `scenarios.json` 当可执行用例直接跑。
- 清理时删媒体项目或素材主数据（违背「只删创建记录」约定时）。
