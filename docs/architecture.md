# 模块边界与执行路径

```mermaid
flowchart TD
  Host[Web Host] -->|HTTP / SSE| API[Server API]
  Frame[Stage 与组件] -->|SDK / MessagePort| Host
  API --> World[世界库与世界存档]
  World -->|建档事务| Sessions[Sessions]
  API --> SR[Session Runtime]
  SR --> Sessions
  SR -->|打开会话时读取| UI[静态 UI 声明]
  WP -->|绑定的世界卡| UI
  PR -->|插件清单| UI
  Host -->|平台布局与当前选择| Frame
  SR -->|按调用选择| Bound[本次绑定的能力]
  WP[World Provider] -->|登记| Bound
  WP -->|按需取数据| World
  PR[Plugin Runtime] -->|登记| Bound
  SR -->|传入执行参数| Agent[Agent]
  Agent -->|调用| Bound
  Agent -->|历史与记录契约| Threads[Threads]
  Agent -->|推理契约| Models[Models]
```

图中箭头表示运行时协作。源码依赖由 tools/architecture/modules.mjs 约束，组合根在 apps/server/src/main，HTTP 解析与流式输出归 api。agent 通过参数获得执行能力，独立编译无需 World、会话或插件实现。Threads 管理正式历史、写入凭证与恢复。Sessions 持有配置。世界业务拥有存档关系和状态。启用插件和插件私有数据分别归平台插件模块，脚本由独立 Worker 调用。

| 要改什么 | 从哪里开始 | 守住的边界 |
|---|---|---|
| 应用库结构和历史数据 | [增量迁移](release/cutover.md#增量迁移) | 表所属模块定义 SQL，main 编排版本，infra/sqlite 负责事务和备份 |
| 消息、压缩、推理和工具循环 | apps/server/src/platform/agent | 不认识业务名称，模型续调复用已准备的能力 |
| Skill | [技能文件和执行权限](runtime/plugins.md#技能文件和执行权限) | 平台独立拥有索引和脚本执行，来源提供受限文件视图 |
| 预设、模型、计量 | [模型与预设](runtime/models-and-presets.md) | 供应商密钥按实际请求获取 |
| 会话、能力选择、Hook | [会话](runtime/session-runtime.md) | 执行不读取界面声明，runtimeConfig 保留公开选择 |
| 导入、开局、状态 | [世界业务](runtime/world.md) | 写状态走世界 API，独立于对话写入凭证 |
| 关键词、变量、资料工具 | [世界提供者](runtime/world-provider.md) | 按有效上下文决定是否去重 |
| 脚本与扩展 | [插件](runtime/plugins.md) | 每插件至多一个 Provider，Hook 无 Agent API |
| HTTP、SSE、资源 | [服务](runtime/server.md) | 入口复用同一装配，测试公开面不进入原生包 |
| 执行观测 | [Trace](runtime/trace.md) | 临时库隔离，按需查询执行链与正文 |
| 页面、命令与 SDK | [舞台](runtime/stage.md) | Host 管传输和选择，Frame 加载实际组件 |

packages 下 contracts 定义共享数据，sr-sdk 和 sr-plugin-sdk 分别面向组件与插件脚本，sr-ui-compiler 处理作者 UI。apps/desktop 和 apps/android 拥有原生宿主生命周期和系统能力。发行输入归 distribution，测试数据归 tests。增加新玩法时优先用作者包组合 SDK。分别运行 lint 和 test:release 检查依赖边与移除业务后的可编译性。
