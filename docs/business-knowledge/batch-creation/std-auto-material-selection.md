# 头条智擎版自动化投放：素材圈选规则与测试知识

> 业务归属：批创／创建前素材配置、圈选与项目分配。整理日期：2026-10-20。
> **证据状态：当前本机源码实现观察，不等于业务需求确认、部署验证或测试通过。** 本次未访问被测系统、数据库或媒体，未创建广告。重点覆盖 `syhplay`（客户端免费短剧）的剧情／剧场／网赚；付费短剧与小说只在代码明确支持的边界内说明，不泛化。

## 1. Agent 使用入口与适用边界

- 本文供分析和生成用例阶段显式阅读，不恢复旧知识快照默认加载，不改变执行器、权限、Action 契约或运行配置。
- 结构化场景在[场景目录](<std-auto-material-selection/scenarios.json>)；精确版本、文件 SHA256 和源码范围在[源码清单](<std-auto-material-selection/source-manifest.json>)；表单细节在[前端分析](<std-auto-material-selection/frontend-analysis.md>)，SQL与后端细节在[后端分析](<std-auto-material-selection/backend-analysis.md>)。
- 场景目录是**无动作的知识设计清单**，不是框架正式 rule-catalog、TestTask 或可执行 case-source；没有假造 `confirmed`、`BOUND`、PASS、定位器或业务授权。正式生成仍走[规则审阅与绑定流程](<../../requirement-understanding.md>)。
- 代码回归测试可使用“当前实现预期”；业务验收须结合本次需求审阅独立预期。下文标注的实现风险必须保留，不能为迎合实际响应修改预期。

## 2. 实现链路与接口：不要按注释猜编号

源码基准：admin `3ee32145c3`；前端 `4ad92b4b3`；job `a5a3bfed`。提交号仅为 HEAD，实际文件哈希才是本次内容依据，不代表工作树干净或线上同版本。

前端菜单 → 素材配置抽屉 → 保存配置 → 发起批创时加载规则 → `batchSelectAndDistributeByRule` → 构建三类素材查询 → SQL过滤 → 分池排序／打乱 → 按项目切片 → 组装项目素材。调度发起消息、规则圈选、创建成功是三个不同阶段。

| 实际接口（前缀 `/adminNew/api`） | 行为 | 测试要点 |
|---|---|---|
| 4415 | 分页列表 | 非管理员且未设全局可见时，限定当前创建人 |
| 4416 / 4417 / 4418 | 新增／编辑／软删除 | 编辑、删除要求id；默认规则检查冲突；删除设置delFlag |
| **4419** | **复制规则** | 源id必填；服务端复制非默认规则 |
| **4420** | **手动ID圈选** | materialIds、materialIdType必填；media/market；数字ID规范化 |
| **4421** | **按规则批量圈选的测试接口** | 返回每项目三类ID数组与SQL，不代表真实建广告 |
| 4422 | 规则详情 | id必填；直接getById，不能由此推断所有权／有效性已校验 |
| 4423 | 当前用户有效规则、不分页 | 业务线空时syhplay；场景可筛选；selectedIds实际按单个Long解析 |

依据：[Controller](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/api/tt/controller/TtStdAutoMaterialController.java#L62-L345>)。文件顶部4419/4420注释与实际注解相反，**以@RequestMapping为准**。前端“复制”另有表单复制再走4416的路径，不应强制断言会发4419。

### 4421请求与结果

```json
{"id": 123, "bookId": "测试内容ID", "account": "测试账户", "totalProjectCount": 2}
```

以上是形状示例，不能作为真实测试数据执行。`totalProjectCount`省略默认1；每个项目都复制同一account；`projectIndex`虽在DTO中存在，方法未使用，结果始终按整个批次返回。业务数据位于DataTip封装内，需实际响应确认封装字段，不能仅断言HTTP 200。

结果对象包含 `materialResults`（每项 `hqMaterialIds/newMaterialIds/adxMaterialIds`）及 `sqlList`。多账户主体并集测试不能靠此接口单次传入多个账户，需后端单测或已授权的真实批创链路。该POST需要框架`api-write`；随机新素材开关开启时会推进Redis游标，**不是无副作用的纯预览**。

## 3. 场景、内容关系与手动ID

| 项目 | 源码行为 | 可断言内容 |
|---|---|---|
| 剧情自动圈选 | 不主动忽略bookId；关系解析开关启用时扩大关联内容ID，最多3个 | 准备原剧、改名链、无关剧，不混入无关内容；记录关系开关 |
| 剧场自动圈选 | 忽略bookId；新素材附二级标签“通用口播” | 修改传入bookId不应改变这项内容过滤逻辑 |
| 网赚自动圈选 | 忽略bookId；新素材附二级标签“网赚” | 可跨内容，但仍受权限和其他条件限制 |
| 手动market ID | 使用用户可见范围、头条视频限制（GDT另走其限制）、video、可推送审核状态；允许三方 | ID存在但无权限／不可用也可能进入notExists，不代表物理不存在 |
| 手动media ID | 先按media映射内部素材，再查用户可见、video及可推送状态 | 返回仍是媒体ID，不要与内部ID混比 |
| 手动剧情分组 | 解析原始内容ID，按原始内容ID组织bookMaterialMap | 检查关联链与返回ID类型 |
| 手动网赚／剧场 | 不按book校验，bookMaterialMap为空 | existsMaterialIds仍返回有效ID |

依据：[手动圈选](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L137-L286>)、[自动查询构建](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L539-L736>)。**Controller注释称剧情bookId必填，但4421方法没有显式必填校验**；不要把注释直接当成已实现的后端错误预期。

## 4. 三类自动素材圈选

### 4.1 公共过滤不等于三类字段完全相同

三类均设置用户可见范围、头条视频限制、`sourceType=video`、内部可推送审核状态，以及可配置的头条预审状态闸门。当前[头条规格方法](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/model/MaterialQuery.java#L503-L510>)限制：0<文件字节数<=524288000，原始时长>=4000毫秒，bit_rate>=516；宽高比四舍五入两位为0.56且宽720–1440，或1.78且宽1280–2560。不要把这个原始时长毫秒值与表单秒值直接比较。预审闸门默认空表示不额外过滤，但**不取消内部审核状态限制**。业务线空时回退`syhplay`。

名称包含：`A,,B__C` → `(包含A AND 包含B) OR 包含C`；名称排除以`,,`拆分，逐项排除。包含与排除同时存在时同时生效，不是后者覆盖前者。依据：[名称转换](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1424-L1438>)、[SQL分组](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L214-L221>)。

版式：空或-1不设过滤，1横版，其余非空非-1映射竖版。时长、名称、标签、拒审、关联项目数分别取各类型的条件对象，不能把顶层新素材条件断言到HQ或ADX。

关联项目数按当前智擎业务线连接`ad_tt_material_project_count`；缺记录用0，正左界执行`>=`，右界非空执行`<=`，左右界均包含。它不是当前项目数，也不是用户个人创建数。依据：[SQL](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1683-L1705>)。

### 4.2 优质素材（HQ）

- 有`materialHqConfigs`才处理；逐条读取配置，`targetNum`空或<=0跳过。
- 每条含业务线范围、统计周期、指标、消耗、指标过滤方式和数量；`hqCondition`提供版式／时长／名称／标签／拒审／关联项目数。
- 业务线范围：1全小说，2当前业务线（默认），3全新媒体短剧，4自定义列表。统计表根据业务线、场景、dayType及深表开关路由，不支持的表或指标组合跳过。
- 当前syhplay：网赚使用`ad_material_pline_wz_day_v2_syhplay`，其他场景使用`ad_material_pline_book_day_v2_syhplay`；统计SQL使用目标表最新cdate分区，而非简单“当天”。
- 当前业务线预取上限=`targetNum × bestMaterialPrefetchTimes`（默认10）；先预取候选再过滤，过滤后不足不保证重新补查全池。
- SQL有materialWhereBy为空才叠加消耗>10的分支，但本链路调用头条视频规格方法会填充materialWhereBy，**不能推断本链路固定要求消耗>10**。用户minConsume/maxConsume按>=、<=应用；`filterType=2`才应用指标上下界；`filterType=3`升序，其他降序。升序也仅在预取候选子集内排序，不保证全库最小值。
- **每条HQ查询和取用上限始终是targetNum，不按项目数放大**。多配置按内部素材id跨配置去重，重复导致短缺时不再次查询补足。

依据：[HQ实现](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L539-L647>)、[预取SQL及边界](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1370-L1474>)。

### 4.3 新素材

- 仅`needBaseMaterial=1`启用；条件取规则顶层。不应由“新素材”名称推断入库当天或绝对未投放。本路径沿用MaterialQuery默认excludeAdx=true，排除有adx_material_id的素材；HQ明确设置excludeAdx=false，不能将HQ也视为非三方池。
- 处理创建时间、时长、版式、场景二级标签、名称、三类标签、拒审、关联项目数。
- 时间枚举：1当天；2当天-1日；3当天-2日；4当前日期减6个月；5当天-6日；6当天-14日；7当天-29日。返回日期起点，不是滚动N×24小时；服务器时区和数据库日期基准须在测试中冻结。
- 单账户入口传account时，按Redis使用集合或DB使用记录排除该账户已用素材；**批量入口查询池时传account=null，不执行这项已用排除**。4421走批量入口，即使请求account非空也不等同单账户selectByRule。
- 批量非随机分支查询上限=每项目新素材需求×项目数，然后固定种子打乱。普通查询只有显式配置排序字段才生成对应ORDER BY，不能泛化为总是按入库时间倒序。
- 随机开关默认false，仅syhplay网赚且二级标签非空适用；是Redis多游标近似抽样，不是严格均匀随机。强制索引须预先存在；Redis异常有降级，数据库候选查询错误会抛出；CAS最多重选3次，不能断言跨批次绝不重复。

依据：[新素材条件](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L658-L831>)、[时间与随机开关](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1202-L1234>)、[日期映射](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1388-L1407>)。

### 4.4 三方素材（ADX）

- 仅`needAdxMaterial=1`启用，还需要可用`adxCondition`；设置只选ADX，字段来自adxCondition。
- `adxNumConfig`格式为`排序方式,数量__排序方式,数量`。1抓取时间、2曝光、3转化、4热度；SQL按对应字段降序并以id降序补排序。
- 无分组时单查询按id排序；格式不够两段或数量<=0的分组跳过。
- 批量分配下**每一排序分组**的limit都改成总需求，而非保留各组原数量比例。多组按顺序合并、内部id去重，不再做全局指标重排；分池切片时不额外打乱。
- 剧情支持关联内容；剧场／网赚忽略内容。但这里没有复用新素材的场景二级标签赋值，不能给三方素材自动添加同样的必选标签预期。

依据：[ADX实现](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1050-L1168>)。

## 5. 主体、标签、拒审与项目分配

批量入口先去重projectAccounts、从账户表取company_name组成主体并集。在启用相关条件时：任一所选主体命中本主体拒审或排除标签，整批排除该素材；包含标签在任一所选主体命中即可。无可解析主体不能当成“已验证所有主体安全”。拒审配置`null/-1`不过滤，0本主体，2全局。依据：[批量主体](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L447-L470>)、[标签与拒审](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1441-L1502>)。

### 5.1 数量计算的入口差异

批量入口使用**项目索引0命中的MaterialConfig**作为全批参考；不是每个项目各自匹配startIndex/endIndex。区间匹配含左右端点，找不到匹配时回退最后一条。

| 数量来源 | 每项目需求的当前实现 |
|---|---|
| 自定义且字段非空 | 直接取对应materialHqNum/materialNewNum/materialAdxNum，不乘creativeNum |
| HQ回退 | 各HQ配置targetNum求和 |
| 新素材回退 | 自动生成配置取materialHqNum；自定义配置取materialNewNum×creativeNum（creativeNum空默认1）；多配置求和 |
| ADX回退 | adxNumConfig各组数量求和 |

依据：[批量参考配置](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L438-L445>)、[数量解析](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1236-L1342>)。

### 5.2 切片公式：不足不是统一报错或强制不重复

对每个类型独立分池。设池长度M、每项目需求K、从0开始项目索引i：

```text
M=0或K<=0：空数组
start=(i*K)%M
count=min(K,M)
result[j]=pool[(start+j)%M]，j=0..count-1
```

例如有序池`[101,102,103]`、K=2，三个项目依次是`[101,102]`、`[103,101]`、`[102,103]`。跨项目复用，但项目内部不重复补满。若M=1且K=2，每项目只有1项。HQ／非随机新素材先按`Objects.hash(ruleId,resolvedBookId)`固定种子打乱；候选池内容或原始顺序不稳定时仍不能承诺跨请求完全一致。

源码504行“互不重复”注释不适用于不足场景，应以[切片实现](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1284-L1297>)为准。三类型之间未在此批量方法做统一去重；下游组装需另验，不能由各池内部去重推断整个项目不重复。

自动投放资源组装按项目合并HQ、新素材、ADX，[toMaterialVos](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/api/tt/service/impl/TtStdAutoLaunchResourceResolver.java#L562-L578>)再按内部ID保留首次，**不是按signature去重，也不补回跨类型重复损失**，最后检查非空；**至少一个素材不等于数量满足配置**。依据：[真实创建前分配调用](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/api/tt/service/impl/TtStdAutoLaunchResourceResolver.java#L261-L297>)。materialRule／materialChannelRule虽有存储和展示字段，本批量选择方法未据其分支，不能仅凭字段名断言全账户复用／平均分配已在此处生效。

## 6. 配置管理与默认规则

默认冲突按创建人、有效标记、业务线过滤；syhplay还按场景（场景非空时）。编辑排除自身。syhplay剧场／网赚与上架天数无关，同场景已有默认即冲突；剧情等按上架天数闭区间交集判断。

- 左空=0、右空=正无穷；`[0,1]`和`[1,2]`冲突。
- 左=-1为无上架时间分组，只与同类左=-1冲突。
- cltplay在Controller强制场景为剧情。
- 服务端复制设置名称`复制-源ID-原名称`、defaultType=0、记录originalId、使用当前创建人；前端表单复制为另一条路径。
- DTO注释的统一200上限不是当前UI全部场景事实：河马／短剧分配总数1–800、小说1–200；HQ河马／短剧每条0–500且合计<=1000，小说每条0–100且合计<=400。这些是前端校验，不是数据库约束，不证明API绕过前端也会拒绝。

### 三种抽屉不能使用同一套断言

| 前端分支 | 特有行为 |
|---|---|
| 河马syhplay | 剧情／剧场／网赚；后两者隐藏并清空上架范围、关闭并重置ADX；HQ范围固定到syhplay |
| 短剧cltplay、cltmain | 无场景选择；要求上架时间；支持ADX；提交putScene=null，cltmain追加deliverBookType=1（付费小说投短剧） |
| 小说cpsshort、cpsfree | 无场景、上架范围、关联项目数；提交对应字段null、materialRule=1；新书禁用并清空近12个月选项 |

保存先做复杂业务校验再基础必填；HQ targetNum<=0跳过逐行校验但原模型仍可提交。前端只有首条分配配置。关联项目数上限取2012字典，不能写死。响应code200或210均可能显示保存成功，必须再验保存结果及业务条件。真实URL来自动态菜单route.url，组件目录不是已观测导航路径。详见[前端分析](<std-auto-material-selection/frontend-analysis.md>)。

依据：[冲突实现](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/TtStdAutoMaterialServiceImpl.java#L149-L210>)、[复制实现](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/TtStdAutoMaterialServiceImpl.java#L248-L274>)。

## 7. 服务 agent-auto-test 的准备与独立断言

**执行测法（落库优先、4421仅调试、三类造数、数量口径）见专文：[测试执行经验](std-auto-material-selection-testing.md)。** 下文保留准备清单与框架映射摘要；与专文冲突时以专文为准（2026-10-20确认：正式验收优先查 `ad_tt_uni_project.video_material_ids`）。

### 7.1 最小准备清单

1. 冻结当前需求范围：业务线、场景、素材类型、入口（手动／单项／批量／真实批创）、规则revision、主体与部署版本。
2. 使用隔离测试账户、当前创建人的规则和可见素材；准备命中、单条件不命中、边界、缺统计、跨主体、池不足样本（闭集前缀）。
3. 每条素材固定内部id、media id、内容与关联关系、名称、时长、宽高、创建时间、内部审核、头条预审、拒审、标签、关联项目数及统计指标；具体ID只放本次任务，不写通用知识。
4. 冻结时钟、服务器时区、统计最新分区、Nacos开关、Redis游标/已用集合、测试前快照和清理方案。代码默认值不证明线上取值。
5. 独立预期在创建／调用前由闭集与分配公式算出；不能将4421返回ID、sqlList或创建响应反抄为唯一预期。

### 7.2 框架映射

- UI：先观察正确业务线抽屉的DOM／URL／截图再绑定；页面保存可用mock（不落库）。源码菜单是候选导航依据，不是浏览器观察证据。
- API：`api-request`须相应授权；4421仅调试圈选，正式验收不默认依赖。
- DB：`db-query`（`db-read`）按`batch_id`查`ad_tt_uni_project.video_material_ids`（或ubmax的`material_id_list`）；库中无hq/new/adx分类列。造数须read-write与`direct-db-write`。
- 精确集合：确定性隔离池可断言完整ID；随机／并列排序场景断言候选成员、资格、数量上限与可解释复用。
- 每条正式规则绑定独立oracle；缺需求时保留待确认，不伪造确认。

详细权限与动作见[扩展Action](<../../runtime/extended-actions.md>)；正式规则与绑定见[需求理解](<../../requirement-understanding.md>)。

## 8. 优先回归与待确认

P0：默认闭区间冲突；手动ID权限；名称AND/OR；拒审主体并集；关联项目数缺记录=0；HQ配置消耗上下界与预取不足；HQ不放大；池不足循环；批量不排已用；空池创建前阻止；4421副作用。

P1：改名链上限3、时间枚举、ADX分组去重与批量limit、随机开关／游标降级、分段配置只用index0、跨类型重叠、前后端复制路径差异、不同抽屉校验。

静态核对还发现现有`MaterialMapperSqlTest.bestMaterialPrefetchFiltersStatsBeforeLimit`期望预取子查询在LIMIT前做HAVING过滤，而当前预取XML把指标过滤放在外层；**仅记录源码与测试断言疑似不一致，未运行测试，不能宣称实际失败**。测试文件中的期望也不能自动覆盖当前代码观察。

需要业务或部署证据裁定：HQ是否应按项目扩池；批量是否应排已用；多段配置是否应逐项目生效；池不足是否允许重用／减量；materialRule在完整链路中的真实职责；默认规则场景为空及4421非法项目总数的期望错误码；跨类型素材重复的最终去重与数量口径。**这些是实现风险／差异，不在本次直接定为线上缺陷。**
