# SillyRealms · 产品与架构

SillyRealms 希望让作者把人物、关系、规则和界面组织成一份可进入的世界，也让用户可以在同一个世界中不断行动、回顾和尝试另一条故事线。Agent 负责理解和调用能力，世界卡决定作品的内容，用户保留对模型、会话和呈现方式的选择。

**核心产品定位**　[产品定位与核心概念](product-positioning.md) 说明已确认的产品方向、各方职责与玩家的选择权，并列出尚待确定的规则。

**当前 V1**　[Agent Runtime](runtime/server-narrative.md) · [定义与上下文](runtime/agent-definitions.md) · [舞台 SDK](sdk/02-session.md) · [世界卡与插件](reference/world-card.md)

## V2 设计参考

**版本说明**　下文描述 V2 的目标。当前仓库根仍是 V1，运行方式见[项目首页](../README.md)。[现行设计规范](design/README.md)只对已有产品生效。V2 已实现 M1–M3 的[通用 Agent 产品](../v2/README.md)，[验收记录](../v2/docs/acceptance.md)列出了运行边界。世界卡、舞台和插件仍属于后续阶段，详见[十四阶段路线与任务](../plan/sillyrealms-v2/README.md)。旧版资料可在[清理前的文档树](https://github.com/huiru-wang/SillyRealms/tree/744551283b6d1c78304eba30d7cb55ea2903e82f/docs)查阅。

## 三条用户路径

| 使用者 | 从哪里开始 | 如何判断做成了 |
| --- | --- | --- |
| 使用通用 Agent 的用户 | 没有世界卡也能选择模型、定义提示词、绑定工具并开始一个 Thread | 工具可重复使用，刷新能接回进度，历史只有完整执行，费用有出处 |
| 进入世界的用户 | 选择作品版本、开局、User、Agent、Model Config 和插件 | 主线、私聊各有历史。状态更新有来源，重新生成不会覆盖旧分支。原生对话与 VN 可切换 |
| 作者和插件开发者 | 先用最小世界和标准舞台，再逐步加入资料、组件、命令或新 Agent | 只提供必要内容即可运行。禁用插件后仍能查看已提交的故事和历史数据。未来创作页可以独立对话并借用同一个 Stage 试跑 |

## 目标架构

```mermaid
flowchart TB
    subgraph Client["SillyRealms Web"]
        Page[独立 Agent 页面] --> Host[Host]
        Stage[唯一 Stage] --> SDK[SDK API 与 Hook]
        UI[卡内组件与插件视图] --> SDK
        SDK --> Host
    end
    subgraph Server["Agent Server"]
        App[应用装配与公开协议] --> World[World 与 Session]
        App --> Plugins[插件贡献]
        App --> Runtime[agentRuntime.run]
        World -.变量与工具.-> Bind[按 Run 装配]
        Plugins -.变量与工具.-> Bind
        Bind --> Runtime
        subgraph Agent["独立 Agent Platform"]
            Definition[Agent Definition] --> Runtime
            Config[Model Config] --> Runtime
            Runtime --> Context[节点与 EJS]
            Runtime --> Pi[Pi Agent Loop]
            Pi --> Tools[Tool Definition]
            Runtime --> Storage[Thread / Run / Entry]
            Runtime --> Events[事件与用量]
        end
        Events --> App
    end
    Host -->|请求与查询| App
    App -->|快照与 SSE| Host
```

**依赖规则**　核心不导入 World、Session、插件、Web 或 SDK。业务通过 Context Provider 贡献变量，通过 Tool Definition 贡献能力，通过 Event Handler 响应事实。业务需要再次推理时仍提交普通 Run。SDK 和 Host 共享同一份公开协议，只有 Host 持有连接。

## 用一次购买验证边界

1. 创建《小饭馆》会话，开局余额 100。创建开局不产生模型用量。世界版本固定，Agent 与模型由会话配置选择。
2. 用户输入“买一份牛肉面”。叙事 Agent 自主决定是否查询菜单。工具调用保存在助手消息中，结果按调用 ID 配对。此时刷新只会在活动视图看到进行中的操作。
3. 回复提交后，主线历史出现完整一组。若启用状态处理，在线监听器提交独立任务，校验通过后把余额 80 写回来源 Run。行动建议可以依赖该结果。三次执行分别计量。
4. 用户退回购买前再选其他行动。新分支从当时的前序取状态。原来的回复、已消费的 Token 和已执行的外部操作不因切换分支而消失。

## 从问题定位到方案

- 为什么模型看到了这条资料？检查[节点与快照](../plan/sillyrealms-v2/03-context.md)、[工具与预算](../plan/sillyrealms-v2/04-tools.md)和[调试视图](../plan/sillyrealms-v2/08-agent-console.md)。
- 为什么刷新后没有半条工具调用？对照[提交与分页](../plan/sillyrealms-v2/02-runtime.md)、[协议与续读](../plan/sillyrealms-v2/06-standalone.md)和[浏览器恢复](../plan/sillyrealms-v2/07-web-host.md)。
- 如何创建世界、接入组件和扩展 Agent？参阅[世界版本与会话](../plan/sillyrealms-v2/09-world.md)、[单 Stage](../plan/sillyrealms-v2/10-stage.md)、[SDK 与插件](../plan/sillyrealms-v2/11-sdk-plugins.md)和[业务闭环](../plan/sillyrealms-v2/12-sr-agents.md)。
- 哪些功能需要对照 V1？见[范围清单与替换演练](../plan/sillyrealms-v2/13-cutover.md)。本期只规划 Web 与 Server，未来的官方创作插件只验证架构。

## V1 维护资料

旧工程协作说明和酒馆迁移资料中仍有相对路径指向清理前的文档。维护 V1 时可查阅[工具执行与恢复](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/runtime/server-narrative.md#工具执行与恢复)、[输入框候选](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/sdk/02-session.md#输入框候选)、[世界卡格式](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/reference/world-card.md)和[旧版 SDK](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/sdk/README.md)。本地也可用 `git show 74455128:docs/sdk/02-session.md` 按原路径读取。V2 的实施和验收以各阶段方案为准。
