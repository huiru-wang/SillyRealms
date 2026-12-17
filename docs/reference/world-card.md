# 世界卡与舞台插件

根工程使用 `spec_version: "0.8"` 的世界卡与 `specVersion: 4` 的插件清单。本次重构收紧了这两个格式，依赖旧预设、Run 状态或开局状态覆盖的作品需要作者改写。以[完整世界卡示例](../world-card.json)和[内置包清单](../../data/initial/manifest.json)为起点。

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
| `extensions.agents` | 直接放入 [AgentDefinition](../runtime/agent-definitions.md) 对象数组 |
| `extensions.defaultAgentId` | 世界推荐的 Agent ID。新建会话未指定 Agent 时采用此值，缺省为 `narrative` |

在开局正文里，`{{user.name}}` 会在创建会话时替换为玩家角色名。开局的 `presentation` 只用于预览，进入历史的是正文。开局选择保存在会话的 `runtimeConfig.openingId`，创建后不能通过编辑运行配置改写。舞台组件可用 `useSRSession().runtimeConfig?.openingId` 读取，首次加载和断线期间应等配置就绪。

使用 `world` 上下文提供方时，世界模板可直接引用 `openingId`。《教妹妹开车》在两个开局分别选择港口泊车和 S 弯，通过 `state.session` 的练习存档恢复进度，只有尚未保存过观察结果时才使用开局选择。下面展示同样的取值顺序。

```ejs
<%
const lesson = state.session.find(field => field.id === "lesson")?.value
const target = { harbor: "泊入 03 号位", "s-course": "通过 S 弯" }
%>
<%- lesson?.observed?.任务 ?? target[openingId] %>
```

## 资料读取

角色与世界书条目共用 `load`，两类资料的 ID 不能互相重复。模板节点 ID 只标识节点。作品无需为加载资料创建额外的激活记录，舞台没有单独的激活列表接口。

| `load.mode` | 行为 |
| --- | --- |
| `always` 或省略 | 可由模板读取角色或世界书正文 |
| `on_mention` | 以 `keywords` 匹配有效消息，支持 `keyword_logic` 的 `any` 或 `all`，命中 `exclude_keywords` 时排除。当前上下文已有的资料不会重复插入 |
| `on_demand` | 用 `description` 说明何时读取，主线 Agent 选择 `world` 提供方和 `read_materials` 工具后，可按需读取正文 |
| `never` | 不参与自动选择 |

`on_demand` 需要非空正文和读取说明。模型决定是否调用工具。借用已完成的上下文可以读取其中的工具结果，工具授权仍由本次定义和场景决定。

## 状态

`state.global` 属于当前世界，`state.session` 在每次新建会话时根据定义复制初值。两者都使用字段数组，每项包括 `id`、`type`、`value`、`description`，数字可加 `min`、`max`。类型可选 `string`、`number`、`boolean`、`json`。`rules` 是可选的字段说明，写入仍通过显式调用完成。

- `data.state.run`、`openings[].state` 和 `openings[].initial_state` 被拒绝。模板中不再提供 `state.run`。
- 新建会话不会写入任何 `run_data` 业务键，回复完成后也没有自动状态推理。
- 舞台读写已有字段、保存某一轮的附加数据，见 [SDK 使用说明](../sdk/02-session.md)。

## 插件

插件 ZIP 的 `manifest.json` 在 `agents` 数组内声明定义文件。这里的 `path` 是相对插件根目录的普通路径。文件内的定义 ID 要与清单一致，也要避免与同一调用可见的其他定义重复。插件的组件使用当前实例中的定义，停用或更换实例后旧绑定不能继续发起调用。

内置行动建议插件的清单节选如下，组件及插槽声明保留在同一清单的 `ui` 内。

```json
{
  "specVersion": 4,
  "id": "sillyrealms/action-suggestions",
  "version": "1.4.1",
  "name": "行动建议",
  "agents": [
    { "id": "action-suggestions", "path": "agents/action-suggestions.json" }
  ]
}
```

内置插件用 `world` 提供方在任务模板中读取角色名，通过 `context` 插槽接入主线有效上下文。手动建议和自动预测共用这份定义，任务要求放入各自的 `input`。插件配置由 `useSRPlugin().data` 管理。

## 校验与打包

在仓库根运行以下命令。将示例目录替换为实际作品目录。

```sh
pnpm world:check docs/world-card.json
pnpm world:check ./作品目录
pnpm world:pack ./作品目录 --out ./作品.zip
pnpm world:check ./作品.zip
```

校验覆盖世界卡结构、包内引用、组件语法和模块依赖。发布前再实际导入，逐个验证角色、开局、模板入模结果、工具调用、存档恢复与组件交互。
