# 智投系统浏览器运行时架构

- 扫描批次：dasheng-browser-20260923060219
- 扫描时间：2026-09-23T06:02:19.368Z
- 扫描模式：full-safe
- 入口地址：http://192.168.0.215/newdz/home
- 登录角色：当前已登录账号
- 页面数量：175
- 页面关系：5932
- 控件数量：174962
- 表格数量：8861
- 弹窗数量：0
- 页面/API 观测关系：0
- 页面错误数量：0

## 扫描边界

- “全量”表示当前账号、当前测试环境下所有可到达菜单和页面。
- 默认只执行导航、菜单展开、Tab 切换和只读弹窗打开，不提交表单、不删除数据、不启动投放。
- 动态权限页面、依赖特定业务数据的入口和其他角色页面，需要用对应账号补扫。

## 导航架构

- 点众智投系统
- 页面108

## 页面目录

| 页面 | 路由 | 菜单路径 | 控件 | 表格 | API | 状态 |
|---|---|---|---:|---:|---:|---|
| 点众智投系统 | `/newdz/home#/newdz/accountauthorize` |  | 34 | 1 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/accountcontrol` |  | 56 | 3 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/accountAvatar` |  | 57 | 3 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/accountsetup` |  | 74 | 4 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/adconfig` |  | 118 | 6 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/adrecord` |  | 133 | 7 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/adrule` |  | 137 | 9 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/adrule` |  | 137 | 9 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/autoruleot` |  | 179 | 11 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/bidstrategy` |  | 235 | 13 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/mainbody` |  | 260 | 15 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/materialconfig` |  | 303 | 17 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/projectdelete` |  | 306 | 18 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/projectdeleteout` |  | 389 | 20 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/projectdeleteout` |  | 391 | 20 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/textconfig` |  | 425 | 22 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/textmanage` |  | 449 | 24 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adcreate/textpacket` |  | 478 | 26 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adlist/client` |  | 493 | 27 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adlist/microgame` |  | 509 | 28 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adlist/standard` |  | 525 | 29 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adlist/standard` |  | 525 | 29 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adlist/universal` |  | 535 | 30 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adlist-gdt` |  | 564 | 32 | 0 | observed |
| 点众智投系统 | `/newdz/home#/newdz/adlist-kuaishou` |  | 604 | 34 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/admonitorbyte/record` |  | 83 | 2 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/admonitorbyte/rule` |  | 157 | 5 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/admonitorbyte/rule` |  | 157 | 5 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/asset-repository/external-asset-repository` |  | 194 | 7 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/asset-repository/general-repository` |  | 194 | 7 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/asset-repository/material-repository` |  | 214 | 7 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/asset-repository/material-repository` |  | 214 | 7 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/asset-repository/quality-material-library` |  | 229 | 7 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/asset-repository/quality-material-library` |  | 229 | 7 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/asset-repository/quality-material-library` |  | 229 | 7 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/asset-repository/quality-material-library` |  | 229 | 7 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/auto-material-task-manager` |  | 279 | 9 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/auto-material-task-manager` |  | 279 | 9 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/auto-material-task-manager` |  | 279 | 9 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/booklist/bookstrategyot` |  | 297 | 10 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/booklist/bookstrategyot` |  | 301 | 10 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/booklist/clientvideostrategyot` |  | 326 | 11 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/booklist/videostrategyot` |  | 348 | 12 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/booklist/videostrategyot` |  | 348 | 12 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/booklist/videostrategyot` |  | 348 | 12 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/account` |  | 382 | 14 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/ad-config` |  | 426 | 16 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/ad-record` |  | 461 | 18 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/autoruleot` |  | 507 | 20 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/bid-strategy` |  | 562 | 22 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/bid-strategy` |  | 562 | 22 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/booklist/clientvideostrategyot` |  | 586 | 23 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/material-config` |  | 631 | 25 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/text-config` |  | 664 | 27 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/text-config` |  | 664 | 27 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/text-packet` |  | 693 | 29 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/text-packet` |  | 693 | 29 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/text-packet` |  | 693 | 29 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/byte-zhiqing-auto/text-packet` |  | 693 | 29 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/dashboard` |  | 716 | 30 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/dingpan-dashboard` |  | 731 | 34 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/dingpan-dashboard-2` |  | 754 | 36 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/distribution-drama` |  | 776 | 37 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/dramaRename/mgr` |  | 813 | 39 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/dramaRename/uread` |  | 844 | 41 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/dyincrease` |  | 855 | 43 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/erasesubtitles` |  | 879 | 45 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-dingpan-dashboard-2` |  | 904 | 47 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/boost` |  | 911 | 48 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/boost-record` |  | 966 | 50 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control` |  | 1032 | 52 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/gdt-media/control-record` |  | 1045 | 53 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/highlight-extract` |  | 1056 | 54 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/account` |  | 1075 | 55 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/ad-config` |  | 1083 | 56 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/ad-record` |  | 1146 | 59 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/ad-rule` |  | 1151 | 60 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/bid-strategy` |  | 1183 | 62 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/drama-rename` |  | 1192 | 63 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/material-config` |  | 1205 | 65 | 0 | blocked-404 |
| 页面108 | `` |  | 0 | 0 | 0 | error |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/text-packet` |  | 1172 | 68 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-auto/videolist` |  | 1189 | 69 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-dashboard-free-video` |  | 1207 | 70 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-dashboard-video` |  | 1225 | 71 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-distribution-drama` |  | 1325 | 73 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-self-made-drama` |  | 1450 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-self-made-drama` |  | 1450 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-self-made-drama` |  | 1450 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-self-made-drama` |  | 1450 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-self-made-drama` |  | 1450 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-self-made-drama` |  | 1450 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/kuaishou-self-made-drama` |  | 1450 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/landpage` |  | 1456 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/landpage` |  | 1456 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/market-agent/chat` |  | 1461 | 75 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/market-agent/engine` |  | 1475 | 76 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/market-agent/engine` |  | 1499 | 77 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/market-agent/engine` |  | 1499 | 77 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/market-agent/engine` |  | 1499 | 77 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/market-agent/engine` |  | 1499 | 77 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/market-agent/engine` |  | 1499 | 77 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/market-agent/engine` |  | 1499 | 77 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/material-task-manager` |  | 1512 | 78 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/miniprogram` |  | 1530 | 79 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/401` |  | 1556 | 80 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/404` |  | 1556 | 80 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/home` |  | 1578 | 81 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/home` |  | 1578 | 81 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/home` |  | 1578 | 81 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/home` |  | 1578 | 81 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/home` |  | 1578 | 81 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/original-text-rewritten` |  | 1579 | 82 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/original-text-rewritten` |  | 1591 | 83 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/original-text-rewritten` |  | 1591 | 83 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/original-text-rewritten` |  | 1591 | 83 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/original-text-rewritten` |  | 1591 | 83 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/original-text-rewritten` |  | 1591 | 83 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/original-text-rewritten` |  | 1591 | 83 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/plansys` |  | 1609 | 84 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/plansys` |  | 1609 | 84 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/plansys` |  | 1609 | 84 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/plansys` |  | 1609 | 84 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/plansys` |  | 1609 | 84 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/plansys` |  | 1609 | 84 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/plansys` |  | 1609 | 84 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/plansys` |  | 1609 | 84 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/production-template/automated-strategy-template` |  | 1619 | 85 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/production-template/automated-strategy-template` |  | 1619 | 85 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/production-template/label-management` |  | 1648 | 87 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/production-template/template-management` |  | 1655 | 88 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/products` |  | 1666 | 89 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/products` |  | 1716 | 90 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/script-creation` |  | 1725 | 91 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/script-manager` |  | 1849 | 93 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/self-made-drama` |  | 1872 | 94 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/self-made-drama` |  | 1872 | 94 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/self-made-drama` |  | 1872 | 94 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/self-made-drama` |  | 1872 | 94 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |
| 点众智投系统 | `/newdz/home#/newdz/videochannel` |  | 1885 | 95 | 0 | blocked-404 |

## 页面—操作—接口链路

- 本次未采集到可识别的网络请求。

## 未覆盖与异常

- 路由候选从前端构建产物提取，包含部分不可达或非页面组件候选；实际结果已按页面状态分类。
- 未执行保存、删除、审核、启停、投放、上传、授权和导出动作。

## 与源码索引的合并方式

```text
菜单/页面 → 页面动作 → 浏览器观测 API → 后端 Controller → Service → Mapper/Remote/MQ/Job
```

