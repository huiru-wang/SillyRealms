# 插件安装与调用

插件 ZIP 根目录含 manifest.json，`specVersion` 为字符串 `"0.1"`，旧协议包须重新打包。插件 ID 为 publisher/name，version 为版本。至少声明 agent、runtime、settings、ui 之一或包含有效技能。设置页和会话组件使用 components 下的相对 TSX 路径，预设在 agents，QuickJS 入口在 runtime。路径不含协议。图片等素材仍用 sr-asset 资源地址。

runtime.entry 为 quickjs，path 指向求值为 PluginEntry 对象的独立 JS 表达式。脚本作者类型在 @sillyrealms/plugin-sdk/runtime。脚本无系统模块、文件、网络和 Agent 接口。每次调用使用新 Worker 和虚拟机。上下文中的取消视图仅在调用存活期间可见，取消由宿主结束 Worker。跨调用数据放入平台提供的私有存储。

清单可声明 runtime.provider.variables、context 和 tools。工具参数是参数名到 string、number、boolean 的映射。静态 ui 至少包含一条位置贡献或规则，纯 UI 插件无需脚本，也不创建 QuickJS 或登记推理能力。runtime.hooks 只能列举实际导出的具名处理函数。发布核对签名，读取管理目录不运行脚本。普通 Hook 独立排队，完成事件按本轮绑定单独分派。回调返回值不干预主执行。

React 组件和设置页通过 Hook `useSRPlugin().pluginData` 使用 get、list、set、delete。会话组件通过另一个 Hook `useSRSession().runData` 使用 get、set、delete 访问本来源指定轮次的数据。设置页没有会话。

QuickJS 服务端脚本由宿主传入 ctx。变量、上下文和临时工具可用 `ctx.pluginData.get/list`，正式工具另有 set 和 delete。所有插件 Hook 都可读写 pluginData，正式执行中的 Hook 还可读写绑定的 RunData。旧插件需手动升级，所有入口均不保留旧存储字段别名。数据由插件 ID、scope、scopeId、key 定位，与存档生命周期独立。更新和删除可传 ifMatch 的字符串行 ID 和数字版本。已提交操作不会因后续工具失败回滚。

## Hook 发布会话事件

只声明 `runtime.hooks` 的插件也可以发布。生命周期 Hook 异步执行，有会话时提供 `ctx.events`，无会话时省略 `sessionId` 和 `events`。变量、上下文、工具和组件没有发布入口。在回调结束前等待自己的发送操作。

```ts
const hooks = {
  async Stop(input, ctx) {
    if (!ctx.events) return
    await ctx.events.emit({
      event: 'quest.checked',
      data: { status: input.status }
    })
  }
}
```

`emit` 只接受这两个字段。名称匹配 `^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$`，不能含斜杠、换行或空段。`data` 必须是 JSON 对象，完整放进 `data.payload`。宿主填写根字段 `provider` 和 `data` 中的 `sessionId`、毫秒时间戳 `timestamp`、已知的 `threadId` 和正式受理后的 `runId`。同一会话内的所有组件都能读取公开通知，请勿发送凭据、推理上下文或私有存档全文。

## 订阅会话事件

`useSRSession().events.subscribe` 返回取消函数，组件卸载时也会释放。对象里的两个条件可以独立省略，同时提供时必须都匹配。来源精确匹配，事件名数组非空，重复名称只触发一次。数组简写只订阅平台事件，继续按名称推导业务字段。

```ts
const {events} = useSRSession()
useEffect(() => events.subscribe(
  {provider: 'demo/quest', events: ['quest.checked']},
  ({data}) => {
    if (data.threadId === 'main' && data.runId) refresh(data.runId)
  }
), [events, refresh])
```

| 订阅 | 范围 |
| --- | --- |
| `subscribe(fn)` 或 `subscribe({}, fn)` | 当前会话全部公开事件 |
| `subscribe({provider:'sillyrealms/world'}, fn)` | 世界卡来源的事件 |
| `subscribe({events:['state.changed']}, fn)` | 各来源的同名事件 |
| `subscribe(['run.completed'], fn)` | 仅平台正式完成通知 |
| `subscribe({provider:'demo/quest', events:['tts.completed']}, fn)` | 该插件的语音完成通知及同名 Hook 事件 |

图片和语音事件使用 `image` 或 `tts` 加 `.created`、`.persisted`、`.completed` 或 `.stopped`。世界卡组件调用时来源为 `sillyrealms/world`，资源归属仍为 `ownerKind: "world"`。插件组件调用时使用自身的完整插件 ID。媒体通知保留 `data.invocationId`、`ownerKind`、`ownerId`、`componentId`、`seq` 和各阶段业务字段。按调用 ID 关联结果。同一来源的 Hook 可以发布同名事件，Hook 的业务数据始终在 `data.payload` 中，无法指定顶层调用 ID。

协议 `"0.1"` 拒绝旧插件清单和带来源前缀的旧媒体格式。升级时重新打包并安装插件，媒体订阅改用对象筛选。投递与重连语义见[会话事件](session-runtime.md#会话事件)。

## 技能文件和执行权限

平台只发现 `skills/<name>/SKILL.md`。UTF-8 主文以 YAML 头开始，描述和正文均须非空。省略 name 时使用目录名，显式名称须与目录一致。名称长度 1 到 64 个字符，使用小写字母和数字，可用单个连字符分隔各段。`disable-model-invocation` 是可选布尔值，默认 false。支持 BOM 与 CRLF。忽略隐藏项和无主文目录。

索引包含主文、references 和 assets 内的普通文件、scripts 直属的 `[a-z][a-z0-9_-]*.js`。安装预检核对包内路径、编码和摘要，不执行技能脚本。发布时改绑最终目录。更新发布后，进行中的任务保留原文件索引和文件，任务结束后回收。读取只接受当前授权索引中的完整虚拟地址，重新核对文件摘要。主文、引用、模板及 JS 源码均可能被模型阅读，包内请勿放入私密数据。

下文使用内部原名，模型声明遵循[工具命名](../authoring.md#工具名称)。`read_skill` 按请求顺序读取 1 到 16 项，结果为 JSON 文本，二进制资产只返回元数据。`run_skill_script` 通过独立 QuickJS Worker 处理指定脚本和 JSON 对象。无宿主文件、网络、会话写入或插件数据权限。每次读取文本、单份脚本、脚本输入和输出各上限 512 KiB，脚本累计读取本技能资源上限 2 MiB。每个服务最多同时运行两个技能脚本，每个来源实例串行，排队上限分别为 64 和 16，排队时间计入 10 秒期限。超额可返回 busy、too_large。执行错误、调用方取消及加载失效分别处理。

安装确认、来源与覆盖语义见[预设文档](models-and-presets.md#预设文档)。示例见[创建扩展](../authoring.md#给插件添加-skill)。

## 上下文中的 RunData

`provider.variables(scope, ctx)` 和 `provider.context(scope, ctx)` 的 `ctx.runData` 绑定本次会话、Thread 和插件 ID。它与同插件会话组件的 `session.runData` 共用数据。脚本不能传入 namespace、sessionId 或 threadId。工具没有这个入口。变量和上下文的 `ctx.pluginData` 仍为只读。无会话的执行没有 RunData。

| 操作 | 正式 `ctx.mode === 'run'` | 临时 `ctx.mode === 'execute'` |
|---|---|---|
| `get({key, runId})` | 指定历史轮或本轮，省略 runId 默认本轮 | 必须指定历史轮 |
| `page({key, limit, cursor})` | 本次历史窗口内有该 key 的轮次，不含本轮暂存值 | 同左 |
| `set({key, value, version})` | 写入本轮，返回 `{key, value, version}` | 无此方法 |
| `delete({key, version})` | 删除本轮的键，返回 `{deleted}` | 无此方法 |

`get` 返回 `{key, value, version}`，键不存在时返回 null。写入值可以是任意 JSON。可选 version 表示期望的当前版本，0 表示键不存在。首次写入版本为 1，覆盖递增，删除后重新写入从 1 开始。版本冲突时调用被拒绝，已暂存的值不变。

`page` 按轮次从新到旧返回 `{items, cursor?}`。每项含 runId、key、value、version。limit 默认 32，范围 1 到 100。续页传回原 cursor，仅限此次调用和同一 key。末页省略 cursor。历史上界固定，已存在的键值仍可能被同来源的其他调用修改。按 key 查到的是最近包含该键的轮次，可能跳过无值的轮次。

```ts
const provider: PluginProvider = {
  async context(scope, ctx) {
    const key = 'scene'
    const {items} = await ctx.runData.page({key, limit: 1})
    const value = items.length ? items[0]!.value : {location: '起点'}
    if (ctx.mode === 'run') {
      await ctx.runData.set({key, value, version: 0})
    }
    return [{retention: 'temporary', content: JSON.stringify(value)}]
  }
}
```

正式调用中 `scope.executionId` 即本轮 runId。此时尚未创建数据库记录。变量阶段的每次成功操作立即可读，变量函数随后报错或返回无效值仍保留已成功的操作。上下文从变量阶段的最终值开始，可以覆盖或删除。只有返回合法数组并通过接纳判断才采用上下文改动，普通空数组也有效。异常、超时或无效返回仅丢弃上下文改动。每个阶段结束后其端口失效。受理时每个键只写入一次，保留已返回的版本号。受理前取消或受理事务失败不留记录。受理后的模型失败不撤销本轮数据，删除 Run 时级联清除。脚本自行决定提供给模型的内容，存储操作不会自动改变提示词。

## Hook 中的数据读写

当前清单中每个生命周期 Hook 都获得两组异步方法。只声明 hooks 的插件也能使用，每次调用传一个对象。宿主按登记的插件 ID 隔离两种存储，禁止指定其他插件或其他轮次作为写入目标。

| 入口 | 方法 | 生效范围 |
| --- | --- | --- |
| `ctx.pluginData` | get、list、set、delete | 插件私有数据。所有 Hook 均可读写，独立提交，按需传 `ifMatch: {id,version}` |
| `ctx.runData` | get、page、set、delete | 绑定本次正式执行的原轮。省略 runId 读取本轮，历史读取不超过受理前的上界。写入可传 version |

`UserPromptSubmit` 的执行与 Provider 准备并行。受理前已完成的 RunData 写入与变量阶段共享准备值，随受理提交。若 context 正在覆盖同一个键，为防止覆盖已暂存的版本，提交前该 Hook 再改此键会被拒绝。受理失败不会留下轮次数据，独立的 PluginData 写入仍保留。不要依赖 Hook 在变量或上下文之前完成。

受理后，包含延迟执行的 `UserPromptSubmit` 在内的 Hook 直接读写原轮。执行中、停止后和正常完成后都沿用该目标。下一轮开始不会改变目标。删除原轮后无法再操作它。每次调用应在回调内 await，回调结束或实例失效后权限关闭。不同回调可能并发，修改同一键前请读取版本并处理冲突。

有会话的临时 `execute` 也可触发模型、压缩和工具通知。此时 `input.mode` 为 `execute`，PluginData 可读写。RunData 只允许 `page` 或显式 `get({key,runId})` 查询本次执行历史，隐式读取、set 和 delete 会被拒绝。无会话执行不分派这些插件通知。

```js
// 在 runtime.hooks 中声明 Stop
async function Stop(input, ctx) {
  const group = {scope: 'session', scopeId: input.sessionId}
  const settings = await ctx.pluginData.get({...group, key: 'settings'})
  if (settings?.value?.record === false) return
  const saved = await ctx.runData.set({
    key: 'result', value: {status: input.status, reason: input.stopReason}, version: 0
  })
  await ctx.pluginData.set({...group, key: input.runId, value: saved.version})
}
```

两次写入独立提交。示例中的插件记录按轮次 ID 命名，删除轮次不会自动删除这份 PluginData。只需要随轮次清理的数据使用 RunData 即可。

## 完成事件 Hook

在当前清单 `runtime.hooks` 中声明 `"run.completed"`，按完整键名导出函数。下面的示例同时在 `runtime.provider` 中声明 `"context": true`。仅声明事件的插件也默认参与，无需声明变量或上下文。插件在本次执行中可用时，正式叙事成功时每个实例在后台处理一次。每个完成回调有独立的 60 秒总期限，含追加推理与处理，超时记录 `HOOK_TIMEOUT`。取消、并发和回收见[会话与执行](session-runtime.md)。普通 Stop 继续报告结束原因。平台同名会话事件独立发送，前端无需等待插件处理。

```js
({
  provider: {
    async context(scope, ctx) {
      if (ctx.mode !== 'run') return []
      const { items } = await ctx.runData.page({ key: 'quest', limit: 1 })
      await ctx.runData.set({ key: 'quest', value: items[0]?.value ?? { done: false }, version: 0 })
      return []
    }
  },
  hooks: {
    async 'run.completed'(input, ctx) {
      const row = await ctx.runData.get({ key: 'quest' })
      if (!row || row.value.done || !input.assistantText) return
      const reply = await ctx.agent.complete({ instruction: '任务本轮明确完成时回答 yes，否则回答 no。' })
      if (reply.text.trim() !== 'yes') return
      const saved = await ctx.runData.set({ key: 'quest', value: { done: true }, version: row.version })
      await ctx.events.emit({ event: 'quest.changed', data: { version: saved.version } })
    }
  }
})
```

`input` 包含 sessionId、threadId、runId、executionId、agentId、timestamp、固定的 `mode: 'run'`、玩家正文 userText 和最终可见正文 assistantText。只有服务端实现能取得这份输入。回调中的 `ctx.runData.get({key})` 固定读取原轮，每次写入直接提交。`page` 沿用受理前的历史上界。分析前先读取版本，分析后带该版本提交。每次成功提交独立生效，后续失败或通知失败不会回滚。需要原子更新的字段应放在同一个值中。删除原轮和版本冲突会阻止过期写入。

`ctx.agent.complete` 只接受一条非空 instruction。宿主复用最后一次叙事请求的结构化输入、原工具声明与模型，追加最终助手回复和这条 user 指令。成功时返回 text、固定为 stop 的 finishReason 和独立 usage。临时指令和分析结果不进入历史。每轮每个来源实例只有一次有效调用机会，失败也消耗次数。超预算、连接失效、模型变化、工具调用、截断和请求异常均会失败，不压缩、不执行工具、不重试。多个来源可能分别产生费用。详情见[后台观测](trace.md#完成事件与分析请求)。

## 安装与更新

宿主注入的实现和 ZIP 包共用登记、启停记录与目录。平台依据交付入口将 `source` 写入 `plugins` 安装记录。插件清单不能指定来源。内置保护只按当前宿主注册和发行清单 `plugins` 的完整 ID 判断。独立发布的 `sillyrealms/*` 插件与其他插件遵循相同的安装规则。来源标签只说明安装渠道。

| 来源 | 认定与更新 |
| --- | --- |
| `builtin` | 宿主注册或由发行清单 `plugins` 声明。始终全局启用，拒绝用户停用、卸载和同 ID 覆盖。版本变化时加载新实现并保留业务设置与私有数据 |
| `github` | 通过平台 GitHub 入口安装或由发行清单 `preinstalledPlugins` 预装。绑定公开仓库和所选正式 Release 的实际提交，服务启动后按需检查新版 |
| `local` | 用户手动导入 ZIP，包括从 GitHub 自行下载的 ZIP |

启动时先同步内置项并加载未删除的安装，再按完整 ID 检查预装清单。只有从未写入过安装记录的 ID 才有预装资格。发行输入锁定数字仓库 ID、仓库全名、正式版本、提交和 ZIP 摘要。宿主本地核验摘要、包清单及运行时，再按普通 GitHub 来源安装。预装不覆盖已有预设。单项失败记录 `PLUGIN_PREINSTALL_FAILED`，不写入安装记录，下次启动重试。预装清单中的 ID 必须唯一且不得与内置项重叠。

平台升级不会借预装覆盖已有版本、换源、修复加载失败的包、恢复已卸载插件或重置启停选择。从预装清单中移除一个插件不会卸载它。用户仍可自行更新或换源。

若新发行清单或宿主注册的内置 ID 已由非内置安装占用，启动报告 `PLUGIN_ID_CONFLICT`，保留原安装。从宿主注册和发行清单中移除的内置项在重启后停止加载。旧安装记录不会触发下载或自动转为 GitHub 来源。私有数据按原 ID 保留，用户确认安装同 ID 插件后可以继续使用。

新安装默认启用。可覆盖的插件保留启停选择，替换成功后记录新渠道。失败时保留原来源、版本与实例。插件的功能设置和授权仍由各自管理。

管理列表、预设目录和会话组件共用插件模块的展示顺序。原生登记可指定内置优先级，「世界引擎」固定首位。其余依次按内置、GitHub、本地分组，组内按完整 ID 升序。相同位置的组件按此序展示，同插件按声明顺序。执行顺序与玩家保存的消息规则优先级独立。

停用和替换使旧的会话组件身份失效，已启动的 Agent 任务及回调继续使用原绑定，详见[执行范围](session-runtime.md#调用)。启动只打开已提交版本，异常包可由玩家主动重载。管理入口读 settings 的组件图。会话只加载清单 ui 声明的组件，设置页不触发会话 UI。

## 公开仓库与版本

插件 ID 必须符合 [`publisher/name` 契约](../../packages/contracts/src/plugin.ts)。GitHub 预检和启动检查都读取仓库 API 的 `full_name`，只将该值转为小写，再与根清单的 `id` 逐字比较。例子中 `SillyRealms/VN` 要求 `sillyrealms/vn`。不符合格式或名称不一致的 ID 会在下载整包前被拒绝。本地 ZIP 校验 ID 格式与内置冲突，不验证发布者或仓库归属。

指定目标和检查更新还校验安装时记录的数字仓库 ID。仅大小写变化不影响绑定。改名、转移造成全名不符，或同名重建导致数字 ID 变化，均停止原更新流程。没有仓库别名或自动修改插件 ID 的路径。

仓库根目录交付一个可用插件。GitHub 入口接受 `https://github.com/owner/repo`，允许末尾斜线或 `.git`。只取 GitHub 指定的最新正式 Release。标签必须为 `v` 加完整清单版本，轻量和附注标签均解析到实际提交。仓库信息与最新正式 Release 并行读取。每次预检均复核仓库身份和标签指向。指定插件更新时，若本进程已为该安装核验过同一提交的清单，则复用这份清单，否则按提交读取。通过校验后直接从 `https://codeload.github.com/<owner>/<repo>/legacy.zip/<commit>` 下载该提交的快照，拒绝重定向。解压后再比对包内清单。不下载 Release 附件，不回退到默认分支，不执行安装脚本。单独推送提交或标签不会发行新版本。

`version` 和可选 `minHostVersion` 使用 SemVer 2.0。宿主兼容版本为 `0.1.0`。数字段按数值比较，预发布版低于同主次修订号的正式版，构建元数据不参与优先级。GitHub 排除草稿和预发布，清单也必须声明正式版。本地 ZIP 可用于开发预发布版本。ZIP 根目录直接有清单或仅有一层统一的外包装目录。最多 4,096 个条目、64 MiB 压缩、256 MiB 解压、256 KiB 清单。拒绝加密、符号链接、特殊文件、冲突路径和无效校验值。

## 确认与覆盖

[管理接口](server.md)先静态预检再发布。最多两个并行获取或等待确认的包。服务端保留原文件和一次性凭证 10 分钟，取消、过期、关闭和异常均回收。预检核对声明、技能和随包预设，确认后才做运行时校验。发布不重新下载。同 ID 从 GitHub 切换到本地 ZIP、从 ZIP 切回 GitHub，或同名重建后绑定新的数字仓库 ID，都须通过「安装插件」确认换源。指定目标不能换源。更高版本升级，同级重装，更低版本降级。所有叠加影响均须展示。

相同 ID 共享原私有数据。确认与提交之间若已装插件、启停、随包预设版本或引用范围变化，重新预检。只更新缓存不会使确认失效。插件和随包预设共用短事务。旧实例退出前仍持有其文件。作者应考虑并行的新旧任务可能使用同一私有存储。

## 卸载与历史数据

用户可以直接卸载 GitHub 和本地插件，包括已停用或加载失败的项。服务端禁止卸载内置插件。管理端以本次安装的标识复核目标，同 ID、同版本覆盖也会产生新标识。卸载不执行插件代码。

| 操作 | 安装包与能力 | 设置与私有数据 |
| --- | --- | --- |
| 停用 | 保留安装，新任务不使用 | 保留 |
| 卸载 | 注销、软删除安装记录并清除更新缓存，最后一个使用者退出后释放文件 | 默认保留 |
| 卸载并删除数据 | 同普通卸载。仍有任务或回调占用时整项拒绝 | 在软删除安装记录的同一事务内按完整 ID 清除所有作用域 |

普通卸载不主动停止或重试已开始的任务。删除数据前同步检查同一来源全部尚存的登记实例，包括已停用、被替换或已退出登记的版本，以及已排队的完成回调。运行时只报告占用，插件模块控制卸载。文件移到独立目录后再提交。提交前失败恢复文件，提交后清理失败单独记录。管理订阅更新可升级数，同时通知会话重新准备 UI。卸载不写预设、历史会话、消息或 RunData。

卸载在 `plugins` 保留 ID、版本及来源，将 `deleted` 置为 1、`enabled` 置为 0。两种卸载都保留该记录。列表、启停、检查缓存和运行时只处理 `deleted = 0` 的记录。已删除记录不参与版本和来源比较，重新安装时只显示待安装版本，成功后覆盖原记录并将 `deleted` 重置为 0。

再次安装同 ID 插件使用普通安装确认，默认启用，已有预设例外继续生效。插件 ID 不证明作者身份。任何渠道只要发现保留的私有数据都在预检中提示。旧任务仍有可能继续写入。新旧插件版本的数据兼容由插件作者负责。即使清除私有数据，原会话中的轮次数据仍遵循已有访问规则。

## 启动检查与缓存

内置同步和已装包校验在本地完成。服务就绪后检查缓存已满 24 小时或没有成功缓存的 GitHub 项，包括来源绑定有效但停用或加载失败的项。每次最多同时检查两个插件，单项失败时继续检查其他插件。旧安装记录的 GitHub 仓库信息无效或与插件 ID 不一致时，标记加载失败，保留卸载操作。此类记录不执行代码、不使用旧缓存、不联网检查，也不自动改写。检查只读取发行元数据与根清单。发行说明最多保留 16,384 个 UTF-16 码元，截断后追加省略号，界面按纯文本展示。无定时轮询，不因打开、刷新管理页或恢复窗口而检查。遇到限流时停止调度，取消本批其他在途检查，不影响手动预检。离线、失败保留上次成功时间和结果，关服取消在途检查。

`plugins.source` 是来源标识。`metadata` 由平台维护，内置和本地为 `{}`，GitHub 保存 `repositoryId`、`repository`、`commit`。仅成功检查替换 `metadata.update` 的版本、提交、毫秒时间、说明和兼容信息。启停只写 `enabled`。发布成功清空上次检查结果。迟到结果须复核原安装。相同提交不提示更新，提交变化且版本提高并兼容时计入更新数。不同提交但版本未提高时提示发行异常。主机或协议不兼容、仓库身份或插件 ID 不符时拒绝目标升级。
