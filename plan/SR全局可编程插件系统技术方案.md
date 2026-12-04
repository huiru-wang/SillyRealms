# SR 全局可编程插件系统技术方案

设计稿，尚未实施。配套[实施任务与验收](SR全局可编程插件系统实施任务.md)。第一期只交付官方行动建议插件 `sillyrealms/action-suggestions`，接入叙事发送和重新生成。状态更新插件、VN 插件、官方组件包迁移和 Agent 接入留待后续。

## 1. 插件作者面对的接口

| 入口 | 作者可以做什么 | 宿主保证什么 |
| --- | --- | --- |
| 预设节点 | 声明适用的预设类型、初始位置、角色和默认 prompt | 编辑器展示、编辑、移动和启停节点，保存作者配置 |
| `context:afterRender` | 读取本次压缩前已渲染的节点，按节点 ID 和消息下标返回渲染文本修改项 | 依序传递修改，按修改后的内容计入预算，原会话和已保存预设保持各自的存储语义 |
| `run:afterGenerate` | 省略 match 接收最终全文；按完整标签名订阅，直接从命中块的 payload 读取原始载荷 | 遇保留前缀暂停正文，遇同名闭标签立即恢复推送。成功终态按权威原文统一匹配，每个订阅插件接收一次结果 |
| 详情页与公开组件 | 用 `ui.setting` 指定引导和配置入口，用 `ui.components` 按名称导出供世界卡引用的组件 | 详情组件用 `usePluginState` 读写 插件 KV；世界卡按公开名称加载，沿用其所在舞台或预览的 SDK |
| Run 数据与事件 | 按 runId 读本插件的数据，组件在提交后刷新 | 助手正文、插件轮次结果与 Run 结算同事务提交 |

平台保留扁平标签前缀 `sr_ext_`，插件定义自己的协议标签和内容格式。包清单用 `main` 指定后端入口，用 `presetNodes` 和 `ui` 声明预设节点和组件入口。插件在后端入口导出 Hook，宿主向上下文 Hook 传入本次实际渲染的节点。插件可替换这些节点中已有消息的文本。沙箱负责凭据、包内模块加载、KV 和网络的边界；接受插件的用户决定其对叙事的影响。调度、模型协议形状、资源回收和数据库一致性是宿主的实现责任。

## 2. 插件生命周期与管理状态

插件以完整的 `publisher/name` 标识。Server 启动时读取随应用提供的 `data/initial/manifest.json`，从发行资源中校验并登记清单列出的插件。插件代码和组件保持只读，工作区保存启停意图和审计设置。

| 时点 | 宿主行为 |
| --- | --- |
| 启动 | 校验插件 ID、包清单、兼容范围、入口及包内依赖。按 ID 读取或初始化工作区设置，发布通过校验的 Hook 描述和组件导出映射。校验失败的包报告具体原因。 |
| 启停 | 官方插件默认启用且不可关闭。对于可停用的插件，启用时将已验证的描述加入调度表，停用时停止新分发并撤销该插件在途调用与端口。 |
| 执行 | Run 开始时冻结适用插件的顺序与执行身份。提交前复核代次，丢弃已撤销的草稿；已发出的模型请求及已完成的外部操作无法撤回。 |
| 关闭与重启 | 关闭时终止在途调用。下次启动从本次发行资源重建注册表，保留工作区设置与业务数据，未完成的 Run 沿用 interrupted 恢复。 |

管理页从启动注册表读取名称、版本、启用状态和装载错误。同一 Hook 的监听器默认按完整 pluginId 的 UTF-8 字节升序执行，每次 Run 尝试开始时冻结该顺序。

## 3. 包、预设节点和执行顺序

发行资源目录为 `data/initial/plugins/<publisher>/<name>/`，含 manifest.json、可选 main.js、ui/、locales/ 和 assets/。宿主从只读发行目录加载插件代码与静态资源。纯组件包可省略 main.js。示例清单如下。

```json
{
  "specVersion": 1,
  "id": "sillyrealms/action-suggestions",
  "version": "1.0.0",
  "name": "行动建议",
  "description": "在故事下方展示当前轮的可选行动。",
  "runDataVersion": 1,
  "main": "main.js",
  "presetNodes": [{
    "id": "actions",
    "presetType": "narrative",
    "placement": { "after": "userInput" },
    "role": "system",
    "prompt": "先写完整正文，再追加 <sr_ext_actions>行动建议字符串 JSON 数组</sr_ext_actions>。"
  }],
  "ui": {
    "setting": "Setting.tsx",
    "components": ["ActionList.tsx"]
  }
}
```

### 元数据与注册信息的归属

| 来源 | 字段与规则 | 消费方 |
| --- | --- | --- |
| 包清单，必填 | specVersion 为平台协议主版本，id 为规范化 publisher/name，version 为精确 SemVer，name 为展示名称 | 宿主加载时核对路径与身份，管理页直接展示。main、presetNodes 和 ui 各自可选。插件至少提供一个 Hook、预设节点或 UI 入口 |
| 包清单，可选 | description、author（展示用）、homepage、license、icon（包内路径）、minHostVersion、runDataVersion（正整数，缺省 1）、locales | 加载时静态校验，展示时读取所选包的 manifest.json；author 文本不授予 publisher 身份。数据版本与代码版本独立 |
| 工作区注册表 plugins | id、version、enabled、settings_json | 保存当前发行版本、启停意图和逐插件审计开关 |
| 运行时注册表 | 以 (pluginId, hookName) 定位已验证包及订阅描述，记录执行代次 | 宿主据此筛选和排序，handle 从本次调用的模块实例取得 |

### 启动加载与 Hook 注册

插件详情从宿主注册表展示已注册的 Hook 名称。

Server 启动注册时，宿主在隔离环境中加载清单 main 指定的入口。入口默认导出一个以 Hook 全名为键的对象，每项包含 handle，输出 Hook 可另带 match。宿主校验 Hook 名、处理函数类型和匹配规则，同一订阅内的重复标签报告注册错误。检查期间不调用 handle。宿主将 Hook 名和匹配规则随包摘要存入内存注册表，检查完成即释放检查用 Worker。入口可通过静态相对 import 引用包内 .js 文件，注册时递归检查依赖，拒绝缺失或越界引用。纯预设或 UI 包可省略 main。

注册身份由完整 pluginId 确定。启用时复用本次启动已核验的描述。宿主在 Run 开始时冻结监听集合，调用时核验执行身份、返回结构和可编辑范围。

### 官方插件与世界卡强依赖

官方身份由宿主的随应用提供的官方发行清单确定。官方插件默认启用，服务端拒绝停用，管理页显示「官方 · 已启用」。世界卡可直接导入官方插件的公开组件，例如小饭馆使用 ActionList。第三方包沿用首次停用、由用户启用的流程。

世界卡在可选的 `data.required_plugins` 中用完整插件 ID 声明第三方强依赖，例如 `["acme/combat"]`。省略表示没有第三方强依赖。导入和导出保留声明，打开世界卡时宿主核对当前注册表。缺失或停用时，列出缺失插件的 ID，并对已登记但停用的依赖提示启用；依赖恢复后可继续进入舞台。卡的本地导入和管理仍可使用。官方插件免于声明。

### 用户入口与页面交互

**插件管理页。** 桌面侧栏和手机抽屉在「模型」之后增加一级入口「插件」。复用 [Web 管理页布局](../docs/design/UI-SPEC.md) 的 PageHeader。桌面左列列出已登记插件，右列展示选中项详情并独立滚动。工作区变窄时先显示列表，点选进入单栏详情，返回保留原列表位置。

| 位置 | 展示与操作 |
| --- | --- |
| 插件列表 | 每行显示名称与启停状态。纯组件包也列在这里。希望启用但启动失败时显示「加载失败」，在详情给出原因和「重试」 |
| 详情页头 | SR 展示名称、完整 ID、版本、第三方插件的启停开关或官方启用标识、已注册的 Hook 和更多菜单。下方按需挂载 setting，让作者提供介绍、引导和自动保存的配置。配置读取或保存失败时，由管理宿主通过平台右下角通知提示。插件停用时仍可配置，setting 加载失败时保留宿主的重试等宿主操作 |
| 执行审计 | 宿主在详情页提供「记录 Hook 执行」开关，按完整插件 ID 单独设置，默认关闭。开启前说明会保存改动消息的前后原文。关闭后停止记录后续调用。宿主管理界面可按插件清除已有日志，审计开关独立于作者的 setting |

**预设编辑器。** 插件贡献的节点参与当前预设的排序，可编辑 prompt。节点旁显示「来自插件 · 行动建议」并可跳转到该插件详情。节点开关命名为「启用此提示词」，仅控制这一节点的文本是否进入上下文。详情页的「启用插件」控制插件是否参与适用的运行。关闭提示词后，启用的插件仍可处理其他来源引导模型生成的协议块。包缺失时在原位置标注「插件不可用」，保留作者编辑的节点和文本。

**会话。** 结果由世界卡在使用位置呈现。例如小饭馆舞台在 WorldStory 下方常驻一个 ActionList，收到本轮建议时显示「来一碗」「问问配菜」。插件配置和提示词编辑分别留在插件详情和预设编辑器，首版会话顶栏沿用现有操作，常规插件调用成功时无需逐轮通知。

### 详情页组件与世界卡公开组件

管理页源码放在 `ui/setting/`，供世界卡导入的组件放在 `ui/components/`。清单的 `ui.setting` 相对于前者解析，`ui.components[]` 的每一项相对于后者解析。例如 `"setting": "Setting.tsx"` 指向 `ui/setting/Setting.tsx`，`"components": ["cards/ActionList.tsx"]` 指向 `ui/components/cards/ActionList.tsx`，公开名仍为 ActionList。两个字段独立可选。

| 挂载入口 | 如何选择组件 | 组件得到的 API |
| --- | --- | --- |
| 插件管理 → 插件详情 | 从该插件当前版本的 `ui.setting` 取唯一入口。打开详情时才挂载；已登记且停用时也可配置。未声明时仅展示宿主管理信息 | 详情组件的配置接口为 `usePluginState(key, defaultValue)`。宿主把隔离 iframe 的专用端口绑定到经验证的 pluginId |
| 世界卡舞台或作者预览 | 世界卡导入 `sillyrealms/action-suggestions/ActionList`，宿主将前两段当作插件 ID，最后一段当作公开名称，精确查询当前启用版本的导出映射 | 沿用挂载环境的 SDK 和现有预览边界。公开导入不会带入详情页的 KV 桥；两类入口复用的子组件也沿用各自的挂载环境 |

例如 `ui/setting/Setting.tsx` 可通过 `import SettingsForm from "./SettingsForm"` 组合私有表单。表单与根组件在同一详情 iframe 中运行，共享该插件的配置端口，均可调用 usePluginState。只有显式列在 ui.components 中的文件才向世界卡公开，入口的内部依赖不会自动公开。

#### 详情页配置 Hook

详情页 React 组件调用 `usePluginState(key, defaultValue)`，返回 `[value, setValue]`。行动建议设置页可以直接绑定建议数量。

```tsx
export default function Setting() {
  const [maxItems, setMaxItems] = usePluginState("maxItems", 3)

  return (
    <label>
      建议数量
      <select value={maxItems} onChange={event => setMaxItems(Number(event.target.value))}>
        {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
      </select>
    </label>
  )
}
```

| 时机 | 显示与保存行为 |
| --- | --- |
| 首次读取 | 先显示默认值，取得已存值后按原值显示，包括 false、0、空字符串和 JSON null。键缺失时继续显示默认值。只有显式调用 setValue 才会写入 KV |
| 用户修改 | `setValue(nextValue)` 接受 JSON 值，立即更新本页显示。初次读取和后台保存期间均可继续编辑。宿主按同一键的调用顺序保存，迟到的初读结果或较早的写入响应均不能覆盖较新的编辑 |
| 读写失败 | 宿主通过平台右下角通知提示错误。保存失败时优先显示更新的待保存值，否则回到最近确认值；尚无确认值时显示默认值 |
| 同页共享与恢复默认 | 同一挂载中，绑定同一键的控件使用相同的默认值并共享当前值。重新挂载时读取 KV。显式调用 `setValue(defaultValue)` 会保存该值，再次打开仍使用已保存值 |

在 `main.js` 的叙事回调中，插件可用 `await SRApi.kv.get("maxItems")` 读取已确认的配置，也可调用 `SRApi.kv.set(key, value)`。服务端 get 对缺失键返回 undefined，对已存的 JSON null 返回 null。缺省值由插件在读取时处理。同一插件的组件和后端按同一个键取值。首版插件 SDK 的 KV 操作为读单键和写单键。

**宿主执行边界。** 详情 iframe 加载包内静态资源与宿主提供的 React 环境，禁用直接联网。该环境只向组件公开配置 Hook。宿主为本次挂载创建专用 MessagePort，只处理 `kv.get`、`kv.set`，逐次校验端口、参数和绑定的 pluginId，即使组件自行构造消息也只能操作该插件的键。宿主管理 HTTP 接口独立验证管理身份，管理凭证、原生桥、会话和文件接口均不注入。关闭详情或销毁对应组件时撤销端口，拒绝后续写入及旧响应。停用叙事 Hook 后仍可打开详情。世界卡普通导入组件时，与该卡共用舞台或预览环境；此处调用配置 Hook 会报告缺少详情页环境，同一源码也无法取得对应插件的配置端口。

**私有依赖。** 例如公开的 `ActionList.tsx` 通过 `import ActionItem from "./items/ActionItem"` 使用私有子组件。启动加载时，宿主从每个声明的入口出发，按发起 import 的文件位置递归解析静态相对导入，以规范包内路径标识模块。加载入口时带上它直接和间接引用的模块。世界卡可以直接导入 ActionList；若作者也要对外提供 ActionItem，可将 `items/ActionItem.tsx` 单独加入 ui.components。

**公开组件的检查时机。** 启动加载时校验每个入口的路径都位于其对应目录内，目标 .tsx 文件存在且有默认导出。私有依赖缺失、依赖循环或引用越出插件包时，报告出错的导入链。公开名取文件名去掉 .tsx，移动目录且保留文件名时，世界卡导入路径保持稳定。例如 combat/Panel.tsx 和 shop/Panel.tsx 都导出 Panel，同时列入 ui.components 时拒绝注册。重复路径、绝对路径和越界引用也报告注册错误。按包摘要保留验证后的导出映射。世界卡每次解析外部引用只查这个映射；命中后才取对应源码，缓存按版本摘要和公开名区分。插件停用或宿主重启时使旧解析缓存失效。缺包、停用或未导出时报告对应错误，不尝试拼路径读取。示例只导出了 `ActionList`，所以 `…/ActionItem`、`…/Setting` 和 `…/ui/components/items/ActionItem.tsx` 均不能从世界卡导入。公开组件可相对导入本包私有模块，跨包引用仍需命中对方导出。官方组件包使用同一解析规则并保留现有公开导入名。

### 发行资源与工作区数据

```text
data/initial/                                 随应用提供的只读资源
├── manifest.json                             发行插件索引
└── plugins/<publisher>/<name>/
    ├── manifest.json                         身份、版本及静态贡献
    ├── main.js                               可选，导出 Hook
    ├── ui/setting/Setting.tsx                 可选，插件详情入口
    ├── ui/components/ActionList.tsx           可选，对世界卡公开的组件
    ├── locales/                              可选，翻译资源
    └── assets/                               可选，静态资源

<dataRoot>/                                   可写工作区
├── database.sqlite                           注册设置、KV、Run 结果与审计
└── plugin-registry/scope.json                可选的世界或会话适用范围
```

### 插件预设节点

清单中的 `presetNodes[].id` 是单段包内 ID，同一包内重名时拒绝注册。宿主生成完整 ID `plugin:<publisher>/<name>/<nodeId>`，例如两个插件均可声明 actions，分别得到 `plugin:sillyrealms/action-suggestions/actions` 和 `plugin:acme/combat/actions`。保存预设和 before/after 锚点引用插件节点时都使用完整 ID，内置节点仍用 context、userInput 等既有 ID。新增自定义节点时拒绝使用保留前缀 `plugin:`。每个完整 ID 在同一预设中最多添加一次。

注册后将节点列入相应类型预设的可添加项，预设管理展示来源、实际位置和启用状态；发行默认预设直接包含相应官方节点。作者添加时按 before/after 锚点定位，一次同锚点按完整节点 ID 排序；随后以保存的 nodes 顺序为准。锚点缺失时编辑器提示选择位置。正式预设记录含 `kind: "plugin"`、完整 id、name、enabled、role、prompt。完整 ID 与版本、展示名独立。同一完整 ID 保留作者编辑、位置和启停状态。改节点 ID 视为新节点，原记录标记来源缺失，既有预设记录仍然保留。首版服务端 Hook 的适用入口为叙事发送及重新生成；reply_assist 的草稿生命周期单独定义。

**Hook 归插件所有。** 首期 Hook 用于普通叙事，宿主随 Run 提供实际执行模式。插件可以仅提供 Hook、预设节点或 UI。预设节点的启停只控制提示词，工作区插件开关控制 Hook。

一次 Run 执行尝试以 (runId, assistantMessageId) 标识。每个插件的每种 Hook 在该尝试至多回调一次。行动建议可在渲染后一次补历史建议，成功生成后一次收集本轮建议。多标签、多块共用同一个输出处理器；停止、超时、压缩或迟到响应都不重放该次 Hook。重新生成预留新助手 ID，因此产生新尝试。宿主按冻结的默认顺序执行插件。同一插件命中的块按模型原文中的出现顺序交付。

## 4. 服务端插件 API 与两个 Hook 的契约

插件 Hook 名统一采用 `模块:时机`。平台原生 SSE 事件沿用点号命名，例如 `run.summarizing`。以下 TypeScript 是拟议的 SDK 边界。回调在隔离运行时执行。上下文桥传入本次渲染节点的只读视图，通过 RPC 接受可序列化的文本编辑列表。模型配置中的凭据引用、供应商原始包和写入许可均不进入回调。

```ts
type Role = "system" | "user" | "assistant"
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Message = Readonly<{ role: Role; content: string; timestamp?: number; messageId?: string; runId?: string }>
type Node = Readonly<{ id: string; kind: "system" | "custom" | "context" | "plugin"; messages: readonly Message[] }>
type RenderedContext = Readonly<{ nodes: readonly Node[] }>
type ContextEdits = { edits: { nodeId: string; messageIndex: number; content: string }[] }
type RunInfo = {
  sessionId: string; runId: string; assistantMessageId: string
  mode: "model"; input: { messageId: string; text: string } | null
}
type Hit = { tag: string; payload: string; text: string; start: number; end: number }
type Output = { kind: "text"; text: string } | { kind: "matches"; matches: Hit[] }
type OutputDraft = { data?: Json }
type Awaitable<T> = T | Promise<T>
type Subscription = { tag: string }  // 完整标签名，例如 sr_ext_actions

type RunDataRecord = Readonly<{ runId: string; dataVersion: number; data: Json }>

export interface SRPluginApi {
  readonly kv: {
    get(key: string): Promise<Json | undefined>
    set(key: string, value: Json): Promise<void>
  }
  readonly runData: {
    get(runId: string): Promise<Json | null>
    getRecord(runId: string): Promise<RunDataRecord | null>
  }
  readonly events: {
    emit(name: string, payload: Json): Promise<void>
  }
}

export type SRPluginHooks = {
  "context:afterRender"?: {
    handle(ctx: RenderedContext, run: Readonly<RunInfo>, SRApi: SRPluginApi): Awaitable<void | ContextEdits>
  }
  "run:afterGenerate"?: {
    match?: readonly Subscription[]
    handle(out: Output, run: Readonly<RunInfo>, SRApi: SRPluginApi): Awaitable<void | OutputDraft>
  }
}
```

`main.js` 默认导出的对象符合 `SRPluginHooks`。宿主每次调用 handle 都单独注入第三个参数 `SRApi: SRPluginApi`，其中的插件身份、会话和执行许可均由宿主绑定。启动注册时加载的模块顶层没有 SRApi。两个并发会话各用本次调用的对象，调用结束、超时或取消后，宿主撤销对应的桥。

| 接口 | 数据范围与行为 |
| --- | --- |
| `SRApi.kv` | 读写当前插件在本工作区的单个键。get 对缺失键返回 undefined，对已存的 JSON null 返回 null。set 成功后立即生效，与详情页共享。 |
| `SRApi.runData` | 只读本插件在当前会话内已提交的轮次数据。get 对无记录和显式 null 都返回 null，getRecord 用记录对象区分二者。跨会话访问拒绝整次请求。 |
| `SRApi.events` | 两个服务端 Hook 均可向当前会话立即发送自定义事件。平台管理页提供配置 Hook `usePluginState(key, defaultValue)`，会话组件沿用舞台 SDK 订阅事件，作者预览沿用预览 SDK。 |

### 插件事件与舞台订阅

插件只传业务名和 JSON 数据，无需在 manifest 声明事件。例如行动建议插件在 handle 内调用：

```js
await SRApi.events.emit("actions.ready", { items: ["尝一口"] })
```

宿主从调用绑定取得 pluginId、sessionId、runId 和本次预留的 assistantEntryId，生成时间戳，并通过当前会话的 EventHub 和 SSE 发布一次。外层 `event` 固定为 `plugin:<pluginId>`，业务名由 `data.name` 承载。前端收到的完整事件形如：

```json
{
  "event": "plugin:sillyrealms/action-suggestions",
  "data": {
    "pluginId": "sillyrealms/action-suggestions",
    "sessionId": "s1",
    "runId": "r2",
    "assistantEntryId": "a2b",
    "timestamp": 1780000000100,
    "name": "actions.ready",
    "payload": { "items": ["尝一口"] }
  }
}
```

pluginId 使用完整的 publisher/name。业务名是非空字符串，可用点号组织层次；冒号、星号、空白和控制字符不可用于发送名称。宿主校验 JSON、名称长度、载荷字节数及每次 Hook 的发送次数，非法或超限调用返回 rejected Promise。emit 成功表示宿主已接受本次实时投递，当前无人监听也可成功。已经投递的事件在 Hook 失败或 Run 回滚时不会撤回。断线期间的事件不回放，重做后舞台按新的 assistantEntryId 识别本次执行，行动建议的清空时机见第 5 节。审计开关、审计写入和订阅者异常均不参与发送判定。

舞台复用 `runtime.events.subscribe(patterns, listener)`，返回值用于取消订阅。

| 订阅表达式 | 匹配范围 |
| --- | --- |
| `plugin:sillyrealms/action-suggestions` | 当前会话中行动建议插件发送的所有业务事件 |
| `plugin:*` | 当前会话中所有插件发送的业务事件 |

精确订阅按完整 pluginId 匹配，通配只接受 `plugin:*`。回调通过 `data.name` 筛选业务事件。单次 subscribe 同时命中精确和通配订阅时只投递一次，分别注册的订阅独立取消。回调中的 event 始终携带实际 pluginId，舞台 SDK 按此定义 StageEvent 类型。局部通配或包含额外分段的模式在注册时拒绝。

```js
const unsubscribe = runtime.events.subscribe(
  ["plugin:sillyrealms/action-suggestions"],
  ({ data }) => {
    if (data.name === "actions.ready" && data.assistantEntryId === currentAssistantEntryId) {
      renderActionSuggestions(data.payload.items)
    }
  }
)
```

需要重新连接后恢复的数据由输出 Hook 返回 `{ data }`。事务成功并解锁后，宿主发原生事件 `plugin.runData.committed` 提示重查。这条事件可按完整原生名称订阅，`plugin:*` 仅覆盖插件主动发出的自定义事件。

### 上下文编辑示例

以小饭馆为例，宿主候选依次包含 main、characterInfo、worldInfo、worldState、context、userInput。行动建议从 ctx.nodes 中选择 context。以下节选展示该节点。m1 是开局 r0 的回复，m2 和 m3 属于 r1，玩家本轮 r2 的输入为 m4。

```json
{
  "nodes": [{
    "id": "context",
    "kind": "context",
    "messages": [
      { "role": "assistant", "content": "店主从柜台后抬起头。", "messageId": "m1", "runId": "r0" },
      { "role": "user", "content": "今天有什么好吃的？", "messageId": "m2", "runId": "r1" },
      { "role": "assistant", "content": "牛肉面八文一碗。", "messageId": "m3", "runId": "r1" }
    ]
  }]
}
```

ctx.nodes 按预设顺序包含本次实际渲染的节点。context 分组先放采纳的摘要，再放历史消息。userInput 节点呈现渲染后的文本，RunInfo.input.text 提供本轮玩家输入原文，无末尾用户输入时 run.input 为 null。

**返回协议。** void 或空 edits 表示无修改。每一项只含 nodeId、messageIndex（本节点内从 0 起）、content（完整替换文本）。宿主对照这次交付的节点、稳定下标、类型和大小校验整批修改；同目标重复、额外操作或越界时整批丢弃。不能增加、删除、重排节点或消息，也不能改 ID、角色、来源或时间。content 允许空字符串；保留原槽位供下一监听器使用，最终组装时才过滤空文本。源模板、历史存档和 run.input 均保持原值。只修改一个文本时无需回传整个节点或 ctx。后执行的插件看到前一插件成功应用的修改；用最终文本估算预算。

每次主叙事上下文构建先恢复有效历史、激活并渲染一次，随后对每个适用的 context:afterRender 监听器至多派发一次，再做预算与历史压缩。滑窗删轮、滚动摘要试算和真实摘要复核均不会重放 Hook。若某条历史随后被移出窗口，对它的临时 edits 随之移出；其他节点保持已应用的修改。重新生成属于新尝试。取消会丢弃未采用的工作副本，已完成的外部操作无法回滚。见[叙事上下文构建优化方案](叙事上下文构建优化技术方案.md)。

宿主在 Run 开始时按插件顺序冻结已启用且适用于本次执行的监听器，并按 Hook 名分组。上下文模块完成渲染后取出 `context:afterRender` 这一组。每次调用都由宿主按需启动 Worker，等待返回、校验 edits、应用有效修改后即可向下一插件传入更新后的视图。该组为空时直接进入预算阶段。

### 宿主怎样判定一次调用已经完成

两个 Hook 均接受直接返回值或 Promise（`Awaitable<T>`）。本次 Worker 统一等待处理函数的返回值，再序列化结果并回传宿主。同步抛错和 Promise 拒绝沿用同一失败处理。

派发前宿主以 (runId, assistantMessageId, pluginId, hookName) 在运行时占用唯一调用槽，再发放 invocationId。此槽独立于审计开关，结清后保留到本次尝试结束。校验返回的执行身份、代次和时限，accepted、failed、timedOut、cancelled 只接纳第一个有效终态。

| 时点 | 宿主判断与后续动作 |
| --- | --- |
| 同步返回或 Promise fulfilled | 处理器返回及结果序列化完毕后，复查执行身份、代次、取消、截止时间与结果类型。验证通过才记 accepted。影响结果的异步操作须纳入返回的 Promise，可直接 return 或使用 await；调用结束即关闭本次桥，脱离返回 Promise 的任务不延长生命周期 |
| context:afterRender 完成 | void 或空 edits 跳过；有效 edits 整批应用到当前候选，下一监听器接着处理。throw、reject、结构错误或超时保留此前文本 |
| run:afterGenerate 返回 void 或草稿 | void 表示处理完成且无新增草稿；有效 OutputDraft 进入本轮暂存。坏返回仅丢弃该次草稿。生成结束后每个有效监听器至多派发一次，宿主收到全部完成或达到各自期限后按确定顺序归并；异常或超时不自动重试有副作用的业务函数 |
| 停止、超时、Worker 退出、重复回包 | 主动结清待完成槽，撤销桥；挂起超时覆盖排队和执行。重复响应、旧执行或代次的响应不再采纳。其余插件继续；整轮被取消时跳过后续插件并丢弃整轮草稿 |
| 提交完成 | 宿主再次复查身份与有效代次，写正文、插件记录、有效状态和 run 结果。事务回滚时不发布 plugin.runData.committed；成功且解锁后才通知。回调返回成功只表示宿主接受计算结果。已完成的 KV 写入按该接口语义生效 |

### 按插件审计 Hook 调用

宿主按派发时已加载的插件设置决定是否记录本次调用。默认关闭，直接执行 Hook。开启时也直接执行。宿主判定该次调用的结果后，向日志写入器投递一次完成事件，主流程继续执行。每次调用最多追加一行。调用 ID 用于去重。进程在结果产生或日志落盘前退出时，允许缺少这条记录。

`hook_result` 记录宿主观察到的 Hook 执行结果：`accepted` 表示宿主接受了返回值（含 void），`failed` 表示抛错或返回值无效，`timedOut` 表示超时，`cancelled` 表示本次调用被取消。它与稍后 Run 是否提交成功分别判断。审计行一次 INSERT 即完整，启动时无需补写。执行指标放在 `metrics_json`，其中 `durationMs` 只计算派发到判定 Hook 结果的耗时。

日志写入器使用有界缓冲并独立写库。日志所用配置不可读、摘要构造或序列化失败、缓冲已满、数据库写入失败时，丢弃该条日志。宿主可限频输出简短诊断；诊断本身失败也在日志边界内处理。Hook 派发、后续插件、Run 提交和服务启动均无需等待审计写入或重试。只有开启审计的调用才收集下列摘要。

| Hook | 宿主写入 summary_json 的内容 |
| --- | --- |
| `context:afterRender` | `deliveredNodeIds` 为实际交给监听器的节点 ID，保持预设顺序。`changes` 逐条记录实际改动消息的 nodeId、messageIndex、可用的 messageId 以及完整 before、after。相同文本、未改动节点、返回 void 或整批编辑被拒时，均无对应改动项。失败附宿主错误码。 |
| `run:afterGenerate` | 使用标签订阅时，按注册标签记录最终有效匹配条数（含零）；所有监听器均记录是否返回被宿主接纳的 data 草稿，失败附宿主错误码。摘要省略模型原文、标签载荷和草稿值。 |

小饭馆的行动建议插件收到 `context`，读取上一轮建议并改写 m3。宿主在 summary_json 中记录压缩前的文本修改。

```json
{
  "deliveredNodeIds": ["main", "characterInfo", "worldInfo", "worldState", "context", "userInput"],
  "changes": [
    {
      "nodeId": "context",
      "messageIndex": 2,
      "messageId": "m3",
      "before": "牛肉面八文一碗。",
      "after": "牛肉面八文一碗。\n\n上次可选行动：[\"来一碗\",\"问问配菜\"]"
    }
  ]
}
```

before 取本次交付给监听器的文本，after 取宿主验证并实际应用的文本。下一个插件再改 m3 时，它的 before 就是上一个插件的 after。若预算阶段随后裁掉 m3，记录仍反映本次修改。交付清单只描述宿主可验证的投递范围。

### 扁平输出协议与流式分流

```text
老板端来一碗面。<sr_ext_actions>["尝一口","问价钱"]</sr_ext_actions>
窗外的雨停了。
```

宿主按区分大小写的前缀 `<sr_ext_` 暂停正文 SSE。记录为 `<sr_ext_NAME>载荷</sr_ext_NAME>`，NAME 以小写 ASCII 字母开头，后接小写字母、数字或下划线。首期行动建议使用 sr_ext_actions。开标签支持带引号的属性，读取引号外的右尖括号；载荷可含普通 XML，保留标签不可嵌套。字面保留前缀用实体或载荷格式转义。

| 状态与输入 | 动作及下一个状态 |
| --- | --- |
| 正文中收到普通文本或疑似前缀 | 立即发送确定部分，仅暂存可能跨片的最长前缀和拆开的 Unicode 代理对；前缀失配释放普通文字。正常结束或停止时按既有 finish 约定隐藏尚未排除的半前缀 |
| 收到完整前缀，尚未读完开标签 | 从左尖括号起暂停正文；读取标签名/属性。语法确定非法时放弃此候选标签，释放普通文字并从其后继续搜索（不得漏掉缓冲中下一个合法起点） |
| 完成合法开标签 | 进入块内，隐藏所有合法保留块，包括没有订阅者的标签 |
| 块内收到同名闭标签 | 立即恢复正文，继续扫描同一分片内闭标签后的字符 |
| 错误闭标签、损坏块与中断 | 异名闭标签不恢复公开。未闭块遇到新保留开标签时丢弃坏块，按新块恢复解析；到结束仍未闭合则隐藏其残余，不派发。公开区孤立闭标签视作普通文字 |
| 模型结束 | 对权威快照用同一分离器从头投影，串联所有块外文本，保留原有换行和空格；核对最终块的位置和次序后执行 run:afterGenerate。失败或停止只保存已确认的部分正文，丢弃草稿 |

例如 `店主把面端上桌。<sr_ext_actions>["尝一口"]</sr_ext_actions>窗外的雨停了。` 公开为「店主把面端上桌。窗外的雨停了。」。插件停用、未知合法标签、JSON 解码失败都不影响闭标签后的正文。未闭合块直到终止仍无法可靠区分载荷与后续自然语言，因此剩余部分隐藏。

**正文分流。** 宿主增量扫描分片，保存跨分片的解析位置。流式 SSE、终态 SSE 快照和助手正文入库均使用同一分流规则。最终快照以供应商权威原文重新投影一次，让终态 SSE 和入库复用同一份公开正文。流中仅区分可见正文与保留块。

### run:afterGenerate 的交付与结算

成功生成后，宿主从最终原文取得完整保留块，按冻结的订阅规则统一匹配。宿主按完整标签名精确匹配，将命中块按原文顺序交给 handle。订阅项只接受 tag，声明 body 正则或其他未定义字段时报告注册错误。插件在 handle 中自行解码 payload。同一监听器只调用一次，即使零命中也交付空数组。

| 输出 Hook 的匹配选项或执行条件 | 插件得到的结果 |
| --- | --- |
| 省略 match | 一次 `{kind:"text", text}`，包含公开正文和所有隐藏块，只取最终助手文本 |
| `{match:[{tag:"sr_ext_actions"}]}` | 每个 Hit 的 tag 为标签名，payload 为开闭标签之间的原始字符串，text 包含整块及标签。start/end 为完整助手原文中以 UTF-16 码元计数的半开区间。行动建议插件对 hit.payload 调用 JSON.parse |
| 多次或零次命中 | matches 按最终原文顺序包含所有完整命中块。坏包络不投递。已闭合块即使载荷不是合法 JSON 也交给插件，行动建议跳过该块并继续读取其余命中。零命中仍调用一次，交付空数组 |
| 权威快照与流中片段不同 | 以最终快照确定块的位置、次数、载荷和顺序 |
| stop、供应商错误、length 中止 | 可保存已确认的部分正文，仅成功终态调用 run:afterGenerate。正文被完全隐藏但有合法插件数据时仍保存可寻址的助手条目 |

全文排除 reasoning、工具参数、摘要模型与 Agent 内部请求。终态处理器可返回 data。正式插件结果键为 **(runId, pluginId)**，插件用自己的 JSON 对象组织多个业务字段。一次输出回调最多返回一份草稿，void 表示本次无草稿；同一记录重算不会产生额外提交。最终可见快照和落库正文使用同一份权威分流结果。

## 5. 行动建议执行示例

行动建议既可使用清单里的预设节点，也可处理其他提示词引导的标签。示例的上下文 Hook 读取上一条候选助手消息的所属 Run，将当时的建议补进渲染文本。过滤后没有有效建议时直接返回 void。存在有效建议时，输出 Hook 将其即时发送给舞台，并返回供后续轮次使用的历史数据。

```js
export default {
  "context:afterRender": {
    async handle(ctx, run, SRApi) {
      const node = ctx.nodes.find(n => n.id === "context")
      if (!node) return
      const index = node.messages.findLastIndex(m => m.role === "assistant" && m.runId)
      if (index < 0) return
      const message = node.messages[index]
      const saved = await SRApi.runData.get(message.runId)
      if (!Array.isArray(saved?.items) || !saved.items.length) return
      return { edits: [{
        nodeId: node.id,
        messageIndex: index,
        content: message.content + "\n\n上次可选行动：" + JSON.stringify(saved.items)
      }] }
    }
  },

  "run:afterGenerate": {
    match: [{ tag: "sr_ext_actions" }],
    async handle(output, run, SRApi) {
      if (output.kind !== "matches") return
      const items = []
      for (const hit of output.matches) {
        let value
        try { value = JSON.parse(hit.payload) } catch { continue }
        if (Array.isArray(value)) items.push(...value.filter(x => typeof x === "string" && x.trim()))
      }
      if (items.length === 0) return
      await SRApi.events.emit("actions.ready", { items })
      return { data: { items } }
    }
  }
}
```

### 小饭馆舞台与按钮行为

世界卡舞台在同一阅读区域内按如下顺序放置两个同级组件。ActionList 跟随会话舞台常驻，只创建一个实例。世界卡从行动建议插件导入它，WorldStory 继续负责故事正文和历史回复。

```tsx
<ReadingPane>
  <WorldStory />
  <ActionList />
</ReadingPane>
```

ActionList 通过 `useSRSession().events` 订阅下表中的事件。即使没有建议，组件仍保持订阅并返回 `null`，舞台不渲染空容器、标题、占位或额外间距。退出会话时取消订阅。

| 收到的事件 | ActionList 的行为 |
| --- | --- |
| `run.created` | 发送和重新生成均立即清空按钮，记住本次 runId 和 assistantEntryId。重做同一个 Run 时也会获得新的 assistantEntryId。 |
| `plugin:sillyrealms/action-suggestions` | 仅处理当前有效执行中 `data.name === "actions.ready"` 的事件。校验 payload.items 为字符串数组，用其中的非空建议替换整组按钮；空数组清空按钮。 |
| `run.completed` | 保留本轮按钮供玩家选择，结束接收此次执行的建议。 |
| `run.stopped` | 清空对应执行的按钮，结束接收此次执行的建议。迟到的旧执行事件不影响当前轮。 |

玩家点击建议时，组件调用会话 SDK 的 `setDraft(text)` 将文本填入输入框，玩家可编辑后发送。组件直接消费事件载荷。Run 数据供后端在下一轮构建上下文时读取，前端无需等待 `plugin.runData.committed` 或查询历史建议。刷新、重新进入会话或断线导致会话状态变为 unknown 时清空临时建议，重连不回放错过的事件。

## 6. 运行时、存储和状态

### 首版服务端执行模型

宿主注册表只保存插件 ID、包位置与摘要、Hook 名和匹配规则。某阶段没有订阅者时，直接进入下一阶段，跳过为插件复制上下文和创建 Worker。启用的纯 UI 或预设包也不占用执行线程。

命中 Hook 时，Server 按次取得一个并发名额，启动一个 Node Worker。受信的 Worker 入口创建全新的 QuickJS 环境，从已验证包加载 main.js 和包内依赖，取得当前 handle，传入业务数据与本次调用的 SRApi。插件的顶层变量、模块缓存和桥对象只活到这次调用结束，跨轮数据由插件通过 KV 或 Run 草稿显式保存。实现沿用 [模板 Worker](../apps/server/src/infrastructure/template-runtime/index.ts) 和 [QuickJS 限额](../apps/server/src/infrastructure/template-runtime/worker.mjs) 的做法。

Server 限制同时运行的插件 Worker 总数，启动注册检查也使用受限的一次性 Worker。每次 Hook 有包含等待时间的截止时间和单次内存上限。正常返回或抛错后释放 Worker 和名额；等待期间取消就移除该请求，执行期间停止、超时或 Worker 异常退出时撤销本次桥、终止对应 Worker 并释放名额。其他会话继续运行。首版按次创建和释放，具体并发数和额度是宿主参数。

**执行边界。** Worker 将计算移出 Server 主线程；第三方 JS 只在 QuickJS 中执行。模块加载器仅允许经验证的包内静态依赖。宿主能力经受限 RPC 暴露，Node 全局、原生模块、管理凭据和网络能力均留在插件环境之外。插件详情使用独立 iframe 和配置端口，世界卡导入的组件沿用世界卡的运行环境。

| 边界 | 宿主实施方式 |
| --- | --- |
| 凭证不过桥 | 模型服务和受信宿主持有密钥、凭据引用、管理令牌和 DB 句柄。插件只获得本次调用的业务数据。此保证针对平台持有的秘密，用户自行写进 prompt 的文本属于上下文 |
| KV 隔离 | 宿主按完整 pluginId 绑定服务端 SRApi.kv 和详情页 usePluginState。相同 publisher 的不同插件也拥有独立键空间。Run 数据另按当前会话校验，再以 (runId, pluginId) 定位 |
| 首版后端禁网 | 启动注册与 Hook 都在 Worker 的 QuickJS 环境中执行。宿主仅提供预先建立的本地 RPC 通道，桥上没有网络请求或通用转发方法。沙箱阻止插件直接发起 DNS、HTTP、WebSocket 或套接字连接，覆盖公网、局域网、回环和宿主管理接口。模型请求仍由受信宿主发起。详情 iframe 和世界卡组件分别沿用各自的前端隔离边界 |

Run 数据桥绑定当前会话与插件身份。`SRApi.runData.get(runId)` 返回该轮本插件的数据或 null；`getRecord(runId)` 返回版本化记录或 null，用于区分「无记录」与显式 JSON null。每次读取按 runId 校验会话与插件归属。来源消息 ID 只用于识别正文。已完成的 KV 写入立即生效；需随 Run 回滚的结果通过 OutputDraft 返回。

### 插件存储与审计表

一个工作区共用四张插件表。前三张分别保存注册、配置和正式轮次结果，第四张保存用户选择记录的执行审计。以现有 v26 数据库为基线，runs.id 是唯一键，权威轮次状态位于 runs.state。实施时按既有版本策略更新精确 schema；以下为待实施 DDL。

```sql
CREATE TABLE plugins (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  settings_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(settings_json) AND json_type(settings_json) = 'object')
);

CREATE TABLE plugin_kv (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, key)
);

CREATE TABLE plugin_run_data (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  data_version INTEGER NOT NULL CHECK (data_version > 0),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, plugin_id)
);

CREATE TABLE plugin_hook_audit (
  invocation_id TEXT PRIMARY KEY NOT NULL,
  execution_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  hook TEXT NOT NULL CHECK (hook IN ('context:afterRender', 'run:afterGenerate')),
  hook_result TEXT NOT NULL CHECK (hook_result IN ('accepted','failed','timedOut','cancelled')),
  metrics_json TEXT CHECK (
    metrics_json IS NULL OR (json_valid(metrics_json) AND json_type(metrics_json) = 'object')
  ),
  summary_json TEXT CHECK (summary_json IS NULL OR json_valid(summary_json)),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_plugin_hook_audit_plugin ON plugin_hook_audit(plugin_id);
CREATE INDEX idx_plugin_hook_audit_run ON plugin_hook_audit(run_id);
```

| 表 | 一行示例（按上述列顺序，JSON 列展示解码后的值） | 读写语义 |
| --- | --- | --- |
| plugins | `("sillyrealms/action-suggestions", "1.0.0", 1, {"hookAuditEnabled":true})` | 当前工作区选用 1.0.0，已启用且 Hook 执行审计已开启。publisher 取自 id 并与发行清单核对；清单元数据来自随应用提供的包 |
| plugin_kv | `("sillyrealms/action-suggestions", "maxItems", 3, 2, 1780000000000)` | 此插件的建议数量为 3。相同键名可在不同插件独立使用；revision 用于单键并发写入 |
| plugin_run_data | `("r2", "sillyrealms/action-suggestions", 1, {"items":["尝一口面","问店主"]}, 1780000000100)` | data_version 标识这份 JSON 的格式，应用发行版本变化且格式未变时仍可直接读取 |
| plugin_hook_audit | `("inv-17", "exec-2", "s1", "r2", "sillyrealms/action-suggestions", "context:afterRender", "accepted", {"durationMs":7}, {"deliveredNodeIds":["context"],"changes":[]}, 1780000000100)` | 本次调用耗时 7 ms，交付了 context 节点，文本改动列表为空 |

`plugins.settings_json` 保存宿主管理的逐插件设置，默认值为 `{}`。管理页按插件 ID 原子更新单个键：开启时将 `hookAuditEnabled` 写为 JSON 布尔值 true，关闭时移除该键，保留同一对象中的其他设置。缺省表示关闭。启动时按插件 ID 保留已有设置。插件自己的配置仍通过 plugin_kv 读写。审计行的插件身份取自宿主派发记录，session_id 由所属 Run 确定，created_at 是宿主判定 Hook 结果时的 Unix 毫秒。execution_id 取自该 Run 本次预留的助手条目 ID，用于区分同一 runId 的不同执行并丢弃迟到的日志。宿主可按插件 ID 清除日志。手动清除时，使清除前已派发调用的日志失效，并由同一写入器按序删除对应记录，避免延迟写入重新出现。删除 Run 或会话时随 Run 级联清理。审计原文仅保存在宿主数据库中。

**版本与保留。** 四张插件表中仅 plugins 保存软件版本。plugin_kv 与实现版本无关；plugin_run_data.data_version 用于解释历史数据格式。审计行记录该次 Hook 的执行结果及实际修改。Run 数据与审计通过 runs 外键随轮次删除。

**后续清理插件数据。** 管理页按完整 pluginId 汇总可清理的数据类别和数量，包括当前注册表中缺失的插件。用户选择范围、预览影响并确认后，宿主暂停该插件调用与写入，撤销在途令牌和详情端口，在插件锁下清除所选数据。数据库清理可幂等重试。仅删除所选插件的附加数据，保留会话正文、历史 Run、既有世界状态、其他插件的数据及发行包代码。本期落实可按插件独立定位与删除的数据结构，清理页面列为后续任务。

**Run 数据由宿主清理。** 重新生成沿用 runId。宿主持有本轮写许可，在重置 Run 的同一事务中，按 run_id 删除 plugin_run_data 的全部旧行，重置本轮计量、复制直接前驱的状态并预留新助手 ID。清理覆盖停用、缺失及已关闭审计的插件。重置事务回滚时保留旧结果和日志。重置提交后，通过现有的新执行事件使组件缓存失效，组件按原 runId 重查。日志写入器另行清理旧执行的行，写入前核对所属 Run 的当前执行标识，丢弃迟到的旧日志。清理失败时旧行仍归属旧执行，后续清理可重试。新尝试停止、失败或没有草稿时，旧结果也已清除。

删除 Run（含尾删及删除会话）时，两张表通过外键随 Run 级联删除。重做和删除均由宿主完成，无需派发插件清理 Hook。插件将需要随轮次清理的数据通过 OutputDraft 交给宿主，配置 KV 按插件跨轮保留。宿主继续按执行身份拒绝过期草稿，审计写入器按执行身份丢弃过期日志。

**提交顺序。** 宿主流中分离正文 → 冻结最终原文并统一匹配 → 终态插件回调 → 准备正文和各插件草稿 → 复核 run、tip、预留 assistant ID、写许可和取消状态 → 单次同步 SQLite 事务 → 释放锁 → SSE。事务内没有插件 RPC。新存档以 Run 归属保存插件输出，历史轮次可没有插件结果。stdout、诊断和 SSE 避免意外记录整个 prompt、模型原文或实际凭证。

## 7. 迁移、发布与目录

- 在 v5 预设之上显式引入插件节点，保留已有系统、上下文及自定义节点的顺序与用户提示词。插件注册后按声明提供新节点。
- 随应用提供行动建议插件、提示词节点和公开组件 ActionList。以完整标签、多块、零命中、部分有效建议和损坏载荷覆盖模型输出。历史已提交正文原样读取。
- 在 `usecases/narrative/` 新建插件协议分流器，供 model-call.ts 的增量、execute.ts 的最终快照和助手正文入库共用。遇保留前缀暂停正文，同名闭标签结束后恢复。宿主按标签路由，插件解码业务内容。完整任务见[实施清单](SR全局可编程插件系统实施任务.md)。

以下是实施时的计划范围，本次交付仅为设计文档。

```text
SillyRealms/
├── packages/sr-plugin-sdk/                         [新增] 披露清单、详情页 usePluginState、叙事 Hook 与 Run 桥契约
├── packages/{sr-sdk,sr-ui-compiler}/               [修改] 插件预设类型、组件导出和读取接口
├── packages/sr-sdk/src/{stage-contract.ts,stage/runtime.ts} [修改] 插件事件类型、精确与整字段通配订阅
├── data/initial/{manifest.json,plugins/}           [修改/新增] 登记行动建议插件及默认配置
├── data/initial/worlds/                            [修改] 小饭馆舞台在 WorldStory 下方引入 ActionList，更新发行包
├── apps/server/src/
│   ├── infrastructure/{plugin-runtime,database}/   [新增/修改] 一次性 Worker、QuickJS 与受限 RPC、四张插件表与逐插件审计开关
│   ├── usecases/plugins/                           [新增] 启动加载与注册、公开组件解析、按调用身份发送会话事件和调用审计
│   ├── usecases/plugins/clear-data.ts               [后续新增] 按插件清除所选数据
│   ├── modules/{presets,plugins,sessions}/   [修改/新增] 节点、身份、存储和领域结算
│   ├── modules/worlds/                             [修改] 解析、保存及导出世界卡第三方强依赖
│   ├── usecases/context/                           [修改] 恢复边界、压缩前渲染节点、组装与诊断
│   ├── usecases/narrative/                         [修改] 正文流、输出冻结、停止与一次结算
│   ├── usecases/narrative/stream-splitter{,.test}.ts [新增] 与 model-call.ts 同级，分流正文和插件协议块
│   └── routes/                                     [修改] 审计开关与日志清除、Run 数据和插件事件
├── apps/web/src/app/{App,AppShell}.tsx             [修改] 插件页路由、侧栏和抽屉入口
├── apps/web/src/features/plugins/                  [新增] 插件列表、详情、审计开关与 setting 配置
├── apps/web/src/{features/presets,stage-host}/     [修改] 预设管理、会话组件与公开引用加载
├── apps/{desktop,android}/、scripts/、deploy/       [修改] 各端随应用打包插件和运行时资源
└── docs/{runtime,sdk,reference}/、AGENTS.md         [修改] 实施验收后记录正式协议与迁移说明
```
