# 世界卡与舞台插件

根工程使用 `spec_version: "0.8"` 的世界卡与 `specVersion: 4` 的插件清单。世界卡提供人物、开局、世界资料和状态。文本行为由[预设](../runtime/agent-definitions.md)定义，组件通过[统一 SDK](../sdk/02-session.md)调用。以[完整世界卡示例](../world-card.json)和[内置包清单](../../data/initial/manifest.json)为起点。

## 世界卡

单个 JSON 可使用远程资源。包含本地资源或舞台组件时，用目录打包，根文件为 `world.json`，组件放在 `components/`，素材放在 `assets/`。作者文件通过 `sr-asset://components/文件名.tsx` 和 `sr-asset://assets/路径` 引用它们。组件的展示范围见[组件规范](../design/world-components.md)。

| `data` 字段 | 作用 |
| --- | --- |
| `id`、`name`、`publication` | 作品标识、名称、作者和发行版本信息 |
| `characters` | 角色列表，至少一名角色设置 `user_selectable: true` |
| `openings` | 每个开局指定唯一的 `id`、`name`、`content`，可用 `user_character_ids` 限制可选角色 |
| `lorebook.entries`、`resources` | 模型可用的世界资料与资源说明 |
| `state` | 全局与会话字段定义，见下文 |
| `ui` | 注册组件、舞台和插槽 |
| `extensions` | 可保留其他扩展数据。导入和更新时拒绝 `agents`、`defaultAgentId` |

世界卡不注册预设，也不指定推荐项。会话创建时依次采用用户明确选择的预设、用户的全局默认值、内置标准叙事 `narrative`。后续更改全局默认值只影响新会话。要调整消息行为，请在「预设」中编辑自定义定义。会话与输入框只能从可选目录中切换。

在开局正文里，`{{user.name}}` 会在创建会话时替换为玩家角色名。开局的 `presentation` 只用于预览，进入历史的是正文。服务端同时建立主对话 `main`，写入已完成的开局 Run 及一条 assistant 消息。开局不调用模型。开局选择保存在会话的 `runtimeConfig.openingId`，创建后不能通过编辑运行配置改写。舞台组件可用 `useSRSession().runtimeConfig?.openingId` 读取，首次加载和断线期间应等配置就绪。

使用 `world` 上下文提供方时，世界模板可直接引用 `openingId`。《教妹妹开车》在两个开局分别选择港口泊车和 S 弯，通过 `state.session` 的练习存档恢复进度，只有尚未保存过观察结果时才使用开局选择。下面展示同样的取值顺序。

```ejs
<%
const lesson = state.session.find(field => field.id === "lesson")?.value
const target = { harbor: "泊入 03 号位", "s-course": "通过 S 弯" }
%>
<%- lesson?.observed?.任务 ?? target[openingId] %>
```

## 资料读取

角色与世界书条目共用 `load`，两类资料的 ID 不能互相重复。会话会自动装配所属世界的资料和变量。World 根据会话的玩家角色提供 `user.id` 和 `user.name`。用户输入可触发关键词匹配，不能作为变量在模板中读取。按需读取仍需预设声明 `read_materials` 工具，内置标准叙事已声明。

| `load.mode` | 行为 |
| --- | --- |
| `always` 或省略 | 在系统指令的模板中通过 `characters` 或 `lorebook.entries` 读取正文 |
| `on_mention` | 按 `keywords` 匹配原文，区分大小写。可选 `keyword_logic` 为 `any` 或 `all`，命中 `exclude_keywords` 时排除。匹配的资料置于当轮用户输入之前 |
| `on_demand` | 提供非空正文和 `description` 说明。Agent 可通过 `read_materials` 工具读取，结果按普通工具消息处理 |
| `never` | 不加载正文 |

有目标对话时，关键词匹配扫描当前输入及最近两轮。无对话的 `execute` 只扫描当前输入。构建开始时已在有效历史中的资料不会重复加载。同一次构建后续生成摘要时，即使摘要覆盖了这些资料，也不再次匹配。下一次构建可重新命中。

`load.order` 只控制同类资料的排序。作品无法指定消息角色、插入深度或历史位置，也无需维护激活记录。系统指令按预设顺序排列，每条指令使用独立的受限 EJS 作用域。变量由 Provider 提供，不能跨指令共享局部声明。

[雾港示例](../world-card.json)展示了三种使用方式。港口规则始终可供模板使用，玩家提及「旧信」时匹配信封线索，值班记录可由模型在需要核对守灯人时通过工具读取。

## 状态

`state.global` 属于当前世界，`state.session` 在每次新建会话时根据定义复制初值。两者都使用字段数组，每项包括 `id`、`type`、`value`、`description`，数字可加 `min`、`max`。类型可选 `string`、`number`、`boolean`、`json`。`rules` 是可选的字段说明，写入仍通过显式调用完成。

- `data.state.run`、`openings[].state` 和 `openings[].initial_state` 被拒绝。模板中不再提供 `state.run`。
- 新建会话不会写入任何 `run_data` 业务键，回复完成后也没有自动状态推理。
- 舞台读写已有字段、保存某一轮的附加数据，见 [SDK 使用说明](../sdk/02-session.md)。

## 插件

插件 ZIP 的 `manifest.json` 在 `agents` 数组内声明定义文件。这里的 `path` 是相对插件根目录的普通路径。文件内的定义 ID 要与清单一致，也要避免与同一调用可见的其他定义重复。插件的组件使用当前实例中的定义，停用或更换实例后旧绑定不能继续发起调用。

以下是示例插件在 `manifest.json` 中声明定义文件的片段。插件仍需按实际用途声明版本、组件及其他必要字段。

```json
{
  "agents": [
    { "id": "harbor-guide", "path": "agents/harbor-guide.json" }
  ]
}
```

定义文件 `agents/harbor-guide.json` 的内容如下。

```json
{
  "id": "harbor-guide",
  "name": "雾港向导",
  "instructions": [
    { "id": "guide", "content": "请用两句话向 <%- user.name %> 介绍港口，只透露玩家已经知道的线索。" }
  ],
  "context": { "maxContextTokens": 8192, "maxOutputTokens": 512 },
  "tools": []
}
```

在该插件的组件中调用 `agent.execute({ agentId: 'harbor-guide', threadId: 'main', input: '去灯塔怎么走？' })` 即可参考主线。要续写已建对话，使用 `agent.run`。世界卡和插件在同一 Session 内可共同操作附加对话，插件自己的存档通过 `useSRPlugin().data` 管理。预设的来源标签不会改变定义的可见范围。

## 校验与打包

在仓库根运行以下命令。将示例目录替换为实际作品目录。

```sh
pnpm world:check docs/world-card.json
pnpm world:check ./作品目录
pnpm world:pack ./作品目录 --out ./作品.zip
pnpm world:check ./作品.zip
```

校验覆盖世界卡结构、包内引用、组件语法和模块依赖。发布前再实际导入，逐个验证角色、开局、模板入模结果、工具调用、存档恢复与组件交互。
