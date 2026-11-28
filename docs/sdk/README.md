# 世界组件 SDK

世界卡 TSX 从 `@sillyrealms/sdk` 导入 React hooks 和渲染原语。缺省舞台随官方世界卡发行。显式根和消息组件经过相同编译器。

| 入口 | 用途 | 环境 |
|---|---|---|
| useSRWorld | 世界、角色、声明的状态根、包内资源地址和显式 global 查询 | 舞台与预览 |
| useSRSession | 会话状态与三个开关，发送行动、本地填稿、轮次分页及详情、会话事件订阅 | 舞台 |
| useSRState | 响应式读取一个路径，会话内提供写回执及刷新 | 舞台；预览限显式 global |
| useSRStateAPI | 按作用域批量查询和写入 | 舞台 |
| useSRComposerButtons | 在平台输入区登记 label 与回调，卸载自动撤销 | 舞台 |
| useSRActionSuggestions、useSRCharacterSprites | 最新普通消息的建议、立绘和读取状态 | 舞台 |
| SR.MessageBody、SR.Document | 消息匹配与安全正文，作品文档 | 正文限舞台，文档也可预览 |

[会话和轮次](session.md) · [状态](state.md) · [组件与素材](components.md) · [打包工具](tooling.md) · [公开类型](../../packages/sr-sdk/src/stage-contract.ts)
