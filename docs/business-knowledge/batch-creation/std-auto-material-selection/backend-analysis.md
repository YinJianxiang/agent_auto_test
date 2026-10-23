# 头条智擎版 std_auto 自动投放：后端素材圈选规则分析

分析范围：仅 `D:\Project\market\market-job\market-job`、`D:\Project\market\market-admin\market-admin` 当前源码；未使用 snapshot / aicontrol-analysis 副本。仅静态阅读，不连接数据库、Redis、Nacos、MQ、媒体或投放服务，未读取密钥配置，未执行测试。以下行号对应分析时工作区源码。

## 1. 入口与职责：不要把调度服务当素材选择器

- [TtStdAutoDeliveryService:68–95](<D:/Project/market/market-job/market-job/src/main/java/com/dz/glory/job/service/TtStdAutoDeliveryService.java#L68-L95>) 在 job 工程筛选规则、选书并派发消息；[98–119](<D:/Project/market/market-job/market-job/src/main/java/com/dz/glory/job/service/TtStdAutoDeliveryService.java#L98-L119>) 当前只接入 syhplay + 网赚 + 定时规则。此类没有直接查询素材。
- 管理配置的是 [TtStdAutoMaterialServiceImpl:98–135](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/TtStdAutoMaterialServiceImpl.java#L98-L135>)：新增/编辑把 materialConfigs、materialHqConfigs、hqCondition、adxCondition 序列化存储；不是素材池查询。其 [Mapper:9](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/mapper/TtStdAutoMaterialMapper.java#L9>) 仅继承 BaseMapper，没有圈选专用 XML。
- 真正圈选为 [StdAutoSpecifiedMaterialServiceImpl:298–334](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L298-L334>) 单次预览；[344–399](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L344-L399>) 按单项目索引分配；[415–511](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L415-L511>) 批量统一池分配。读取走 MARKET_READ，但随机新素材算法还会读写 Redis 游标，不能把调用圈选 service 视为完全无副作用。
- 新构建链 [TtStdAutoLaunchResourceResolver:261–297](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/api/tt/service/impl/TtStdAutoLaunchResourceResolver.java#L261-L297>) 对自动素材调用批量入口，依次拼接 HQ→新→ADX，按项目处理；只断言最终非空，不断言达到配置总数。

## 2. 公共硬条件与可见权限

### 2.1 规格

三类圈选均调用 [MaterialQuery:507–510](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/model/MaterialQuery.java#L507-L510>)，SQL 硬条件：

```sql
source_type='video'
AND material_size > 0 AND material_size <= 524288000
AND material_duration >= 4000
AND bit_rate >= 516
AND (
 (round(material_width/material_height,2)=0.56 AND material_width BETWEEN 720 AND 1440)
 OR (round(material_width/material_height,2)=1.78 AND material_width BETWEEN 1280 AND 2560)
)
```

即单位为字节/毫秒，500MiB、4秒、码率516均包含边界；宽高比按 MySQL round 两位判断，不是严格 9:16/16:9。规则额外时长以秒配置，SQL ×1000 后闭区间，[MaterialMapper.xml:501–505](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L501-L505>)。版式 null/-1 不限、1=横版、其他非空非-1=竖版。无规则配置的额外最大时长硬上限。

均设 auditStatus=5，并可叠加运行期开关给出的头条预审状态 IN 集合；集合为空则不筛头条预审，不等于永远要求 tt_audit_status=2，[MaterialMapper.xml:334–357](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L334-L357>)。

### 2.2 可见范围

[MaterialQuery:531–544](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/model/MaterialQuery.java#L531-L544>) 把用户ID/姓名/部门写进查询；user 为 null 会 NPE。超级管理员绕过常规可见范围，设计管理员另排除他人“仅自己可见”。实际 [MaterialMapper.xml:382–409](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L382-L409>)：本人上传可见；否则全员/部门/人员范围命中，或 sponsor/director 例外，并且 view_end_time 为空或不早于数据库当天。人员兼容姓名/用户ID。不要只用素材归属人做权限断言。

### 2.3 名称、标签、拒审、项目数

- 名称包含先按 `__` 分组（组间 OR），组内 `,,` 拆词（组内 AND）；排除按 `,,` 拆词，各词 NOT LIKE 且 AND。SQL LIKE 不转义 `%`/`_`，应作为通配符边界测。见 [service:1424–1438](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1424-L1438>) 和 [SQL:214–255](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L214-L255>)。
- 批量先按非空账户去重，一次查 ad_account 的 company_name，再主体去重，[service:447–470](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L447-L470>)。本主体拒审排除=任一所选主体存在 tt_reject 为 NULL 或非0记录即排除；无记录不排除。标签包含=任一主体 EXISTS 命中；标签排除=任一主体存在命中排除标签即整批排除。SQL 在 LIMIT 之前执行，[SQL:168–203](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L168-L203>)。
- auditStatus 配置 null/-1=不筛拒审，0=本主体，2=全局，其他值忽略。单账户用 LEFT JOIN，批量0且有主体用 NOT EXISTS；主体列表为空会退回单主体且 mainBody=null，应覆盖账户不存在/主体空的行为，[service:1441–1502](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1441-L1502>)。
- 关联项目数 JOIN `ad_tt_material_project_count`，按规则业务线（空兜底 syhplay）；无计数记录视0；左界仅 >0 才应用，右界非null即应用，均闭区间，[SQL:1691–1705](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1691-L1705>)。左0等效不限制；右0专门可筛“未关联项目”。这不是按当前账户的项目数。

## 3. 三类候选池

### 3.1 优质 HQ

[service:539–647](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L539-L647>) 按 materialHqConfigs 原始顺序逐条查：targetNum 为null或<=0跳过；单条 putMode、消耗范围、filterType、指标范围写进 query，公共 hqCondition 给版式/时长/名称/标签/拒审/关联项目数。

- **每条 SQL limit 始终为 targetNum，不按项目数放大，scale/totalNeeded 在此方法未用于取量。** 后续按 ID 跨 HQ 配置去重，先出现配置优先；去重短缺不二次查询。
- 业务线范围：null默认2=当前线；1=全小说；3=全短剧；4=自定义列表。统计表由场景+业务线决定：syhplay 网赚→ad_material_pline_wz_day_v2_syhplay，其余→ad_material_pline_book_day_v2_syhplay；其他线规则见 [1353–1385](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1353-L1385>)。不支持表/不合法指标跳过当前配置，不报整个圈选失败。
- 剧情按 bookId，关联剧开关启用时最多扩3个；网赚/剧场忽略 bookId，[607–615](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L607-L615>)。注意统计表按 d.book_id 筛，公共 where 还会按 m.book_id 筛。
- 统计数据使用全表 max(cdate)，不一定当天：[SQL:1393–1420](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1393-L1420>)。
- 当前业务线预取 targetNum×bestMaterialPrefetchTimes（代码默认10），先在统计表聚合、按 prefetchOrderExpression **降序** LIMIT；再 JOIN 素材、权限/审核/规格/项目数/消耗/指标过滤，最终按指标排序与 limit，[SQL:1373–1474](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1373-L1474>)。因此过滤后的短缺不表示全库缺少，升序 filterType=3也只是预取子集内升序；系数<=0使预取分支关闭。
- filterType=2才启用 minMetric/maxMetric 闭区间；3升序；其他降序。排序未加 ID 打平，并列不保证稳定。非预取路径也聚合、HAVING后排序，[SQL:1549–1583](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1549-L1583>)。
- **不能套用“HQ默认消耗>10”**：SQL该分支只在 materialWhereBy 空时生效；本圈选填了头条规格，故不触发。
- hqCondition.materialCdate 没有在 applyHqConditionToQuery 中应用；HQ也未应用新素材场景二级标签。HQ setExcludeAdx(false)，可以和ADX池重复。

### 3.2 新素材

[service:658–736](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L658-L736>)：固定规则业务线/空兜底syhplay（但普通素材 SQL 不直接对 m 做业务线筛，仅供统计关联等用途）；剧情 bookId/最多3关联剧，网赚/剧场不分书；二级标签网赚=网赚、剧场=通用口播、剧情不筛。默认 excludeAdx=true，因此排除 adx_material_id 非null。

- materialCdate 枚举：1当天，2昨日零点，3前日零点，4前6个月，5前6天，6前14天，7前29天；其他/null不限。是JVM Calendar日期起点，SQL m.cdate>=，与数据库日期跨时区边界需测，[1388–1407](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1388-L1407>)。
- 单账户入口会排除已用素材：开关true从Redis集合NOT IN；false用SQL NOT EXISTS，且仅数据库当天，[SQL:151–166](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L151-L166>)。**批量统一池给 account=null，不执行此账户已用排除**。
- 精确总需求>0时limit=每项目新素材数×项目数；预览 fallback=max(配置需求×3,300)，不是“最多300”。
- [SQL:1614–1636](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1614-L1636>) 普通查询仅当 orderByFields 非空才 ORDER BY id desc；新素材query未赋值该字段（字段无默认值），故**不能保证入库倒序**。后续固定种子洗牌也不能弥补输入无稳定顺序。
- 新/ADX公共条件额外 `delete_status=0 AND properties_first<>'原始外采'`；properties_first NULL 也被SQL三值逻辑排除，[SQL:1683–1705](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1683-L1705>)。HQ仅删除/审核硬条件，没有相同 properties_first 排除。

### 3.3 随机新素材：只在批量入口生效

[service:1220–1233](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1220-L1233>) 要求开关开启（默认关闭）+网赚+syhplay+非空二级标签；单次预览/按索引单项目入口仍走旧方法。

- [740–831](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L740-L831>) 根据上传日期附近ID求下界、max(id)上界；Redis以 ruleId维度轮询多游标，默认4个、限制1..16且不超过ID区间长度，TTL至少1小时（代码默认30天）。不是等概率全库随机，也不是按book/account独立游标。
- [834–890](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L834-L890>) 从游标向后按ID升序取需求量，不足则从下界回绕到游标前；LinkedHashSet去重，再随机洗牌；每500个ID回查明细并保序。回查时消失的ID跳过，不再次补量，回查SQL未重验审核/权限/删除等条件，存在并发状态变化窗口。
- SQL强制 idx_std_new_random_seek，缺索引会直接失败，无旧SQL兜底；ID候选共享所有过滤，JOIN可能放大行数时用DISTINCT，[SQL:1640–1680](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/material/mapper/xml/MaterialMapper.xml#L1640-L1680>)。
- Redis不可用时降级本批随机起点；CAS冲突最多3轮重选，仍冲突保留最后结果；写游标失败也保留结果，因此跨批重复并非严格禁止。数据库查询异常直接抛出。
- 下界SQL取 `order by cdate asc limit 1` 的ID，不是窗口内MIN(id)；若ID与入库时间并非严格单调，可能漏掉窗口内较小ID。第一段SQL也没显式用事先max(id)封顶，期间新增ID可进入结果。

### 3.4 ADX三方

[service:1049–1169](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1049-L1169>) needAdxMaterial=1且有adxCondition才查；强制 adx_material_id 非null；独立名称/时长/版式/日期/标签/拒审/项目数条件，不自动加网赚/通用口播二级标签。

`adxNumConfig` 用 `__` 拆组、每组 `排序类型,数量`。类型1/默认=抓取时间，2=曝光，3=FORWARD_NUM（注释称转化，实际枚举字段需以定义为准），4=热度。每组按该字段desc,id desc；结果LinkedHashMap按ID去重、先组优先，无去重后补查询。批量totalNeeded>0时**每组都取整个批量ADX总需求**而不是各组数量×项目数，可能过量池后仅切片消费。无分组配置的单次预览按ID倒序且无limit；批量若无法算ADX需求则不查，入口语义不同。

## 4. 需求、排序与补量：测试预期的关键

[service:438–445](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L438-L445>) 批量以项目index=0匹配的MaterialConfig统一算每项目数；不是逐个项目index分段取配置。按索引单项目接口则按传入index匹配；匹配区间为闭区间，无匹配取最后配置，[1300–1342](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1300-L1342>)。自定义优先直接取materialHqNum/materialNewNum/materialAdxNum（此分支不乘creativeNum）；自动模式/缺字段降级各自全局计算。

HQ及普通新素材以 `Objects.hash(ruleId,resolvedBookId)` 为种子洗牌；ADX不额外洗牌；随机新素材自行非确定洗牌。固定种子不保证不同数据库返回顺序下结果相同。

真正分配 [sliceForProject:1288–1297](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImpl.java#L1288-L1297>)：

```text
start = (projectIndex * perProjectCount) % poolSize
count = min(perProjectCount, poolSize)
取 pool[(start+i) % poolSize], i=0..count-1
```

- 池>=全批需求时各项目切片互不重叠；池不足全批需求时跨项目允许循环复用；池<单项目需求时单项目只拿池大小，不重复自身凑够数量。不要相信代码504行“互不重复”的无条件注释。
- HQ、新、ADX各池独立分配，HQ可能与新/ADX同ID。最终 [resolver:562–578](<D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/api/tt/service/impl/TtStdAutoLaunchResourceResolver.java#L562-L578>) 再按ID跨类别去重（HQ先保留），**不按signature去重、不跨项目最终去重、不补回被删重复的数量**。
- 所谓“补量”仅存在随机ID回绕找更多候选、跨项目取模复用、预览扩大查询量；没有通用“优质不足拿新素材补齐/放宽条件/重查到足量”的兜底。最终项目只要非空可继续；完全为空报错。
- 数量为0/负值返回空；批量totalProjectCount<=0抛IllegalArgumentException，rule不存在返回项目数个空占位。批量乘法Math.multiplyExact可抛溢出；单项目入口普通int乘法没有同等保护。

## 5. 现有测试与建议

### 5.1 已有（仅阅读，未执行）

- [StdAutoSpecifiedMaterialServiceImplTest:15–32](<D:/Project/market/market-admin/market-admin/src/test/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialServiceImplTest.java#L15-L32>) 明确验证池24、需求176，两个项目都得24且第二项目从ID9回绕，证明短缺允许跨项目复用。
- [StdAutoSpecifiedMaterialBatchQueryTest:29–52](<D:/Project/market/market-admin/market-admin/src/test/java/com/dz/market/admin/media/service/impl/StdAutoSpecifiedMaterialBatchQueryTest.java#L29-L52>) 仅验证主体一次selectList、不逐账号selectOne；未验证实际素材过滤。
- [MaterialMapperSqlTest:69–123](<D:/Project/market/market-admin/market-admin/src/test/java/com/dz/market/admin/material/mapper/MaterialMapperSqlTest.java#L69-L123>) 用MyBatis BoundSql验证随机候选保留条件、ID范围、强索引、DISTINCT开关、超时、下界SQL；是无数据库SQL结构测试。
- **疑似回归**：[MaterialMapperSqlTest:125–170](<D:/Project/market/market-admin/market-admin/src/test/java/com/dz/market/admin/material/mapper/MaterialMapperSqlTest.java#L125-L170>) 测试名及断言要求预取子查询GROUP BY后HAVING消耗/指标，再LIMIT。当前XML预取分支没有该HAVING、消耗/指标在外层，静态上与断言冲突。应先在离线单测环境运行确认，不可凭测试名声称已实现“过滤后预取”。

### 5.2 推荐测试矩阵（不连接外部服务）

1. **服务Mockito单测**：捕获MaterialQuery，分别覆盖网赚/剧场/剧情、syhplay空兜底、book最多3关联、三类启停、用户权限、规则缺失、非法JSON、用户null、0/负需求、整数溢出。
2. **HQ去重/短缺**：配置A/B各取同ID、targetNum=2、多项目scale=3，断言SQL仍2、池去重减少且不补查询；捕获预取=20，filterType2/3；max(cdate)过旧、表路由、无效指标被跳过。
3. **SQL边界**：审核5/非5、头条预审集合空/非空；500MiB±1、4s±1ms、码率515/516、宽高比round边界、宽度两端、最大时长闭区间；properties_first NULL/原始外采/普通；项目数0/缺失/边界；日期午夜及JVM/DB时区差。
4. **名称/主体标签**：`A,,B__C`应(A且B)或C；排除任一词即淘汰；空分组/中文逗号/通配符；主体A可用B拒审应整批排除；任一主体含标签可保留；任一主体排除标签淘汰；无主体记录和NULL拒审记录分别测。
5. **已用素材语义**：单账户Redis开关true/false、当日/昨日；批量account=null断言不设排除条件，防止误以为每账户日内素材绝不重复。
6. **分配与跨类别去重**：池大小0、P-1、P、P×N-1、P×N、超过总需；池不足跨项目重用而单项目不自重；区间配置0和后续不同，分别调用批量/单项目验证语义差异；HQ与新/ADX同ID最终少量不补，signature相同不同ID仍可保留。
7. **排序**：普通新query无orderByFields时BoundSql无ORDER BY；ADX并列按ID倒序；HQ并列无稳定ID排序；相同seed/相同有序输入可复现，不对无序SQL输入断言完全固定结果。
8. **随机游标（Mock Redis/mapper）**：开关/场景/业务线门槛；ID区间空/反转/单ID/INT_MAX；第一次足量、回绕补足、全库不足；ID空洞、重复候选；Redis读异常/写异常、CAS冲突3次；ID回查删除、审核状态变化；501条触发两次回查且保序；缺强索引直接异常，不应默默降旧SQL。
9. **ADX数量**：多组同素材去重、非法组/0数量忽略；批量每组limit=总需求而非组配额；无组预览不限量但批量需求0不查；核对类型3枚举真实字段与UI“转化”含义。

执行建议：仅挑纯JUnit/Mockito/BoundSql测试，先检查测试启动注解及依赖，不直接运行带SpringBootTest/集成服务/真实mapper的全量套件。本次没有启动测试或任何外部服务。
