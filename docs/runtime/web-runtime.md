# Web 会话运行

会话页持有一个 SessionChannel、平台顶栏和当前会话配置。启动时选择游玩世界与舞台来源。卡内根按本地组件 ID 解析，缺省根使用 sillyrealms/stage-components/Stage。组件包使用独立命名空间，正文和立绘素材取自当前游玩世界。发行变化会重建舞台；设置和外观变化沿当前端口下发。管理页面和世界详情预览池各自拥有生命周期。

Host 校验窗口、精确来源和 nonce 后绑定 MessagePort，只代理绑定会话/世界允许的操作。每个就绪端口接收一份原始 SSE 信封，无端口时丢弃。读取支持取消，撤销端口取消其在途请求。预览的读操作只允许显式 global 路径。

会话 frame 安装 SDK、作品错误边界和平台 Composer。SDK 自动校准只读会话状态。官方与作者组件共用编译白名单和 iframe 执行环境。各阅读器自持分页和临时输出，终态查询返回一等 Run。草稿及按钮始终属于当前 frame，帮答输出按 requestId 归属。

[完整公开接口](../sdk/README.md) · [服务端事件](server-events.md) · [Server HTTP](server-http.md)
