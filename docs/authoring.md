# 创建扩展

世界卡把界面写进 `data.ui`。插件把界面写进 `manifest.json` 顶层 `ui`。会话中所有启用的贡献共享平台提供的阅读区和输入框。服务端脚本负责变量、上下文、工具和生命周期 Hook。纯 UI 插件只需清单和用到的组件文件。

## 发布插件

先选定小写的 `publisher/name`。通过 GitHub 发布时，清单 ID 必须等于仓库完整名称的小写形式。例如仓库 `Alice/Memory` 的清单应填写 `alice/memory`。改名或转移后若全名变化，原插件无法继续更新。清单不能声明来源。

开发时可以上传 ZIP 并确认安装，也可以用 `1.0.0-rc.1` 这样的预发布版本。在线交付时，在公开仓库根目录提交清单及所有运行文件。将清单的正式版本设为例如 `1.2.0`，在同一提交创建 `v1.2.0` 并发布为最新正式 GitHub Release，在正文填写更新说明。分享仓库地址即可，无需上传附件。版本规则、限制和缓存行为见[插件交付契约](runtime/plugins.md#公开仓库与版本)。

插件卸载时不会执行自定义脚本。用户可保留私有数据，且旧任务可能在新版本安装后完成。请处理跨版本数据格式，详见[卸载与历史数据](runtime/plugins.md#卸载与历史数据)。

## 最小插件

将下面的 manifest.json 和 components/Scene.tsx 放进 ZIP。安装后打开会话，场景按钮出现在正文末尾。

```json
{
  "specVersion": "0.1",
  "id": "example/scene",
  "name": "场景",
  "version": "1.0.0",
  "ui": {
    "components": [{"id":"Scene","path":"components/Scene.tsx"}],
    "slots": [{"id":"describe","slot":"story.after","name":"描述场景","component":"Scene"}]
  }
}
```

在 components/Scene.tsx 中，按钮按本次点击发起临时推理。这个示例使用发行预设，明确关闭所有工具。运行前在会话里选好模型。

```tsx
import {useState} from 'react'
import {useSRAgent} from '@sillyrealms/sdk'

export default function Scene() {
  const agent = useSRAgent()
  const [text, show] = useState('')
  async function ask() {
    try {
      const answer = await agent.execute({
        agentId: 'narrative', input: '用一句话描述当前场景', tools: []
      })
      show(answer.text)
    } catch {
      show('请检查模型和预设后再试')
    }
  }
  return <section><button onClick={ask}>描述场景</button><p>{text}</p></section>
}
```

## 给插件添加 Skill

可直接参考[报价演示包](../tests/fixtures/extensions/demo/manifest.json)。从仓库根目录运行 `node tests/fixtures/extensions/skill-demo.mjs dist/skill-demo.zip`，将生成的 ZIP 导入插件页，确认「安装或更新预设」。选择 `Demo · Menu` 后输入「两碗米饭多少钱」。报价脚本读取包内价格表，每碗 4 个点数。测试使用受控模型，普通模型自行决定是否调用。

在插件包内新增 `skills/menu-pricing/SKILL.md`。入口不需要写进清单。描述用于模型决定何时读取，正文指导使用已索引的文件。

```markdown
---
name: menu-pricing
description: Calculate a quote from menu prices and item quantities.
---
Read references/menu.md to identify the item.
Run scripts/quote.js with item and count. Check ok before reporting the total.
```

[脚本源码](../tests/fixtures/extensions/demo/skills/menu-pricing/scripts/quote.js.txt)在 ZIP 内命名为 `scripts/quote.js`。它是带 `run(input, ctx)` 的独立 JS 对象表达式，作者可以用 `@sillyrealms/plugin-sdk` 的 `SkillScript`、`SkillContext` 校验类型。脚本仅能通过 `ctx.resources.readText(path)` 或 `readBytes(path)` 读取本技能的 references 和 assets，后者返回 Base64。报价不会写入库存。持久变更请单独设计业务工具。

[收据技能](../tests/fixtures/extensions/demo/skills/receipt/SKILL.md)设置了 `disable-model-invocation: true`。预设允许时，组件可以用下方调用显式附上主文。空工具列表允许模型阅读已附上的主文。

```ts
await agent.execute({
  agentId: 'plugin:studio/shop#story',
  input: 'Write a receipt for two bowls of rice, total 8 credits.',
  skills: [{provider: 'studio/shop', name: 'receipt'}],
  tools: []
})
```

更多细节见[插件包和权限](runtime/plugins.md#技能文件和执行权限)、[预设](runtime/models-and-presets.md#预设文档)和[执行契约](runtime/session-runtime.md#技能选择与预算)。

## 组件与消息规则

新导入的世界卡使用 0.9。已有 0.8 存档的升级方式见[世界与存档](runtime/world.md#升级与换卡)。插件使用字符串协议 `"0.1"`，按本版字段重新打包安装。旧版根组件移到合适的位置。全屏游戏放在 `floating`，复用平台输入框。插件把从脚本返回的声明移到清单，删除只返回声明的脚本及其 runtime。纯文本替换可以省略组件目录。仍有其他能力但不再提供界面时省略 ui。完整声明和依赖通过校验后才发布。

世界卡在 `data.ui.slots` 中声明插槽，插件在 `ui.slots` 中声明插槽。两者都只接受 `id`、`name`、`slot`、`component` 四个必填字段。消息规则在世界卡中使用 `message_rules`，在插件中使用 `messageRules`。以下是世界卡的 `data.ui` 示例。

```json
{
  "components": [{"id":"Ledger","path":"sr-asset://components/Ledger.tsx"}],
  "slots": [{
    "id":"ledger","slot":"sidebar.right","component":"Ledger",
    "name":{"default":"账本","translations":{"en":"Ledger","ja":"台帳"}}
  }],
  "message_rules": [{
    "id":"dice","name":"骰子","description":"突出点数","roles":["assistant"],
    "pattern":"点数(\\d+)","replacement":{"type":"markdown","text":"**$1** 点"}
  }]
}
```

| 位置 | 用途 |
| --- | --- |
| `header` | 纵向排列的页头 |
| `sidebar.left` 和 `sidebar.right` | 两侧箭头及标签页，收起时仍挂载 |
| `story.after` | 正文末尾的叙事附属区，共用阅读列和滚动容器，多个组件按声明名称显示为标签 |
| `story.run.aside` | 宽屏逐轮伴随栏，组件在所属轮次的正文范围内吸附，多轮共享标签选择 |
| `floating` | 悬浮面板、全屏画面和返回 null 的逻辑组件 |
| `composer.button` | 输入工具，空间不足时收纳 |

需要在最新一轮结束后提供交互时，可以在 `slots` 中声明 `{"id":"notes","name":"笔记","slot":"story.after","component":"Notes"}`，并在同一来源注册 `Notes`。已声明 `story.after` 的插件和世界卡直接使用附属区。已有会话沿用原组件 ID 和启用状态。

平台默认向每个 `story.after` 入口组件传入最新主线轮次的 [StoryAfterProps](runtime/stage.md#叙事附属区)。清单无需添加字段。组件可以忽略所有参数、只解构所需字段，或从 SDK 导入类型。无参数函数可以继续使用。若组件曾检查 props 必须为空，或将全部 props 透传给 DOM，请改为只取所需字段。

```tsx
import type { StoryAfterProps } from '@sillyrealms/sdk'

export default function Notes({ runId, status, active }: StoryAfterProps) {
  if (!active || runId === null) return null
  if (status === 'running' || status === 'stopping') return <small>本轮尚未结束</small>
  return <small>{status === 'completed' ? '本轮已完成' : '本轮已停止'}</small>
}
```

需要正文时可通过 `useSRSession()` 取得会话，按 `session.runs.get(runId, { threadId })` 读取，或订阅事件。切换标签、收起容器和开始新一轮时，已启用的实例保留，订阅与任务可能继续运行。组件自行处理数据刷新、过期请求、空状态和资源释放。即使返回 `null`，已启用的声明仍计入标签数量。

需要随历史回读逐轮展示时，可声明 `{"id":"scene","name":"场景","slot":"story.run.aside","component":"Scene"}`。世界卡和插件使用同一格式。平台默认提供 [StoryRunAsideProps](runtime/stage.md#叙事伴随栏)，无需增加清单字段。只读需要的参数，也可以完全忽略。

```tsx
import { useSRState, type StoryRunAsideProps } from '@sillyrealms/sdk'

export default function Scene({ runId, active }: StoryRunAsideProps) {
  return active ? <RecordView runId={runId} /> : null
}

function RecordView({ runId }: { runId: string }) {
  const scene = useSRState('scene', { scope: 'run', runId })
  if (scene.loading) return <small>正在读取…</small>
  if (scene.error) return <button onClick={() => void scene.refresh()}>重试</button>
  return <p>{scene.runId === runId && typeof scene.value === 'string' ? scene.value : '本轮没有记录'}</p>
}
```

同一个声明可在不同轮次同时挂载。每个实例的 `runId` 固定，显式读取该轮的 `session.runs.get`、`session.runData.get` 或轮次状态。用会话和轮次区分数据，清理过期请求。远离视口时实例会回收，请持久化需要保留的数据。会话常驻命令应放在单实例入口，避免多个实例注册同名命令。

每个位置按[插件展示顺序](runtime/plugins.md#安装与更新)排列，包内按声明顺序。同一实现可以贡献多次，每次分配独立 ID。插槽和规则各自要求同来源 ID 唯一。消息规则必须填写 `name` 和 `description`。插槽名称、规则名称和规则描述接受非空字符串或含 default 的翻译对象，翻译键限 zh-CN、en、ja。玩家的开关和规则优先级按来源与 ID 保存。改名或移动时保留 ID，换 ID 会作为新项启用。

规则的 roles 取 user 和 assistant 的非空子集，flags 默认 g，限不重复的 gimsu。替换使用 markdown 或 html 加 text，或 `{"type":"component","component":"Ledger"}`。命中组件收到 message、runId、providerId、ruleId、match、start、end、groups 和 namedGroups。文本支持 `$&`、`$0`、编号组、`$<name>` 和 `$$`。终态正文按[会话规则](runtime/stage.md)匹配。资源以规则来源为准。

使用 `<SR.Component component="Ledger" props={{compact:true}} />` 组合本包组件，`SR.Document` 自动使用当前来源。`SR.StoryView` 保留 before、after 和 renderMessage。浮层可以覆盖正文与侧栏，底部留出 `var(--sr-composer-inset)`。使用 `useSRUIState` 共享本来源临时状态。`useSRSession().runtimeConfig.ui` 可读取包括暂时缺席项在内的当前选择。组件自行决定业务行为。监听、计时器、音频等资源在卸载时释放。示例见[行动建议与预测](https://github.com/SillyRealms/action-suggestions/blob/main/manifest.json)。

通过 `useSRWorld({optional:true})` 获取当前世界信息，`useSRAssetUrl('sr-asset://assets/map.png','world')` 读取世界素材。插件组件和设置页用 `useSRPlugin().pluginData`，会话轮次数据用 `useSRSession().runData`。脚本权限见[插件调用](runtime/plugins.md)。

### 只用 CSS 定制作品

在 ZIP 里指定 `data.ui.style` 为 `sr-asset://assets/stage.css`，可以省略全部组件。下面的图片相对于 CSS 文件。样式在会话中随世界自动应用和卸载，保留读者字号，无额外开关。

```css
[data-sr-stage] {
  background: #faf3e7 url(paper.png) center / cover;
  --sr-world-overlay: rgba(255,250,238,.65);
  --sr-world-width: 720px;
  --sr-world-font: serif;
  --sr-world-line-height: 1.9;
  --sr-world-letter-spacing: .02em;
}
[data-sr-message][data-role="user"] {
  background-color: #f1dfc9;
  border-radius: 15px;
  padding: 10px 16px;
  align-self: flex-end;
}
[data-theme="dark"] [data-sr-stage] { --sr-world-overlay: rgba(22,18,16,.92) }
[data-sr-sidebar="right"] { background-color: #ede1cb }
```

还可选取 `[data-sr-story]`、`[data-sr-reading-root]` 和 assistant 消息。仅支持公开属性选择器、后代和逗号列表。允许包内图片和字体，`@font-face` 使用单个英文标识符命名，src 指向相对字体路径。文件最多 64 KiB、64 个引用资源。禁止外链、越界、全局选择器、嵌套规则、!important 和字体大小覆盖。校验范围见[样式解析](../apps/server/src/world/content/stage-style.ts)。脚本组件共享 Frame 文档，安装前请确认来源可信。

## 删除指定对话的最后一轮

组件和命令可以调用 `session.runs.delete({threadId}, options?)`。必须指定对话，不能传入 runId、数量或历史范围。仅在玩家确实要删除时调用，独立删除不会重发消息或更改输入框。

```ts
const session = useSRSession()

async function removeLastPrivateTurn() {
  const { deletedRunId, latestRunId, tipEntryId } =
    await session.runs.delete({ threadId: 'private/a' })
  return { deletedRunId, latestRunId, tipEntryId }
}
```

通过 `session.events.subscribe(['run.deleted'], listener)` 监听[删除结果](runtime/session-runtime.md#删除尾轮)。按 threadId 限定目标，按 deletedRunId 撤销界面上的建议或丢弃迟到结果。回执和通知可能先后到达，重复处理同一次删除应保持结果不变。

## 数据与时机

- 使用组件 SDK 的 useSRSession 订阅 run.completed。按 Thread 判断是否处理。独立分析用 execute，目标正式对话用 run，字面模型请求用 complete。订阅随组件卸载释放。订阅只跟随页面生命周期，页面退出后仍需处理的结果可交给服务端[完成 Hook](runtime/plugins.md#完成事件-hook)。
- 同一个插件至多一个 Provider，以插件 ID 选取。variables 提供结构化值。context 返回 content、retention 及可选 ext_data。外层来源及模型消息由平台填写。按有效历史自行去重。工具按预设选择，工具正文保持原文。
- 模板变量和主动上下文开关各自独立。变量阶段可暂存本轮 RunData。成功操作随正式受理提交，后续变量异常或上下文失败都不丢失这些操作。上下文在其上覆盖或删除，只有通过接纳的修改才生效。临时调用仅可读历史。
- 在当前清单的 `runtime.hooks` 声明 `"run.completed"`，导出 `hooks['run.completed']`。仅预设和调用共同选中的来源在叙事成功后进入后台。所有插件 Hook 都能读写 PluginData，正式执行的 Hook 可读写原轮 RunData，详见[数据读写](runtime/plugins.md#hook-中的数据读写)。普通 Hook 没有推理入口。完成 Hook 可按版本写原轮，或用 `await ctx.agent.complete({instruction: '判断本轮任务是否完成'})` 分析一次。每个来源都可能产生额外费用，可在原轮[观测](runtime/trace.md#完成事件与分析请求)中单独查用量。回调不会阻塞玩家输入。
- 业务结果可用 runData 存到已存在的 Run。世界状态走 useSRStateAPI，插件私有数据按插件 ID 组织。三者独立提交。需要重复检测时由业务选择版本条件与恢复策略。
- [插件清单与脚本](runtime/plugins.md) · [世界提供者](runtime/world-provider.md) · [组件与命令](runtime/stage.md) · [作者测试包](../tests/fixtures/extensions/index.ts) · [行动建议](https://github.com/SillyRealms/action-suggestions/blob/main/manifest.json)

## 世界卡轮次状态

在 0.9 卡片的 `data.state.run` 中按显示顺序定义字段。以下是卡片片段，保留原卡中的角色、开场白、发布信息等必填内容。

```json
{
  "spec_version": "0.9",
  "data": {
    "state": {
      "run": [
        {"id":"stallId","type":"string","value":"001","description":"当前摊位编号，保留前导零","rules":{"stallId":"到达新摊位后更新，计划前往时不改。"}},
        {"id":"money","type":"number","value":500,"min":0,"max":10000,"description":"{{user.name}}可支配的现金，单位为元","rules":{"money":"实际付款或收款后按成交额结算一次。"}},
        {"id":"marketClosed","type":"boolean","value":true,"description":"集市是否已收市","rules":{"marketClosed":"确认开市后设为 false。"}},
        {"id":"bag","type":"json","value":{"items":[{"name":"番茄","count":0}]},"description":"玩家背包","rules":{"bag.items":"出现新品种时替换整个列表。","bag.items[].count":"按实际交付的数量更新对应物品。"}}
      ]
    }
  }
}
```

`value` 是开局值。字段 ID 在各自作用域内唯一。只有 number 可设 min 和 max。说明与规则可用 `{{user.name}}`。规则中的 `[]` 指数组各项，实际编辑用 `bag.items[0].count`。增删数组项应替换整个数组。类型和范围由服务端校验，成交条件等自然语言规则由模型判断，作者应实测规则是否准确。

主线预设启用「世界引擎」的上下文且字段非空时，叙事模型会收到起始状态。正式叙事成功后，世界引擎最多追加一次可能计费的模型请求。玩家可立即继续。若购买完成后余额从 500 变为 400、番茄从 0 变为 10，两项同时刷新。若下一轮在结算前开始，会继承当时的 500 和 0。迟到结果只改原轮，不补算。无须自动结算时省略 run 或使用空数组。

参见[升级限制](runtime/world.md#升级与换卡)、[轮次接口](runtime/server.md#轮次状态接口)和[组件编辑示例](runtime/stage.md#响应式轮次状态)。

## 工具名称

清单、脚本、请求白名单、工具 Hook 以及预设例外都使用原名。`alice/memory` 的 `search` 在提示词中写作 `search_alice_memory`，`bob/wiki` 的同名工具为 `search_bob_wiki`。模型可以不调用已提供的工具。

普通名称按工具名和来源 ID 拼接，斜杠变为下划线。例如世界来源的 `read_materials` 对模型声明为 `read_materials_sillyrealms_world`。模板用 `providers['sillyrealms/world'].user.name` 取角色名。有歧义、带不支持字符或过长的名称使用可读前缀、`__sr_` 和原始二元组摘要，总长至多 64 个 ASCII 字符。需要在指令中点名时按模型声明核对，平台不会改写自由文本。结果按原助手消息配对，停用、更新和重启均不改历史名称。
