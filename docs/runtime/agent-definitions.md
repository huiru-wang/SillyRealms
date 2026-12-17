# Agent 定义、模型与模板

Agent 定义描述消息编排、变量来源、工具和上下文预算。模型连接保存在应用模型配置中。Thread 持有历史和窗口，Agent 定义不保存对话。当前版本由文件和包提供定义，已移除预设数据表、编辑器及导入导出接口。

## 从一个可执行的定义开始

下面的定义只接收本次文字和可选上文，可以在没有世界卡的环境中执行。

```json
{
  "id": "notes",
  "name": "摘录",
  "contextProviders": [],
  "tools": [],
  "nodes": [
    { "id": "previous", "type": "context" },
    { "id": "task", "type": "template", "role": "system", "content": "按用户要求摘录，保留原文中的时间和人名。" },
    { "id": "question", "type": "input" }
  ],
  "contextStrategy": {
    "strategy": "sliding_window",
    "maxContextTokens": 32768,
    "maxOutputTokens": 2048
  }
}
```

定义在本次调用的可用范围内按 `id` 查找。相同名称可以共存，重复 ID 会报错。一次执行使用解析时固定的定义。每个节点有唯一 ID，默认启用。可以设置 `enabled: false`。模板顺序由作者决定，节点 ID 不决定资料读取或工具权限。

| 节点类型 | 插入内容 |
| --- | --- |
| `template` | 按 `role` 写入渲染后的 `content`，角色为 `system`、`user` 或 `assistant`。空白结果不产生消息 |
| `context` | 保留顺序的上下文。Thread 运行时包括有效摘要和可用历史，借用时包括来源最后一次有效推理的输入和回复 |
| `summary` | 仅插入 Thread 已有的滚动摘要 |
| `history` | 仅插入 Thread 当前有效消息，包括配对的工具调用和结果 |
| `messages` | 调用方提供的消息，包括解析后的借用上下文 |
| `input` | 本次用户输入一次，后接本次匹配的世界资料 |

必须启用且只启用一个 `input`。整体 `context` 与分项 `summary`、`history`、`messages` 二选一，每个插槽至多启用一次。传入非空上文时需要能接收它的插槽。借用完整上下文时优先使用 `context`，以便保留模板、工具结果和最终回复的顺序。

## 交付定义

- 内置定义在 [data/initial/manifest.json](../../data/initial/manifest.json) 的 `agents` 数组登记 `id` 和 `file`，文件路径相对于 `data/initial/agents/`。参考[标准叙事](../../data/initial/agents/标准叙事.json)。
- 世界卡在 `data.extensions.agents` 数组内放完整定义。可在 `data.extensions.defaultAgentId` 写推荐 ID，首次导入时成为世界默认值。会话创建按明确给定的 `runtimeConfig.agentId`、世界默认值、内置 `narrative` 的顺序选择。已建会话保留自己的绑定。
- 插件的 `manifest.json` 使用下面的声明。路径相对于插件根目录，文件内的 ID 需与清单一致。安装时校验文件。定义跟随插件包，插件切换版本或停用后，旧舞台实例无法再调用。其他插件不会获得该包的定义。

```json
{
  "agents": [
    { "id": "action-suggestions", "path": "agents/action-suggestions.json" }
  ]
}
```

内置行动建议插件将 `context` 放在任务说明前，声明 `contextProviders: ["world"]` 和 `tools: []`。插件既能基于最新回复生成建议，也能复用已完成的工具结果。借用上文不会自动启用来源工具。具体调用方式见[舞台 SDK](../sdk/02-session.md)。

## 模型与上下文预算

创建会话时优先使用指定的文本模型配置，其次使用应用当前可用的默认选择。进入会话后仍可选择模型。执行时显式 `modelConfigId` 优先于会话绑定。无会话的调用需要提供模型配置。模型密钥由服务端读取。定义文件不接受模型配置字段、密钥或调用参数。

`options` 可指定 `maxOutputTokens`、`temperature`、`thinkingLevel`。服务端校验所选模型的输出上限、推理等级和采样支持情况。未覆盖输出预算时，取定义的输出预算与模型上限中的较小值。输入预算取 `maxContextTokens` 和模型窗口减去输出预算中的较小值。

- `sliding_window` 按消息边界裁切，写入 Thread 的执行保留生效窗口，历史页仍能读取早期对话。
- `rolling_summary` 需要非空 `summaryPrompt` 和启用的 `context` 或 `summary`。压缩时模型合并旧摘要和增量历史。工具调用与结果保持配对，当前输入只保留一次。预算无法容纳必要内容时执行失败。

## 世界模板与资料

选择 `world` Provider 后，世界会话的模板可以使用以下变量。模板在受限 QuickJS 环境中以 EJS 求值，变量按 JSON 数据传入并冻结。`yaml(value)` 可把结构化值转成文本。示例中的 `<%- ... %>` 输出表达式结果，`<% ... %>` 用于控制流程。

```ejs
玩家为 <%- user.name %>，请使用 <%- system.language %>。
<% if (openingId) { %>当前开局为 <%- openingId %>。<% } %>
<%- yaml(characters.map(({ id, name, prompt }) => ({ id, name, prompt }))) %>
<%- lorebook.entries.map(entry => entry.prompt).join('\n') %>
```

| 名称 | 含义 |
| --- | --- |
| `system.language` | 应用语言的显示名称 |
| `user.id`、`user.name`、`user.input` | 玩家角色标识、姓名和本次输入 |
| `openingId` | 会话绑定的开局 ID，未绑定时为 null |
| `characters`、`lorebook.entries` | 常驻角色和世界书资料，正文通过 `prompt` 访问 |
| `resources` | 世界提供给模型的资源分组和说明 |
| `state.global`、`state.session` | 世界与会话中已声明的字段记录，可按 `id` 查找 |

选择世界变量的会话对话在受理前渲染用户模板一次，回执、记录和推理共用该文本。直接执行和独立 Run 的输入是字面量。历史、补充消息和模型输出不会作为新模板再次求值。状态记录仅含 global 和 session，本版没有 Run 状态读写与自动更新。

常驻资料通过模板使用。关键词资料按世界定义的规则和独立扫描窗口匹配，命中的新资料跟在当轮输入后面。禁用项和 `never` 项不参与加载。`on_demand` 资料需要在定义中选择 `read_materials`，世界提供非空目录后才向模型声明这个工具。工具调用和结果按运行记录回放。模板节点不会生成单独的激活列表。

## 宿主扩展

受信任的服务端代码使用 [AgentRegistry](../../apps/server/src/module/agent/definitions.ts) 注册定义、Provider 和 [SRToolDefinition](../../apps/server/src/module/agent/tools.ts)。注册方法返回释放函数，注册时无需持有当前页面或会话。世界卡、插件包仅提交声明，不加载包内服务端脚本。

```ts
const release = services.agents.registerProvider({
  id: 'note-source',
  resolve: () => ({ note: { title: '今日记录' } })
})
```

在需要该变量的定义中选择 `contextProviders: ["note-source"]`，在模板中写 `<%- note.title %>`。扩展退出时调用 `release()`。每个已选 Provider 在一次准备期间至多解析一次，未选的 Provider 不会执行。顶层变量名以字母开头，仅包含英文字母、数字和下划线。重名、保留名称及非 JSON 值会报错。工具用 `registerTool(definition, resolve)` 注册，按本次执行上下文绑定，`resolve` 返回 undefined 时不提供工具。
