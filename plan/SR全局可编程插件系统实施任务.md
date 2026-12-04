# SR 全局可编程插件系统实施任务

配套[技术方案、插件生命周期与 SDK 契约](SR全局可编程插件系统技术方案.md)。首期只交付官方行动建议插件，以小饭馆的叙事 submit、regenerate、stop 入口验收。多插件场景使用测试夹具。状态更新、VN、官方组件包迁移、Agent 接入、输出订阅的 body 正则和手动调整插件顺序均列入后续范围。

| 任务 | 依赖 | 实施内容 | 完成条件 |
| --- | --- | --- | --- |
| T1 契约与基线 | 无 | 定义清单的 main、presetNodes、ui 及后端入口默认导出的 context:afterRender 和 run:afterGenerate。handle 可同步返回或返回 Promise。以 SRPluginHooks 定义入口，以 SRPluginApi 定义按调用注入的 SRApi（kv、runData、events）。定义完整标签名精确匹配和原始 payload、只读 ctx、文本 edits、扁平标签、Run 草稿及插件事件信封。基线为 v5 预设、v26 数据库和世界卡 0.5 | 从真实发送、重做和停止入口固定相同 runId、不同执行身份及旧档读取样本 |
| T2 节点与管理页面 | T1、T9 | 新增 kind=plugin 和默认位置，按 plugin:<publisher>/<name>/<nodeId> 保存和引用节点，保留作者排序、角色及 prompt。插件详情展示启动注册表中的 Hook 名；详情按需从 ui/setting/ 解析 ui.setting 并挂载隔离 iframe，通过 usePluginState 返回的 [value, setValue] 绑定插件 KV | 纯 UI 包的详情可正常打开。停用时仍可配置；验证缺省入口及关闭详情时的端口回收 |
| T3 按次隔离执行 | T1 | 每次 Run 尝试按完整 pluginId 的 UTF-8 字节升序冻结监听器。启用时只登记描述。命中 Hook 时启动一个 Node Worker，在全新 QuickJS 中加载包并注入 SRApi，完成即释放。实现超时、内存与全局并发上限以及受限 RPC | 无监听器时零 Worker、零插件上下文复制。连续两次调用的顶层计数均从零开始。取消排队或运行中的 A 不影响会话 B。校验停止、异常和超时释放名额，KV、Run 数据和事件均按绑定身份访问 |
| T4 上下文文本编辑 | T2、T3、T9 | 宿主按预设顺序交付本次渲染的只读节点；只有 edits 中指定消息的 content 可变 | 未参与渲染的节点不投递；无输入时 run.input 为 null，存在时保留 input.text。返回整 ctx、增删重排、越界、重复目标、改角色或 runId 时整批丢弃。允许空文本且本候选下标不漂移 |
| T5 正文分流与终态匹配 | T1、T3 | 实现保留块分流，流中只投影正文，成功生成后按权威快照统一匹配，交给每个输出监听器一次 | 流式 SSE、最终 SSE 快照和入库正文采用同一规则，覆盖单字符分片、同一分片闭块后恢复正文、未知块、中断、仅插件数据、终帧修正 |
| T6 行动建议服务端 | T4、T5、T9、T10 | 提供行动建议预设节点。输出 Hook 按 sr_ext_actions 订阅，逐块解析 payload，过滤后直接发送 actions.ready 并返回本轮建议。上下文 Hook 按历史助手消息的 runId 读回建议 | 无有效建议时直接返回 void。建议数据与助手正文、Run 结果同事务提交。重做清除旧数据，新尝试无建议时保持空 |
| T7 小饭馆行动建议组件 | T6 | 从行动建议插件公开导入 ActionList，在现有 WorldStory 下方同级放置一个实例。组件订阅 `plugin:sillyrealms/action-suggestions`，按执行身份与 data.name 筛选 actions.ready | run.created 清空，收到当前执行的建议显示按钮，空态无占位。点击建议填写输入草稿，忽略旧执行的迟到事件 |
| T8 发行、运营与性能 | T4–T7、T9–T11 | 各端随应用打包行动建议插件并验证；发布 SDK、运行文档和 AGENTS.md；演练备份回退 | 独立报告 Linux、桌面实包和 Android 真机，记录真实会话的首段可见时间、Hook 耗时和峰值内存 |
| T9 内置插件加载与注册 | T1、T3 | Server 启动时从发行资源读取清单列出的包，校验入口、包内 JS 依赖、Hook 与 UI 组件导出，生成内存注册表 | 小饭馆直接使用随应用提供的行动建议插件。未知 Hook、无效 handle、重复标签、带 body 的订阅项、缺失或越界依赖均报告具体错误。重启重建描述，保留工作区设置，Run 期间复用注册表 |
| T10 两类业务数据与结算 | T3、T9 | 建 plugin_kv、plugin_run_data；宿主在 Run 重置事务内按 run_id 清除所有插件结果，提交后沿用新执行事件使组件缓存失效；Run 删除走外键级联 | 验证四张表中仅 plugins 存软件版本，Run 结果按 data_version 解码、详情与 Hook 读写同一插件 KV、JSON 值类型往返、Run 级联、会话删除清理、应用重启保留 KV 与历史轮次数据、同一 Run 重做失败/取消、迟到旧回包、显式 JSON null、跨会话拒读，事务失败无提交事件 |
| T11 逐插件执行审计 | T2、T4、T5、T10 | 在 plugins.settings_json 按键管理 hookAuditEnabled。开启时，宿主在 Hook 执行结果确定后，向独立日志写入器投递一次。管理页提供审计开关和按插件清除日志的操作 | 默认关闭时跳过摘要收集。每次调用最多一行，hook_result 表示 Hook 执行结果，metrics_json 保存耗时等指标。日志失败或缓冲满时主流程继续。重做提交后由日志写入器独立清理旧执行的日志，尾删 Run 级联清理 |
| 后续：清理插件数据 | T9–T11 | 按完整插件 ID 提供独立清理入口，展示 KV、Run 结果和审计的影响范围 | 相同 publisher 的两个插件使用相同键名也可独立清除。覆盖清理时在途写入、会话缓存失效、部分失败后重试；用户正文和世界状态保留 |

## 小饭馆验收样本

- **渲染。** 宿主候选有六个节点，行动建议选择 context。历史 m3 属于 r1，用户 m4 属于本轮 r2。Hook 收到本次渲染的六个节点，仍可通过 run.input.text 读到 m4 原文；通过 SRApi.runData.get("r1") 取历史建议，仅回传下标 2 的新文本。第二个插件看到新值，指定未交付节点的 edits 整批丢弃。强制触发多轮滑窗试算或滚动摘要，断言每次构建只执行一次该监听器，编辑随所属历史保留或裁掉。
- **流式。** 投喂 `店主把面端上桌。<sr_ext_actions>["尝一口"]</sr_ext_actions>窗外的雨停了。<sr_ext_actions>["问价钱"]</sr_ext_actions>客人起身。`。公开文本严格等于「店主把面端上桌。窗外的雨停了。客人起身。」。在模型终态前收到两块之间及第二个闭标签之后的正文，输出 Hook 调用次数为零。终态按权威原文交付两个 payload，建议按出现顺序排列。将第一块换成非法 JSON 时仍得到第二块的「问价钱」。替换成未知合法块、错闭标签、未闭块、半前缀停机及供应商改写最终快照，分别核对 UI、Hook 入参、最终 SSE 快照与存档。
- **重做。** 首次提交 r2 建议后，重做保持 r2、预留新助手 ID。宿主在重置事务中清除 r2 的全部旧插件结果，包括当前注册表中缺失的插件行。提交后使 UI 失效，审计切换到新执行，独立清理旧日志。重置回滚时保留旧执行及其数据。无需插件清理回调，其他 Run 和配置 KV 保留。新尝试停止、提交失败或未返回 data 时不复活旧行。后端按相同 runId 重查正式数据；ActionList 直接消费本轮事件，并忽略上一执行迟到的建议。
- **事件发送。** 两个会话并发调用同一插件，分别从两种 Hook 发送 actions.ready，核对外层 event 等于 `plugin:sillyrealms/action-suggestions`、data.name 等于 `actions.ready`，以及宿主身份、timestamp、payload 和会话隔离。无订阅者可成功。停止、超时、Hook 返回后拒绝迟到发送，非法名称、不可序列化载荷及超限调用被拒。断线重连不回放进度。重做后丢弃旧 assistantEntryId 的 UI 更新。Run 结算回滚时，已投递的自定义进度可见，宿主不发提交事件。
- **舞台订阅。** 让行动建议插件发送两个不同业务名，另一个测试插件发送同名事件。精确订阅只收到行动建议插件的两条事件，ActionList 仅处理 data.name 为 actions.ready 的一条。`plugin:*` 收到两个插件的事件，回调的 event 均带实际 pluginId。单次订阅同时命中精确和通配模式只回调一次，取消后停止接收。原生 run.delta 和 plugin.runData.committed 沿用精确订阅，局部通配和畸形插件模式在注册时拒绝。
- **单次回调。** 同一插件只注册一份定义。每个导出的 Hook 绑定一个 handle。把多个标签折入一次输出调用，验证只订阅一种 Hook、同时订阅两种、压缩、停止、同一 Run 重新生成及审计关闭时的计数。
- **启动注册与展示。** 从 main 默认导出读取 Hook 名和匹配规则，校验过程中不调用业务 handle。详情与调度读取同一份注册描述。纯 UI 或预设包可省略 main。
- **管理页面。** 从桌面侧栏和手机抽屉打开「插件」，查看本次发行的插件及详情。覆盖窄屏返回、装载错误提示、setting 失败时的宿主操作，以及官方插件的启用标识。
- **世界卡强依赖。** 旧卡省略 data.required_plugins 仍可使用。小饭馆直接导入官方 ActionList，管理端和服务端都不允许关闭官方插件。第三方依赖随卡导入导出；打开世界卡时列出缺失或停用的依赖，依赖可用后可进入舞台。
- **预设与会话。** 从预设节点的来源跳转到插件详情，用第三方插件分别操作「启用此提示词」和「启用插件」，验证对 prompt 与 Hook 的影响。两包各声明 actions 时可以分别添加，同包重名时拒绝注册；同一预设重复添加同一完整 ID 时拒绝。保留同 ID 的作者配置，节点改 ID 或来源缺失时，原记录保留并显示来源缺失。小饭馆在 ReadingPane 中依次放置 WorldStory 和唯一的 ActionList，两者同级。
- **行动建议交互。** 进入小饭馆时按钮区无 DOM 占位，组件仍持续订阅。发送或重做收到 run.created 后立即清空；当前执行的 actions.ready 到达即显示可点击建议，无需查询数据库。没有有效建议时输出 Hook 直接返回 void，不发事件、不写插件结果、不因空草稿创建助手条目。组件若收到显式空数组，仍可清空按钮。正常完成保留建议，停止清空，迟到的旧事件无效。点击只填写输入草稿。刷新或断线后不恢复旧按钮。验收同时确认历史消息内没有重复按钮，空态没有额外间距。
- **详情配置。** 使用一个已登记且停用的第三方示例插件。详情入口 ui/setting/Setting.tsx 相对导入私有 SettingsForm.tsx，表单通过同一详情配置桥读写。打开详情，缺失键显示默认值 3，数据库无新增行；选择 5，同页绑定该键的控件同时更新。保存成功后重新打开及启用插件，详情与服务端 Hook 都读到 5。初读或保存期间均可连续编辑；旧响应不得覆盖新输入。读写失败由宿主右下角通知提示。保存失败时保留更新的待保存值，否则回到最近确认值或默认值。显式恢复默认值后重新打开仍读到该值。对 false、0、空字符串和 JSON null 验证原值往返。
- **开关和归属。** 默认关闭两个插件的审计，运行一轮验证审计表零行且未构造差异。只打开行动建议，验证仅该插件的监听器有记录。派发后关闭开关，本次完成时仍可追加一条日志，后续调用零新增。同 publisher 的另一插件、setting、世界组件均不能读写审计记录或开关。重启保留选择，按插件 ID 清除时保留其他插件的日志。
- **上下文审计。** 将两个测试插件逆序注册，断言仍按完整 pluginId 升序依次改写 m3，验证第二个 before 等于第一个 after，实际交付但未修改的节点仅出现 ID。测试无改动、空文本替换、整批非法编辑、压缩裁掉 m3；直接核对数据库中记录的执行结果和压缩前的修改明细。
- **输出与日志故障。** 覆盖正常返回、抛错、超时、取消和重复回包。核对 hook_result、错误码及 metrics_json.durationMs。Hook 尚未返回时表中无行，宿主接受草稿后即使 Run 回滚也保留实际调用结果。模拟审计设置读取、摘要构造、序列化、缓冲投递、写库和诊断输出失败，检查 Hook 仍按原顺序执行，正文、插件数据和 Run 结果与关闭审计时一致。中途退出后启动正常，允许漏记。延迟写入与手动清除、重做和尾删交错时，迟到的旧日志不能作为当前执行的新行写入。
- **后端禁网。** 在启动注册检查和两个 Hook 的实际 QuickJS 环境中验证无网络桥，插件直连公网、私网、回环、DNS 与直接套接字均被隔离。验证受信宿主模型请求和既有本地 RPC 仍可用。Linux、桌面、Android 各自记录验证结果。
- **详情端口。** 绕过 React Hook 向端口发送请求，合法单键写入只落在绑定的 pluginId。验证伪造 pluginId 无法跨域、未注册操作被拒、直接请求管理 HTTP 无管理身份、直接联网受限，关闭详情后旧端口写入无效。未声明 setting 的包仍可打开宿主详情。
- **世界卡导入。** 从舞台和作者预览分别导入 `sillyrealms/action-suggestions/ActionList`，验证使用各自的 SDK。导入同包未导出的 Setting 或直接引用 TSX 路径均失败。当管理页与公开组件相对导入同一个子组件时，世界卡调用 usePluginState 报缺少详情页环境，拿不到 KV 端口。用第三方示例包验证停用后，再次导入不能命中旧缓存。启动校验覆盖根目录及嵌套路径、缺失默认导出、不同子目录的同名公开组件和越界依赖。从 ui/components/ 加载 ActionList 时递归加载 items/ActionItem.tsx 及其依赖；世界卡直接导入未声明的 ActionItem 或 SettingsForm 时报告未导出。缺失私有依赖时指出导入链。

## 计划变更文件树

```text
packages/
├── sr-plugin-sdk/src/{manifest,hooks,bridge}.ts                   [新增] 包和 RPC 公共协议
├── sr-plugin-sdk/src/react/usePluginState.ts                     [新增] 详情配置 Hook、挂载内共享状态与异步读写
├── sr-sdk/src/{preset-nodes,stage-contract}.ts                   [修改] 插件节点、组件 Run 数据及插件事件类型
├── sr-sdk/src/stage/runtime.ts                                   [修改] 精确及整字段通配订阅、单订阅去重
└── sr-ui-compiler/src/                                           [修改] 按插件 ID、版本摘要与公开名解析模块
apps/server/src/
├── infrastructure/plugin-runtime/                                [新增] 一次性 Worker、QuickJS 限额及 SRApi RPC
├── infrastructure/{database,initial-data}/                       [修改] 四张插件表、精确 schema 校验、迁移和预置包
├── modules/plugins/{manifest,registry,storage,audit}.ts                 [新增] 元数据、注册描述、业务存储、逐插件审计开关和审计行
├── usecases/plugins/{load,activation}.ts             [新增] 从发行清单加载、注册与启停
├── usecases/plugins/events.ts                                    [新增] 绑定发送身份和会话，包装并投递自定义事件
├── usecases/plugins/clear-data.ts                                [后续新增] 按插件清理所选数据库记录
├── modules/worlds/                                               [修改] 卡内第三方依赖声明的解析、存储与导出
├── modules/{presets,plugins,sessions}/                     [修改/新增] 预设转换、KV、Run 记录和结算
├── usecases/context/{prepare,diagnostics}.ts、stages/{capture,history,render}/    [修改] 恢复、单次渲染、预算收据
├── usecases/context/stages/{render,assemble}/ [修改] 渲染后 Hook 与最终组装
├── usecases/narrative/{model-call,execute,start,events,regenerate}.ts        [修改] 流式分流、输出冻结、停止、结算与重做时的事务清理
├── usecases/narrative/output-hooks.ts                            [新增] 终态按标签路由、完整块载荷交付与 Hook 派发
├── usecases/narrative/stream-splitter{,.test}.ts                 [新增] 增量和快照分流、标签边界与分片测试
└── routes/                                                       [修改] 插件数据与管理接口、审计开关与日志清除
data/initial/{manifest.json,plugins/,presets/}                     [修改/新增] 行动建议插件、节点及默认预设
data/initial/worlds/                                              [修改] 小饭馆舞台布局及对应发行包
apps/web/src/app/{App,AppShell}.tsx                               [修改] 插件页路由与导航
apps/web/src/features/worlds/                                     [修改] 打开世界卡时提示缺失或停用的强依赖
apps/web/src/features/plugins/                                    [新增] 插件列表、详情、审计开关、隔离配置区
apps/web/src/{features/presets,stage-host}/                       [修改] 预设编辑、组件及状态反馈
apps/{desktop,android}/、scripts/、deploy/                         [修改] 可信宿主打包和启动
docs/{sdk,reference,runtime}/、AGENTS.md                           [修改] 实施后交付的开发与维护文档
```

验证优先复用现有函数测试、typecheck 和 lint；迁移测试使用临时数据根。发行验证以各平台实际应用发行包为准。文档示例验证、运行时代码验证与实机验收分别记录。
