# 世界卡组件 SDK

这份手册面向编写世界卡 TSX 组件的作者。第一次编写组件，从第 01 章开始。已有组件需要查接口，可以直接按下表定位。

| 顺序 | 章节 | 接口与类型 |
| --- | --- | --- |
| 01 | [组件入口与运行环境](01-environments.md) | 包根导入、模块 ID、三个入口的上下文与组件依赖 |
| 02 | [会话与轮次](02-session.md) | `useSRSession`、`useSRCapabilities`、`SessionView`、`StageSessionConfig`、`NarrativePresetInfo`、`SessionStatus`、`RunQuery`、`RunPage`、`Run`、`Message`、`ToolCall`、`StopReason`、`RunUsage`、`SetDraftResult` |
| 03 | [事件与流式输出](03-events.md) | `events.subscribe`、`StageEvent`、`SessionEventData`、正文与思考文本 |
| 04 | [状态读写](04-state.md) | `useSRState`、`useSRStateAPI`、`Scope`、`Target`、`Field`、`Value`、`Write`、`WriteResult`、`ReadStatus`、`ReadOptions` |
| 05 | [世界与资源](05-world.md) | `useSRWorld`、`WorldView`、`useSRAssetUrl`、`useSRAssets` |
| 06 | [文档、正文与消息组件](06-rendering.md) | `SR.Document`、`SR.MessageBody`、`MessageComponentProps` |
| 07 | [舞台组件](07-components.md) | `SR.WorldStory`、`useSRUIState`、六个舞台插槽和输入框胶囊按钮 |

制作、登记和打包作品见[创作指南](../creator/README.md)。服务端原始 HTTP 与事件见[HTTP 参考](../runtime/server-http.md)和[事件协议](../runtime/server-events.md)。

组件可订阅 `plugin:<pluginId>` 或 `plugin:*`，再按 `data.name` 筛选业务事件。三个服务端 Hook 仅保留声明，安装和主叙事均不投递。[服务端插件](../runtime/server-plugins.md)

[舞台 TTS、模型参数查询与播放示例](02-session.md#会话语音合成)

插件设置与舞台组件使用 `useSRPlugin().data` 共享本包的持久化数据。[读写示例与条件更新](02-session.md#插件私有数据)
