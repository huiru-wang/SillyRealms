# Agent 定义、模型与模板

创作者用系统指令描述行为，通过 Provider 引入变量和资料，通过 Tool 声明模型可以主动使用的能力。Runtime 负责消息结构，Thread 保存对话。预设就是一份已注册的 [AgentDefinition](../../apps/server/src/domains/agent/definitions.ts)，可以在不同会话和对话里复用。调用入口、执行锁和历史恢复见 [Agent Runtime](server-narrative.md)。

## 从一个可执行的定义开始

下面的预设只依赖输入和调用时绑定的对话。在预设管理中导入这份 JSON 后，使用目录返回的新 ID 调用。它没有世界变量依赖，也适用于无会话的临时任务。

```json
{
  "id": "notes",
  "name": "摘录",
  "instructions": [
    {
      "id": "task",
      "name": "摘录要求",
      "content": "按用户要求摘录，保留原文中的时间和人名。"
    },
    {
      "id": "format",
      "enabled": false,
      "content": "每条摘录独占一行。"
    }
  ],
  "context": {
    "maxContextTokens": 32768,
    "maxOutputTokens": 2048
  },
  "contextProviders": [],
  "tools": []
}
```

| 字段 | 规则 |
| --- | --- |
| `id`、`name` | 定义 ID 和显示名称均非空，无首尾空白。同名预设按 ID 区分 |
| `instructions` | 按数组顺序渲染的系统指令，可以为空。每项包含稳定且唯一的 `id` 和字符串 `content`。可选 `name` 只用于显示，省略 `enabled` 时启用 |
| `context.maxContextTokens`、`context.maxOutputTokens` | 输入和输出的正整数上限。是否读取历史取决于调用是否绑定 Thread |
| `context.summaryPrompt` | 可选的滚动摘要提示词。缺省或全空白时使用平台默认提示词 |
| `contextProviders`、`tools` | 分别列出变量与资料提供者、工具的 ID，同一列表内禁止重复 |

定义采用严格字段校验。旧的 `nodes`、`contextStrategy`、`context.enabled`、消息角色和插入位置均不接受。定义文件不携带目录来源、编辑版本、默认标记、模型配置或密钥。推理接口只接收已注册定义的 ID，草稿通过预设管理的预览入口校验和渲染。

## 交付定义

[分发清单](../../data/initial/manifest.json) 的 `agents` 数组登记内置定义的 `id` 和 `file`，文件相对于 `data/initial/agents/`，例如[标准叙事](../../data/initial/agents/标准叙事.json)。原件只读。预设管理中新建、导入、复制或另存均由服务端分配新 ID，正文和编辑版本存入 `agent_definitions`。插件包内任务只随有效插件绑定解析，不加入公共会话选择器。

插件清单中的定义路径相对插件根目录，文件内 ID 必须与声明相同。安装时校验定义。切换版本或停用插件后，旧实例不能再以该绑定调用。

```json
{
  "agents": [
    { "id": "package-task", "path": "agents/package-task.json" }
  ]
}
```

世界卡负责世界观、角色、开局、状态和资料。世界卡扩展中的 `agents` 和 `defaultAgentId` 已退出协议。世界卡组件可以选择现有 Agent，只有需要世界资料的预设才声明 `world`。

新会话依次使用显式选择的 `runtimeConfig.agentId`、全局 `defaultAgentId`、内置 `narrative`。更改全局默认不改已有会话，切换会话预设不改 Thread 身份与历史。一次调用显式指定的预设仅在本次生效。受理时固定定义，后续保存影响下一次调用。

## 预设管理与预览

管理页和选择器共用平铺列表。个人预设的 `updatedAt` 取保存时间，内置项取定义文件的修改时间，时间相同时按 ID 倒序排列。星标和勾选不改变顺序。目录无搜索和来源分类，修改全局默认与会话选择都不改变预设的修改时间。

会话界面只选择已有预设。系统指令的新增、编辑、启停、排序、变量插入与导入导出集中在预设管理。修改个人预设会影响所有引用它的会话，另存可以保留原引用。更新和删除须带 `expectedRevision`，共享定义更新时还要确认 `expectedReferenceCount`。发生冲突时保留草稿，核对服务器版本和引用范围。全局默认项与会话引用中的定义受删除保护。

[管理接口](../../apps/server/src/domains/agent/routes.ts) 的公共前缀为 `/api/v1/agent-definitions`。

| 请求 | 用途 |
| --- | --- |
| `GET /`、`GET /options` | 分页返回按最后修改时间倒序排列的预设摘要。可用 ID 精确定位已选项，选择时无需加载正文 |
| `GET /extensions` | 读取 Provider、变量路径与可选工具 |
| `GET /items/:id` | 读取定义、最后修改时间、可编辑性、编辑版本、默认状态和会话引用数 |
| `POST /`、`POST /items/:id/copy` | 创建或复制为个人定义 |
| `PUT /items/:id`、`DELETE /items/:id` | 按版本更新或删除个人定义 |
| `POST /preview` | 提交 `{ definition, sessionId, input }`，按所选会话的主线与模型预览 |

预览只读已提交的历史，按系统指令、摘要、有效历史、动态资料、当前输入五组显示消息和估算量，另列工具声明、总量、预算和剩余量。遇到需要生成摘要的位置停止，`needsSummary` 表示内容尚未完整组装。预览不调用模型或工具，不写入对话，也不更改会话选择。

## 模型与上下文预算

显式 `modelConfigId` 优先于会话默认模型，无会话时必须传入。没有可用文本模型也能创建会话和阅读开局。模型密钥由服务端读取。单次调用可在 `options` 指定 `maxOutputTokens`、`temperature`、`thinkingLevel`，须符合模型能力。

- 有效输出预留取预设输出上限、模型输出上限与本次输出限制中的最小值。
- 有效输入预算取预设输入上限与模型窗口减去输出预留中的较小值。
- [预算计算](../../apps/server/src/domains/context/input-budget.ts) 计入指令、工具声明、动态资料、输入、必要工具交互及消息封装。剩余空间供历史和滚动摘要使用。必要内容已超限时直接报错。
- 改动指令、变量、模型与预算后，下次调用使用新值重新组装。旧摘要仍可复用，新的摘要提示词用于下一次压缩。扩大预算不会展开已压缩的历史。

## 世界模板与资料

每条启用的指令在受限 QuickJS 环境中独立渲染 EJS。各指令读取同一份冻结的 Provider 数据，局部声明互不可见。空白结果不产生消息，禁用项不求值。可以用 `yaml(value)` 将结构化值转成文本。以下示例需声明 `contextProviders: ["world"]` 并绑定会话。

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
| `openingId` | 会话绑定的开局 ID |
| `characters`、`lorebook.entries` | 常驻角色和世界书资料，正文通过 `prompt` 访问 |
| `resources` | 世界提供给模型的资源分组和说明 |
| `state.global`、`state.session` | 世界与会话中已声明的字段记录，可按 `id` 查找 |

用户输入、历史和模型输出按数据处理，即使含 EJS 字样也不会再次求值。会话内未绑定 Thread 的 `execute` 仍可读取上述变量。没有可用世界时，依赖 `world` 的定义会失败。

| 资料加载模式 | 行为 |
| --- | --- |
| `always` | 暴露给模板，由指令决定是否写入系统消息 |
| `on_mention` | 匹配当前输入，绑定 Thread 时还扫描该对话最近两轮。新命中的动态资料排在当前用户输入之前 |
| `on_demand` | 同时声明 `read_materials` 且存在可读目录时，模型可主动读取，结果进入工具批次 |
| `never` 或已禁用 | 跳过加载 |

`order` 控制同类资料内的排序。按构建开始时的有效历史及已成功读取的资料引用去重。同一次执行中，即使新摘要覆盖了某条资料，也不重新匹配或补写。下一次独立调用仍然命中且有效区间已无该引用时，可以再次加载。

## 宿主扩展

受信任的服务端代码使用 [AgentRegistry](../../apps/server/src/domains/agent/definitions.ts) 注册定义、Provider 和 [SRToolDefinition](../../apps/server/src/domains/agent/tools.ts)。注册方法返回释放函数。插件包与世界卡不会在服务端运行自定义脚本。

```ts
const release = services.agents.registerProvider({
  id: 'note-source',
  resolve: () => ({ note: { title: '今日记录' } })
})
```

在预设中声明 `contextProviders: ["note-source"]`，指令中即可使用 `<%- note.title %>`。每个已选 Provider 在一次准备期间至多解析一次，未选项不执行。顶层变量名以英文字母开头，仅包含英文字母、数字和下划线。重名、保留名称及非 JSON 值会报错。

工具通过 `registerTool(definition, resolve)` 注册，按执行范围绑定。返回 `undefined` 表示当前场景无法提供该工具。扩展退出时调用对应的释放函数。可参考[自定义变量、工具与指令的组合测试](../../apps/server/src/domains/context/context.test.ts)。
