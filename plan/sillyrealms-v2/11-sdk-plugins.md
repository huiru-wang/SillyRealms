# 11　SDK 与插件体系

[总览](README.md) · [实施任务](11-tasks.md) · [下一阶段](12-sr-agents.md)

**前置**　10 已在真实 Web 中验证 Host 和 Stage。将已稳定的能力整理到 `packages/sdk`。SDK 声明接口和 Hook，Web Host 实例化能力并持有连接。Server 只依赖公开协议与服务端贡献，不导入客户端 SDK。用小型测试插件验证，不提前实现创作插件。

## 一、最小装配

一个插件包有稳定 id、版本、配置和实际提供的文件。按需提供 Agent Definition、模板节点、Provider、Tool、组件、命令、事件监听和资源。Server 只装配服务端实现与客户端声明，Host 加载本地组件与命令。首版提供安装、列出、卸载。涉及世界会话的贡献仍按 Session 启停。已受理运行固定所用版本和内容摘要。启用插件不自动选择其 Agent、不向 Prompt 悄悄插节点或工具。卸载前提示仍有引用的定义，缺失引用的新 Run 在出网前失败。

**插件可以先于世界卡使用。** 同一个包可同时提供主站页面入口和 Stage 组件。主站入口由 Host 按插件 ID 与页面本地名定位，发现入口不要求已有 Session，也不会自动启用该插件的 Stage 组件。本阶段用测试声明验证入口的发现和挂载生命周期，暂不提供创作页面。

- 独立页面可选插件提供的普通定义，用 06 的通用 Thread 请求运行。Server 根据已安装的贡献和本次选定的定义装配所需 Provider 与工具。没有 World 绑定时不提供 world、state 等世界变量，也不触发 World 自动任务。缺少必需来源时返回明确错误，不能借用当前 Stage 的环境。
- Stage 组件沿用 09 的 Session 绑定和启用配置。独立页面需要某次试跑信息时，业务工具显式定位目标 Session、Thread 或 Run。两条历史不会自动合并。任何额外业务关联由对应业务维护，不在平台增加通用归属表。

| 贡献 | 注册、使用及冲突语义 |
| --- | --- |
| 定义与节点 | 内置、用户和插件使用相同类型。编辑定义时可选择可复用节点。保存引用与位置，应用按具体修订展开成 03 普通节点，Runtime 只见有效定义 |
| 变量 | World 占用 world、user、state、resources 等顶层变量，插件聚合 Provider 只贡献 plugins。按插件 ID 组织子对象，带点的完整 ID 使用方括号访问。跨来源 EJS 一次渲染 |
| 工具 | 稳定标识由贡献者 ID 与本地名组成。按定义引用绑定，模型侧短名经 04 映射。使用同一个 RunScope |
| 资源 | 区分 World、卡内和插件来源，引用固定版本与相对路径。可给 UI 使用，可作为目录变量，也可经 Tool 主动读取。无资源文件的代码动效同样成立 |
| 组件与命令 | Stage 组件挂到唯一 Stage 的具名位置。命令使用完整 ID。不同插件允许同名本地命令，同插件同名直接报错。短名冲突要求用完整名，不能覆盖 |
| 事件 | 多个监听器可以订阅同一个事实。每个监听器按自己的来源条件与幂等键处理，不依赖注册先后。不开放改变 Runtime 流程的拦截 Hook |

持久化只需插件安装目录与 Session 启用配置。业务变量和结果优先使用来源 Run 的 data 字段。首版不做插件市场、热更新框架、全局 Hook 注入、独立技能引擎或任意插件间 RPC。技能由目录变量、指导文本、资源和工具组成，需要时才读取正文。

## 二、公开能力契约

```ts
interface SRCapabilities {
  agent: {
    run(input: RunInput): Promise<Receipt>
    cancel(runId: string): Promise<RunStatus>
    getRun(runId: string): Promise<RunView>
    history(query: HistoryQuery): Promise<HistoryPage>
  }
  world?: {
    getDefinition(): Promise<WorldDefinition>
    getCharacter(id: string): Promise<Character>
    getLorebook(id: string): Promise<Lorebook>
    getState(sourceRunId?: string): Promise<JsonValue>
    resource(ref: ResourceRef): Promise<ResourceView>
  }
  session?: SessionAPI
  thread: ThreadAPI
  commands: CommandAPI
  events: EventAPI
}
```

上面的 `agent.run` 是 Host 的受理接口，调用 06 的 POST，返回回执。Server 内部唯一的 `agentRuntime.run` 仍返回终态 Promise。命令需要等待结果时，由 Host 按 runId 从流或查询取得终态，不再次提交。Stage 组件携带绑定的 sessionId 与目标 threadId。独立页面用 06 的通用请求，显式选择 Agent 和 Model Config，使用自己的 Thread。未绑定 Session 时不提供 world、session 能力，相关 Hook 返回未绑定状态。异步回调固定发起时的来源，切换页面或 Thread 后不能偷偷改目标。

| 需要什么 | API / Hook 建议 | 数据来源 |
| --- | --- | --- |
| 当前会话、User、Thread、插件开关 | session.current、thread.list/select、useSession、useUser、useThread | 会话及线程快照 |
| 对话与运行 | agent.history/run/getRun/cancel、useHistory、useActiveRun、useRun | Agent 事实和 SSE |
| 跟随数据 | (await agent.getRun(runId)).data、useRun(runId) 读取 data，变更走业务命令 | 02 的 Run JSON 字段，data.changed 后更新或重新查询 |
| 世界卡内容 | world.getDefinition/getCharacter/getLorebook/resource、useWorld、useCharacter、useLorebook、useResource | 固定的世界版本，列表及资源按需请求 |
| 世界状态 | world.getState、useWorldState | 当前分支已确认状态及处理结果，私聊读指定来源 |
| 命令与观察 | commands.execute(fullId, args)、events.subscribe、useCommands、useRunEvent | 当前绑定的贡献与事件流，卸载只释放自身订阅 |

Hook 是 Host 数据的订阅读取方式。初次缺数据时同键只请求一次，后续由合并后的快照驱动。组件和命令都使用 `SRCapabilities`，不要求命令依赖 UI 组件挂载才能执行。插件可在自己的包里组合本地 Hook，不注入全局 API 名称。跨插件优先用具名命令、数据或事件。首版无需再做通用插件 API 市场。

## 三、一个最小测试插件怎样贯穿全栈

测试包 `example.notes` 提供一个普通 Agent 定义、一个模板节点、一项公开变量、一个查询工具、一个组件、一个命令和一份只读资源。它既能在独立 Thread 中工作，又能在启用它的 Session 中显示。另一个测试包 `example.other` 也声明本地命令 insert 和工具 lookup。

| 动作 | 由谁解析 | 应得到的结果 |
| --- | --- | --- |
| 发现与安装 | Server 的插件目录 | 校验 ID、修订、声明和资源，先检查全部条目再公开，失败无半安装记录 |
| 选择定义 | 应用层 | 引用按修订展开为普通节点，保留节点来源。未显式选择时不改变 Agent、Prompt 和工具 |
| 调用工具 | 04 绑定适配器 | 两个 lookup 通过完整 ID 区分。冲突的短名不可静默覆盖。禁用后旧 Run 仍能按原映射复盘 |
| 挂载组件 | Host | 取得本次绑定的 SRCapabilities，Hook 和命令复用读取，组件不持有第二条 SSE |
| 命令执行 | Host 解析完整 ID | `example.notes.insert` 只向目标草稿插入文字。无明确发送意图时不产生新 Run。跨插件短名冲突给出候选 |
| 卸载与切换 | Server 固定在途贡献，Host 解除回调 | 释放监听、计时器和资源，拒绝旧代次回写。配置缺失只影响依赖它的新动作 |

### 3.1 数据和展示的归属

插件配置随安装或 Session 启用配置保存。临时 UI 状态由 Host 按插件与绑定持有，Run 的业务结果按来源写入 data.plugins。三者不能互为隐式覆盖。组件读取已绑定的公开数据，不可通过 Hook 自行向 Prompt 写入内容。对插件配置更新进行版本检查，错误时保留上一份有效值。

世界卡作者组件使用卡内资源和约定的 Agent、World 数据投影。展示声明、图片、音频和样式必须根据固定修订解析。静态资源不存在时局部提示，禁止在另一个来源下搜索同名文件。自定义呈现失败时保留平台提供的停止、退出和原生阅读入口。

### 3.2 执行环境与范围

本阶段先用随工程构建的测试插件和明确登记的服务端函数验证贡献。客户端展示代码不能直接持有服务端凭据或原始数据库对象。任意外部可执行包的运行边界尚待确认，需验证资源定位、配置校验、异常隔离、卸载后无残留及宿主不可用时的降级。未满足前不得以测试插件成功宣称可运行任意来源代码。这里不引入账号、授权系统、插件市场或远程插件间调用协议。

### 3.3 SDK 验收

独立页面未绑定 Session 时，Agent API 可运行，World Hook 产生未绑定状态。进入 S1 后只向该页面所需组件提供 S1 的能力。通过 Hook 读取一次、组件命令再读一次，验证查询合并，更新后两者看到同一版本。将 S1 切到 S2，故意延迟 S1 的命令返回，确认不会写入 S2。测试包通过 SDK 公共入口编译，不能依赖 Web 内部路径。

## 四、实施与验证

从 v2 执行 `pnpm dev`，以同一套 Host 验证主站独立 Agent、Stage 组件、具名命令和插件资源。页面通过 SDK 能力访问模型，不能自建 SSE 或直接调用 Pi。模拟器与真实页面必须共享公开契约。禁用或卸载时解除后续挂载与监听，保留已受理执行的版本。失败时停用对应贡献并恢复内置对话视图。

```text
新增  /packages/sdk/{src/,package.json,tsconfig.json}          SRCapabilities、Hook、命令和插件声明
新增  src/plugins/{catalog,resolve,resources,commands}.ts       服务端目录、装配和资源
新增  src/app/plugin-http.ts、test/product/plugins.test.ts    管理路由与贡献隔离
新增  /tests/host/capabilities.test.ts、/tests/fixtures/plugin/  模拟器与最小示例
新增  /docs/runtime/agent-server-plugins.md、/docs/web/sdk.md    服务端和 SDK 契约
修改  /apps/web/src/{host,stage}/、/packages/protocol/src/      SDK 绑定、挂载、公开声明
修改  src/app/server.ts、/package.json、/pnpm-lock.yaml          注册服务端贡献和工作区依赖
删除  无
```

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 涉及，安装目录 | 涉及 | 涉及，SDK 与插件 | 涉及，新增内部 SDK 包 | 涉及，组件与资源边界 | 不涉及旧 SDK |
