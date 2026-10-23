# 头条智擎 std_auto 素材圈选：当前前端源码分析

## 范围与结论边界

只静态读取 `D:/Project/market/intelligent` 当前源码，未查 snapshot，未启动应用、未请求任何外部服务，未执行新增/编辑/删除。下文“提交”“清理”“成功”均指前端代码行为，不代表后端实际选材、去重、排序、时间窗口、默认规则唯一性或投放执行已验证。

## 1. 页面入口与自动化导航

- 菜单 code 为 `newdz_byte_zhiqing_auto_materialconfig`，路由组件名 `ByteZhiqingAutoMaterialconfig`，组件映射 `byte-zhiqing-auto/material-config`，见 [Menu.ts:635–638](<D:/Project/market/intelligent/src/enums/Menu.ts#L635-L638>)。
- **不能仅凭该组件映射断言浏览器 URL 是 `/byte-zhiqing-auto/material-config` 或 `/std_auto/...`**：动态菜单以服务端 `route.url` 为 path，以 `route.name` 为文案，再按 code 映射组件，见 [menu.ts:34–87](<D:/Project/market/intelligent/src/store/modules/menu.ts#L34-L87>)。自动化应从当前菜单返回的对应 code 获取真实 URL；菜单层级文案“头条智擎/自动化投放/素材圈选”不是本组件硬编码。源码可证明的页面锚点是“请输入规则ID”“请输入规则名称”“新增河马规则/新增短剧规则/新增规则”、表格列“规则ID/规则名称”。
- 业务线来自 2012 字典的 `stdAutoPlineList`，不是前端固定展示全部；[index.vue:309–318](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/index.vue#L309-L318>)、[dictionary.ts:11–26](<D:/Project/market/intelligent/src/store/modules/dictionary.ts#L11-L26>)。
- 河马 `syhplay`、非河马短剧 `cltplay/cltmain`、小说 `cpsshort/cpsfree`，定义见 [const.ts:3–20](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/const.ts#L3-L20>)、[accessiblePlines.ts:73–77](<D:/Project/market/intelligent/src/enums/accessiblePlines.ts#L73-L77>)。只有字典含对应业务线才展示相应新增按钮，见 [index.vue:177–206](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/index.vue#L177-L206>)。注意 cltmain 是“付费小说投短剧”，进入短剧抽屉。
- 编辑/复制按上述业务线分流；不属于小说、非河马短剧的行兜底进入河马抽屉，并不意味着所有其他业务线被正确支持：[index.vue:372–415](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/index.vue#L372-L415>)。

## 2. 列表字段、查询与操作

源码：[index.vue:140–163](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/index.vue#L140-L163>)、[index.vue:208–287](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/index.vue#L208-L287>)。

| UI | 请求/展示字段 | 可断言行为 |
|---|---|---|
| 请选择业务线 | plineForm | 选项为 stdAutoPlineList |
| 请输入规则ID | id | watch 将所有非数字字符剔除，如 a12b → 12 |
| 请输入规则名称 | ruleName | 未见 trim 或特殊名称查询转换 |
| 请输入创建人 | creator | 原值查询 |
| 开始时间 / 结束时间 | startDate / endDate | UI 日期为 YYYY-MM-DD，不传 createTime |
| 表格 | plineForm,id,ruleName,bookType,defaultType,creator,ctime | bookType -1=通用、1=新书、2=老书；其他显示 - |

日期真实 placeholder 是公共组件的“开始时间/结束时间”，不是配置项里的“请选择创建时间”：见 [SearchForm:74–85](<D:/Project/market/intelligent/src/components/SearchForm/index.vue#L74-L85>)。搜索/重置按钮文案见 [SearchForm:106–110](<D:/Project/market/intelligent/src/components/SearchForm/index.vue#L106-L110>)。查询转换见 [utils.ts:396–404](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L396-L404>)。初始 pageNo=1/pageSize=10；搜索重置页号为1；总数取 `pageTotal || total || 0`，数据取 `res.data || []`：[index.vue:320–350](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/index.vue#L320-L350>)。

- 行操作“编辑”“复制”“删除”。复制先浅复制列表行并删除 id，用列表同字段回填，**不请求详情，不调用4419**；保存 copy 与 add 都用4416。
- 删除有确认“确认删除该规则吗？”标题“提示”，取消不请求；有 truthy 响应才提示“删除成功”并重查列表：[index.vue:417–440](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/index.vue#L417-L440>)。
- 是否默认展示优先用后端 `defaultTypeName`，否则数字1=是/0=否；不能单纯按 defaultType 断言文案：[index.vue:296–307](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/index.vue#L296-L307>)。

## 3. 抽屉与字段矩阵

抽屉为 Element Plus drawer，80%宽、关闭销毁、不允许点遮罩关闭；河马见 [HemaMaterialDrawer:1–19](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1-L19>)。底部“取消/保存”；标题分别是新增/编辑/复制河马规则、短剧规则，小说是新增/编辑/复制规则。

### 基础信息

- 共用：业务线 `plineForm`、规则名称 `ruleName`（textarea maxlength=100、计数）、是否默认 `defaultType`（是1/否0）、是否需要新素材 `needBaseMaterial`（默认是1）、是否需要三方素材 `needAdxMaterial`（默认否0）。默认模型见 [utils.ts:257–295](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L257-L295>)。
- 河马：投放场景 `putScene` 为剧情/剧场/网赚。剧情显示短剧上架时间 `upDaysLeft/upDaysRight` 和三方素材开关。剧场/网赚隐藏二者、清空上架时间、关闭并重置三方素材：[HemaMaterialDrawer:1077–1089](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1077-L1089>)、[HemaMaterialDrawer:1269–1319](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1269-L1319>)。
- 短剧：没有投放场景选择，始终支持三方素材；始终要求短剧上架时间。创建时间使用剧情选项：[ShortPlayMaterialDrawer:1047–1061](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/ShortPlayMaterialDrawer.vue#L1047-L1061>)。
- 小说：书籍类型 `bookType` 新书1/老书2/通用-1，label 是“是否默认”（不是“是否默认规则”）；无上架时间、投放场景、关联项目数。见 [NovelMaterialDrawer:22–91](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelMaterialDrawer.vue#L22-L91>)。单书多账户分配显示固定“全账户复用 / 每本书的所有账户都使用一样的素材”，不是可切换的策略：[NovelMaterialDrawer:815–824](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelMaterialDrawer.vue#L815-L824>)。

### 素材筛选区

区块文案：“新素材选取规则”“三方素材规则”“优选素材选取”“分配素材规则”。新素材区由 needBaseMaterial 控制，三方由 needAdxMaterial 控制，优选区始终存在。

| UI字段 | 新素材顶层 | 三方 adxCondition | 优选 hqCondition |
|---|---|---|---|
| 素材名称包含 | nameInclude | nameInclude | nameInclude |
| 素材名称排除 | nameExclude | nameExclude | nameExclude |
| 媒体素材标签 | mediaTags 数组 | mediaTag 逗号字符串 | 河马/短剧无此可见项；小说有 mediaTag |
| 媒体素材标签过滤 | mediaTagExcludes 数组 | mediaTagExclude 逗号字符串 | mediaTagExclude 逗号字符串 |
| 智投素材标签过滤 | scriptTagExcludes 数组 | scriptTagExclude 逗号字符串 | scriptTagExclude 逗号字符串 |
| 过滤拒审 | auditStatus | auditStatus | auditStatus |
| 素材类型 | materialType | 河马/短剧无可见项；小说有 materialType | 河马/短剧无可见项；小说有 materialType |
| 素材版式 | materialFormatType | materialFormatType | materialFormatType |
| 素材时长（秒） | min/maxMaterialDuration | 同名 | 同名 |
| 创建时间 | materialCdate | materialCdate | 无 |
| 关联项目数 | relatedProjectNumLeft/Right | 同名 | 同名；小说三区均无 |

河马三区完整模板：[HemaMaterialDrawer:119–834](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L119-L834>)。小说新增素材类型/优选媒体标签等：[NovelMaterialDrawer:421–508](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelMaterialDrawer.vue#L421-L508>)、[NovelMaterialDrawer:624–735](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelMaterialDrawer.vue#L624-L735>)。

枚举见 [const.ts:80–121](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/const.ts#L80-L121>)：
- 过滤拒审：不过滤=-1、本主体拒审=0、所有主体拒审=2。素材类型只有视频=1。版式不限=-1/横版1/竖版2。
- 剧情/普通短剧创建时间：当天1、近2天2、近3天3、近30天7、近6个月4；剧场/网赚改为当天1、近2天2、近3天3、近7天5、近15天6、近30天7。小说与剧情一致。
- 优选时间范围当天1、近7天2、近30天3、近12个月4。小说新书禁用近12个月，且从其他类型切换到新书会清空该选项：[NovelHqMetricSection:17–23](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelHqMetricSection.vue#L17-L23>)、[NovelHqMetricSection:207–230](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelHqMetricSection.vue#L207-L230>)。

## 4. 优选/三方指标与分配数量

- 三方指标最多4条，每条“指标名称/素材个数”，可选最新抓取1/最多曝光2/最多转化3/热度值4（字符串码），数量1–100；至少保留1条。保存到 `adxCondition.adxNumConfig`，例如 `1,10__2,20`，见 [utils.ts:335–360](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L335-L360>)、[HemaMaterialDrawer:574–620](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L574-L620>)。未见三方指标唯一性校验。
- 优选最多5条。河马/短剧每条“时间范围/业务线范围/消耗范围/指标名称/取素材方式/素材个数”，自定义时增加“数据范围”；河马特定口径有“投放方式”。取素材方式实际选项仅降序1/自定义2，虽常量定义 ASC=3，不能断言界面支持升序。[HqMetricSection:10–145](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HqMetricSection.vue#L10-L145>)。
- 河马业务线范围是多选，选河马同时选其他会收敛为仅河马；全部新媒体短剧→plineRangeType=3/plineForms=""，指定→4/逗号字符串。剧场/网赚隐藏范围并固定4/syhplay；[HqMetricSection:295–369](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HqMetricSection.vue#L295-L369>)、[utils.ts:362–394](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L362-L394>)。
- 普通短剧业务线范围为单选；cltmain选项只有外层业务线为cltmain时才可见；全新媒体口径、付费短剧口径、付费小说投短剧口径的指标集合不同，见 [ShortPlayMetricSection:182–214](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/ShortPlayMetricSection.vue#L182-L214>)。完整指标文案/码见 [const.ts:123–175](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/const.ts#L123-L175>)。
- 小说优选只有时间范围/业务线范围/指标名称/固定禁用“降序”/素材个数，没有消耗和数据范围。cpsshort范围全小说业务线1/当前业务线2；cpsfree范围全小说1/新媒体-短篇4，4转换成plineForms=cpsshort；见 [NovelHqMetricSection:10–69](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelHqMetricSection.vue#L10-L69>)、[NovelHqMetricSection:128–155](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelHqMetricSection.vue#L128-L155>)。
- 河马/短剧优选每条0–500，总数≤1000；小说每条0–100，总数≤400。需要新素材时默认优选targetNum=0，否则默认1。targetNum≤0的优选行跳过逐行必填/重复性校验；模型仍整体提交，并非过滤删除。
- 分配只有 materialConfigs[0] 一条，字段materialHqNum/materialNewNum/materialAdxNum。界面“单个项目素材数由…组成，按照分配规则和项目数量平均分配素材”。只计启用类别之和，河马/短剧1–800、小说1–200；错误实时展示且保存也校验，见 [AllocationRuleSection:1–80](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/AllocationRuleSection.vue#L1-L80>)、[utils.ts:406–431](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L406-L431>)、[NovelMaterialDrawer:1463–1473](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelMaterialDrawer.vue#L1463-L1473>)。未见前端要求“分配优选数≤指标优选数”或“新素材关闭即禁止三方”。

## 5. 校验与可直接使用的断言

### 保存顺序很重要

先执行复杂业务校验，再 `formRef.validate()` 基础必填，最后请求；所以空河马/短剧直接保存首先会报“请填写短剧上架时间”，不一定首先看见名称必填。[HemaMaterialDrawer:1583–1668](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1583-L1668>)、[ShortPlayMaterialDrawer:1623–1647](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/ShortPlayMaterialDrawer.vue#L1623-L1647>)。

- 上架时间两边都空 → “请填写短剧上架时间”；左=-1 时右必须空，否则“短剧上架时间左侧为-1时，右侧必须为空”。其他有值端非负整数、左≤右，两端并非都必填：[HemaMaterialDrawer:1426–1458](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1426-L1458>)。
- 规则名必填、≤100；未见trim/whitespace校验，不能以“全空格必定前端拒绝”作为断言：[HemaMaterialDrawer:957–997](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L957-L997>)。
- 可见的新素材要求过滤拒审/类型/版式/创建时间；三方要求拒审/版式/创建时间；优选要求拒审/版式。小说额外要求三方、优选的素材类型：[NovelMaterialDrawer:929–990](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelMaterialDrawer.vue#L929-L990>)。
- 关联项目数最小可空、最大必填，非负整数、左≤右、最大≤2012的 `matRelatedProjectCountLimit` 中匹配plineForm或无业务线兜底项的maxCount；未配置有效上限时999999999。例：“新素材关联项目数最大值必填”“优选素材关联项目数最大值不能超过N”。[HemaMaterialDrawer:934–947](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L934-L947>)、[HemaMaterialDrawer:1013–1065](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1013-L1065>)。
- 时长可空，有值非负整数、左≤右。tooltip称空左=0/空右=正无穷，但**前端发送null而非0/Infinity**，后端解释需另证。工具校验见 [utils.ts:122–194](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L122-L194>)。
- 名称包含最多5行；行间tooltip称“或”，行内英文双逗号称“且”；名称排除双逗号称“或”。输入 `甲,乙` 或 `甲，乙` 保存 → “新素材名称包含和排除多个关键字请使用英文双逗号 ,, 分隔”（三方/优选替换前缀）。判定只检查逗号，不验证后端逻辑：[utils.ts:52–109](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L52-L109>)、[HemaMaterialDrawer:1615–1629](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1615-L1629>)。
- 优选targetNum>0时要求时间范围/业务线范围/指标名称，普通短剧与河马还要求取素材方式。消耗/自定义范围两端均可空，否则非负数且左≤右。重复按 `plineRangeType + 原始plineForms字符串 + metricType`，不包含dayType/filterType/putMode，不规范化指定业务线的排序。重复提示“第2个指标与其他指标重复，业务线范围和指标名称的组合必须唯一”。[HemaMaterialDrawer:1460–1580](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1460-L1580>)。

### 建议UI自动化定位（静态模板推导，未浏览器验证）

```ts
// 真实 path 必须由菜单数据验证，不能用组件目录替代 URL。
const panel = page.locator('.material-config-panel');
await panel.getByPlaceholder('请输入规则ID').fill('a12b');
await expect(panel.getByPlaceholder('请输入规则ID')).toHaveValue('12');
await panel.getByRole('button', { name: '新增河马规则', exact: true }).click();
const drawer = page.locator('.el-drawer:visible');
await expect(drawer.getByRole('heading', {name:'新增河马规则'})).toBeVisible();
const newSection = drawer.locator('.section').filter({
  has: page.locator('.section-title', { hasText: /^新素材选取规则$/ })
});
// 大量字段重名：先限定区块，再按 .el-form-item 的 label 或 placeholder 找控件。
const nameItem = newSection.locator('.el-form-item').filter({
  has: page.locator('.el-form-item__label', {hasText:/^素材名称包含/})
});
await nameItem.getByPlaceholder('多个关键字用英文双逗号 ,, 分隔').first().fill('甲,乙');
// 下拉 popup 通常 teleport 到body，option应 page 范围定位，不能只在drawer内查。
// 图标加减按钮没有文案/稳定testid，应按区块、行和 button 类限定；勿全页 nth。
await drawer.getByRole('button', {name:'取消', exact:true}).click();
await expect(drawer).toHaveCount(0);
```

优先无副作用用例：列表输入/日期格式；打开后取消；名称分组最多5行；河马剧情→剧场联动；新素材/三方开关关闭后再打开字段被清空；小说新书禁用近12个月；自定义→降序数据范围隐藏并清null。保存请求断言使用隔离的请求拦截/mock，不要误触真实外部服务。

## 6. API与请求转换

| 调用 | HTTP | URL后缀 | 入参 |
|---|---|---|---|
| 列表 | POST | adminNew/api/4415 | JSON筛选体；URL query pageNo,pageSize |
| 新增（包括页面复制保存） | POST | adminNew/api/4416 | 完整表单/submitData |
| 编辑 | POST | adminNew/api/4417 | 完整表单，列表行id回填 |
| 删除 | POST | adminNew/api/4418 | {id} |
| copyByteZhiqingMaterial（本页未用） | POST | adminNew/api/4419 | {id} |
| 素材标签字典 | POST | adminNew/api/3036 | 无显式data |
| 页面基础字典 | 见2012 API定义 | adminNew/api/2012 | 获取stdAutoPlineList及关联项目上限 |

精确证据：[material API:8–55](<D:/Project/market/intelligent/src/api/byte-zhiqing-auto/material-config/index.ts#L8-L55>)、[3036:48–52](<D:/Project/market/intelligent/src/api/advert/index.ts#L48-L52>)、[2012定位](<D:/Project/market/intelligent/src/api/ad/index.ts#L6-L8>)。

### 转换和隐藏字段

1. 名称分组内部直接用 `__` 拼接；每行失焦以 `,,` 拆分、trim、丢空关键词、再合并；名称排除同样失焦清理。**保存未统一调用formatNameIncludeGroups**，因此不能断言提交时所有空组一定已删除；`__` 也没有作为用户非法输入禁用。见 [utils.ts:52–109](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L52-L109>)、[HemaMaterialDrawer:1115–1135](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1115-L1135>)。
2. 新素材标签保留数组；嵌套标签多选转英文单逗号字符串：[HemaMaterialDrawer:1160–1175](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1160-L1175>)。
3. 编辑初始化cloneDeep列表整行并spread到默认模型，normalize开关为数字，materialConfigs只保留首条并只取三类数量；没有详情请求，也没有对所有列表展示字段做白名单剔除。旧行的额外字段可能随表单透传：[utils.ts:297–333](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/utils.ts#L297-L333>)。
4. 新素材关闭会清空名称、数组、时间/版式/类型/时长/关联数并materialNewNum=0；若所有优选数量都无效则将首条优选targetNum设1。三方关闭重置adxCondition且materialAdxNum=0：[HemaMaterialDrawer:1239–1267](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1239-L1267>)、[HemaMaterialDrawer:1321–1346](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/HemaMaterialDrawer.vue#L1321-L1346>)。
5. 河马保存直接传form.value；短剧保存spread模型后强制putScene=null，业务线cltmain时添加deliverBookType=1：[ShortPlayMaterialDrawer:1637–1647](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/ShortPlayMaterialDrawer.vue#L1637-L1647>)。其分支对非cltmain没有显式delete旧deliverBookType，不能断言历史字段一定清除。
6. 小说保存强制putScene/upDaysLeft/upDaysRight=null、materialRule=1，顶层及两个Condition的关联项目范围全部null：[NovelMaterialDrawer:1494–1516](<D:/Project/market/intelligent/src/views/byte-zhiqing-auto/material-config/components/NovelMaterialDrawer.vue#L1494-L1516>)。
7. Axios baseURL取构建环境VITE_APP_BASE_API、JSON Content-Type，token存在时Authorization=userStore.token；未见本模块请求额外的std_auto参数注入。响应code200或210都返回业务体并被页面当truthy成功；因此“保存成功”**不等同于后端完整成功（210也触发）**。401会清localStorage跳转登录；其他错误由拦截器提示，部分HTTP/timeout错误返回undefined。见 [request.ts:4–42](<D:/Project/market/intelligent/src/utils/request.ts#L4-L42>)、[request.ts:49–98](<D:/Project/market/intelligent/src/utils/request.ts#L49-L98>)。

## 7. 不应从前端推定的后端行为

- 名称行间OR/双逗号AND是tooltip意图；实际数据库过滤、大小写、转义、包含算法未知。
- 当天/近N天/近N月对应数字枚举，前端不计算时区、闭开区间、自然日或滚动24小时。
- “关联项目数”上限由字典提供；实际计数来源、广告状态、统计刷新、拒审主体口径未知。
- 分配文案“平均分配”和小说“全账户复用”只证明配置意图，不能证明后端分配去重、素材不足回退、顺序或执行一致性。
- 是否默认没有前端跨规则唯一性或默认规则不可删除限制；能点删除不代表后端允许。
- 页面没有选材结果预览/实际圈中素材ID断言；本页成功消息仅可证明收到被拦截器接受的响应并刷新列表。
