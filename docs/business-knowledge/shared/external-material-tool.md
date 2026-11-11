# 素材工具入口

素材上传主要说明见[测试方法／素材上传](../methods/material-upload.md)，命令参数见[独立工具说明](../../../ops-tools/README.md)。由知识指导Agent调用 `market_admin.upload_material`，与刷账户工具采用相同方式；不向流程核心增加素材专用Action。

历史外部素材工具的方法审阅不代表215实际执行通过。其他外部能力继续通过本地工具登记定位Skill，单独核对环境、参数及副作用，不将整个外部流水线当作上传入口。
