# state.run v4 实施任务与验收

对应[技术方案](design.md)，代码基线 `0a4393ee`。已完成的部分用勾选标记，其余为拟实施工作。先确认[待确认项](design.md#8-兼容恢复与待确认项)，再按选择执行。已解决的[舞台问题](../stage/plugin-compatibility.md)不再列为前置改造。

## 本次复核证据

- 已实施插件 context 私有 RunData。见 [QuickJS 集成测试](../../tests/provider-run-data.test.ts)和 [Threads 测试](../../apps/server/src/platform/threads/run-data.test.ts)。在本地临时数据库和脚本模型下验证受理前后可见性、版本冲突、删除、合法空返回、失败隔离、事务回滚、受理前取消、历史窗口、来源隔离和临时只读。`pnpm exec vitest run apps/server/src tests/*.test.ts` 共 41 个文件、214 项通过，含本次新增的 5 项。`pnpm typecheck` 与 `pnpm lint` 通过。

- 在内存执行[四种类型的加载示例](design.md#四种类型的加载与-yaml-示例)，用现有单字段校验和 js-yaml 核对实际输出。四个根的序列化结果与文档 YAML 逐字相同。反序列化验证前导零、布尔值、数字零、空字符串、JSON null、嵌套数组和多行文本保留。另验证缺根报错和空定义跳过。本例 YAML 为 862 字节，紧凑 JSON 为 867 字节，均按 UTF-8 计算，不代表 Token 节省。运行 `node_modules/.bin/vitest run apps/server/src/infra/templates/runtime.test.ts apps/server/src/platform/agent/execute.test.ts apps/server/src/world-provider/provider.test.ts`，3 个文件共 43 项通过，与下列基线套件有重叠。
- 仓库根执行 `node_modules/.bin/vitest run apps/server/src/platform/agent/execute.test.ts apps/server/src/platform/trace/recorder.test.ts apps/server/src/platform/session-runtime/ui-selection.test.ts apps/server/src/world-provider/provider.test.ts`，4 个文件共 37 项通过。覆盖当前 complete 单次调用及禁用重试、execute 可压缩历史、主执行结束后异步节点更新、选择合并和已有 World Provider 行为。
- 用 esbuild 在内存加载现有源码验证提案样例。`uiSchema` 接受内置 `$WorldRunState` 和 `floating`，作者组件 ID 禁用 `$`，作者贡献 ID 可与拟用 ID 重名。`mergeUI` 首次默认开启、关闭后再合并仍关闭。`parseCommand` 能匹配 `/更新状态`，注销后命令消失。`validateStateSchema` 仍拒绝 `run`。
- 使用[两套 prompt](design.md#2-世界卡与模型输入)和现有 Agent 脚本模型在内存验证。仅 world 或 world 排在最后时，状态和原文为最后两条独立 user 消息，续调复用原前缀，受理仅持久化本轮资料和原输入。反例 `[world, other]` 中另一来源的贡献夹在两条消息之间。Pi 的 OpenAI Completions、OpenAI Responses、Google 三个本地转换函数均保留两条相邻 user 记录，未验证服务商接收后的处理。用 v4 消息示例分别拼接无工具首请求和有工具末次续调，断言既有消息前缀及工具声明逐项相同，末尾只有最终助手回复和一条新增 user，未新增 system。核对示例中卡片、起始值、RunData、查询、字段投影和库存补丁相互一致。将上述两组消息分别送入三个 Pi 本地转换函数，六组转换后的原消息前缀逐项相同。未验证完整 HTTP 载荷、服务商计费或真实缓存命中。
- 在内存运行[次数限制示例](after-run.md#次数限制具体放在哪里)。一次自动触发和 100 个重叠手动调用只调用一次模拟发送函数并提交一次空结果。重复分派、并发调用同一端口、超时后再次调用、成功后清空在途表重读完成标记、失败后手动重试均符合示例预期。持久化与网络均使用替身。
- 以上验证了插件接口、当前契约和方案示例。没有实施 World 快照、完成回调或组件，也未据此推断浏览器挂载、计费、模型缓存和原生包表现。以下各项需在实施后另验。

## 执行顺序

```mermaid
flowchart LR
    T1[契约与样例] --> T2[RunData 分页]
    T2 --> T3[受理初始化]
    T3 --> T4[World 状态]
    T4 --> T5[临时上下文]
    T4 --> T6[SDK 与插件绑定]
    T5 --> T7[独立分析与命令]
    T6 --> T7
    T7 --> T8[授权与完成回调]
    T8 --> T9[跨端与成本验收]
```

### T1　锁定卡片协议与行为样例

- [ ] 按 D1–D6 记录是否开放 afterRun、额外推理授权、每来源调用上限和手动重试范围、卡片版本、自定义预设顺序、原请求不可用时的处理。未确认前只用测试夹具表达目标。
- [ ] 建立 stallId、money、marketClosed、bag.items[].count、带姓名的规则、false、null、0 的合法样例，以及跨根规则、空规则、非法索引、重复 ID、范围错误样例。用现有两张发行卡做无 run 回归。不改发行卡内容。
- [ ] 编写前后端类型和守卫。固定目标形式、字段响应、并发冲突、分析状态和来源授权。保证旧 global/session API 和事件仍能通过旧场景。

**通过条件**　同一套字段样例在世界卡校验、详情页和模型投影中含义一致。老卡零额外模型请求，世界介绍页仍仅允许 global。

### T2　提供有范围限制的 RunData 游标查询

- [x] Threads 在绑定的历史窗口按 key 倒序分页，默认 32 条、最多 100 条。验证跨来源、跨 key、跨窗口、后插入轮次、删除锚点和历史值更新。
- [ ] 前端提供 `POST /sessions/:id/threads/:threadId/runs/data/page`，沿用绑定身份，明确页大小上限、无结果、整页尾游标和非法游标错误。保留单条操作，不添加 latest。
- [ ] 服务端按绑定历史上界读，前端首屏固定上界。游标与来源、目标和 key 绑定。非本次数据、伪造会话、跨 Thread、跨 key、过期窗口、删除锚点及无权限调用均有测试。
- [ ] 验证 1、100、10000 轮，密集键与仅开局有值的稀疏键。记录查询计划、扫描行数或等价探测次数、返回字节、耗时。未授权额外 DDL 前保持表结构。

**通过条件**　翻页时插入新轮无串页，修改旧轮不改变排序。首屏只解码命中的数据，不扫描消息正文。末尾取 1 条不会把全部状态带入内存。

### T3　正式受理时初始化 RunData

- [ ] 先确认[未选 world 时的继承范围](design.md#未选-world-时的继承范围)。若需每轮独立快照，在受信任扩展登记上增加可选的同步准备操作，只对正式任务求值。在 bind 前用写入凭证的历史上界和来源私有读能力准备初始项。初始化与可选来源 bind 的异常隔离分开。验证未选来源也能继承、无 UI 请求也能继承、来源撤销后不能提交。
- [x] 正式 context 在本轮凭证暂存私有写入，Agent 只传递返回值校验通过的来源 ID。数据随 Run、持久上下文、玩家输入一并写入，事务内不调用扩展。
- [ ] 若未选 world 也必须继承，复用原受理事务加入独立于来源成功名单的必需初始项。
- [x] 用 QuickJS 测试插件初始化 `scene`，验证合法空贡献、同来源多次写、不同来源同名 key、存储故障和失败来源的隔离。
- [ ] 对 World 必需初始项验证撤销、取消、存储故障和通过 trace 调用。检查初始化数据不出现在公开回执与消息中。

**通过条件**　受理前查不到新 Run，受理成功时首次查询已有初始化值，受理存储失败整次回滚。可选 context 失败仅丢弃该来源的写入。execute 和 complete 不产生正式数据。确认原有写入凭证和会话排序规则未改变。

### T4　World 快照、状态合并与删除回退

- [ ] 声明 run 作用域，检查说明和规则中的姓名引用。叙事状态非空时检查标准贡献 ID 冲突。安装、建档、卡片替换各自处理自己的作用域。收窄原有二分支存储函数的入参，避免新增 scope 意外落入 global 或 session 表。
- [ ] 主线开局同事务写初值，正式准备读上一轮，保持本轮注入和落库使用同一份不可变值。使用宿主保留的 RunData 命名空间，当前状态不再建立独立副本。
- [ ] 完成 query、update 和分析内部的读取与原子提交。读前驱、尾轮身份、空闲条件、当前版本和卡片修订都通过所有者入口核对。通过 Threads 复用目标级 requireFree，覆盖下一轮已取得凭证但尚未 accept 的间隙。普通写入按目标，自动分析发送和提交前复核授权，提交再比对版本。分析成功更新标记和数值同事务。提交后发事件。
- [ ] 预置并行批次分别修改现金和库存，验证不丢字段。测试未知路径、父子路径重叠、越界、空更新、重复提交、写入失败、工具后手动修正、分析期间玩家改值和下一轮正在准备。
- [ ] 用 R0=500、R1=400、R2=400、R3=600，删除 R3 后读到 400，重新生成沿用 R2 的 400。再验开局保护、停止与重启、摘要压缩、删除会话，以及另一存档和私聊不受影响。

**通过条件**　每个开启状态的主线 Run 恰有一份值快照。删尾自动清理对应状态与标记，旧轮只读。无变化成功分析只更新分析进度，不产生错误的字段变化事件。

### T5　World Provider 临时状态和前缀缓存

- [ ] 按[加载示例](design.md#四种类型的加载与-yaml-示例)验证四种类型从开局初值、前驱继承到临时消息的完整路径。检查字符串前导零、布尔 false、0、空字符串、JSON null、嵌套数组、多行文本、缺字段报错和命中材料时的消息顺序。模型输入使用 YAML，RunData 和状态补丁仍是 JSON。
- [ ] 用同一投影输出 id、type、value、description、rules、min/max。逐个断言规则路径、数组占位符、姓名替换、动态值和缺省字段。关键词资料与状态并存时保持资料在先。
- [ ] 按[叙事 prompt](design.md#本轮叙事状态的-prompt)检查首个正式请求。断言倒数第二条为独立的 user 状态，最后一条为逐字保留的 user 输入。状态只出现一次，retention 不进入消息正文。覆盖仅 world、多个来源、资料命中、摘要和反向排序的自定义预设。续调保留原临时块与已有前缀，追加真实工具结果。跨轮不回放旧临时块，压缩时不将其作为历史提交。工具声明不随数值变化。
- [ ] 标准叙事预设、主模型工具声明及说明保持不变。验证有状态、无状态、未选 world、只选现有资料工具、临时 execute 和预设切换。没有任何模型状态工具、额外调用记录或分析结果泄漏到历史。
- [ ] 脚本模型覆盖已有业务工具续调、直接 stop、length、取消、异常、结算失败。断言没有中间状态分析或因状态引起的主循环续调。

**通过条件**　状态只在选中的主线临时上下文出现，主循环没有状态专用逻辑。注入值、持久化初值与完整规则相符。

### T6　共享 SDK、服务端 ctx 与权限

- [x] 服务端插件 `Provider.context()` 和 SDK 公开 `ctx.runData`。正式调用支持 get、set、delete、page，写入限定本轮。临时调用支持历史 get 和 page。
- [ ] 公开前端 `session.runData.page`。工具入口另行实现，正式工具只写本轮自身来源，execute 工具只读。为共享状态提供 `ctx.state`，禁止跨目标和私有 namespace 访问。
- [ ] 实现 useSRStateAPI、useSRState、Command session.state 与事件守卫。显式目标原样传递，默认订阅跟随主线尾轮，Run 创建、删除、切换和迟到事件不得刷新错误目标。
- [ ] 以外部测试插件证明地图组件能读世界值，战斗工具能提交带版本的有效更新，VN 只能访问自己的私有场景，Hook 无 Agent 和写入权限。用同一服务端操作验证组件与工具一致的校验错误。

**通过条件**　扩展无需拼接 namespace、查询 SQL 或读取组件内部状态。跨端与跨来源授权均由宿主绑定。旧 API 调用无新增必填参数。

### T7　World Provider 标准组件与单次状态分析

- [ ] 展示查询增加 hasRunState 投影，不向 viewData 返回状态定义或值。核对无作者 UI、有作者组件、无 run、空 run、样式失败、同名贡献、消息规则等场景。正式推理不读取 UI 清单。
- [ ] 有状态时追加一个标准 floating。打包内置源码，在 World Provider 分发内置和卡包组件，覆盖混合请求、错配 ID 或路径、旧 revision、无状态卡伪造请求与资源缺失。沿用现有会话开关、实例释放和来源校验。
- [ ] World 组件返回 null，注册 world-update-state。验证 `/更新状态`、重复命令 ID、折叠 Composer、贡献关闭、页面重开及进度恢复。组件只查询和显示进度，不监听完成事件发起模型请求。
- [ ] 实现 SDK 的 analysisStatus、analyze 及会话级 analysis/status、analysis/run 两个入口。World 在服务端合并自动和主动请求。以[当前 Run 的完整状态](design.md#当前-run-的完整状态)为夹具验证各层数据，版本 1 起始值、版本 2 最新值、版本 3 提交值与下一轮重置符合示例。
- [ ] 受信任宿主在绑定模型时按需保留最后一次有效叙事请求和最终回复。检查占用上限、淘汰和关服释放。不得把原始前缀写入 RunData 或插件公开结果，不从 Trace 恢复业务请求。沿用现有 complete 对外契约，内部单次推理支持相同叙事消息与工具序列化，不能再次调度工具。
- [ ] 对照[更新指令](design.md#更新状态的完整-prompt)检查无工具、工具续调、多 system、摘要和程序已改值的场景。原请求消息和工具逐项保持相同，追加最终 assistant 及唯一临时 user，无新 system。对比适配器实际请求，核对指令和响应不进历史。已有起始状态时，仅把变动根以 YAML 附在更新指令末尾，不能改写原始状态消息。检查本轮无写入、已扣款、全部结算、仅询价、正文伪指令、工具调用响应及非法 JSON。
- [ ] 按 D6 覆盖未注入起始状态、重启、容量淘汰、超出预算、模型变化及授权撤销。禁止向新目标传递旧请求。无论选择何种方式，同一尝试最多一次请求，首次发送后不换方式重试。
- [ ] 对同轮发起双页并发命令、重复点击、延迟完成、下一轮进入准备、刷新、删尾、关闭页面、服务重启和失败后主动重试。已成功时返回“已经是最新状态”，不再调用模型。仅开启手动功能时，未主动执行的轮次额外推理为零。失败后明确重试可以再请求，客户端不得自动重发分析 POST。

**通过条件**　不依赖自动回调也可主动更新。用实际模型适配器的脚本替身计数，在途操作只发一次，成功只提交一次，失败可手动补做。

### T8　按评审结论开放服务端完成回调和关联观测

本项以 D1–D3 明确授权为前提，详见[独立评估](after-run.md)。若暂缓，T7 可独立验收，T9 记录未实施的自动能力。

- [ ] 按会话和来源记录授权，默认关闭。列出用途和费用，覆盖旧配置、选中来源、仅选工具、未授权、关闭中止、跨会话、插件替换与卸载。旧 Stop 仍为只读通知。检查自动开关与命令开关互不影响。
- [ ] 正式结算后只从原始成功路径按来源分派一次。为 World 与测试摘要插件接入同一 `provider.afterRun` 契约。验证 QuickJS 清单与签名匹配、独立执行实例、超时和清理。脚本无其他 Agent API，不能切换目标、模型或直接访问 World 私有数据。
- [ ] 用串行两次、Promise.all 并发两次、请求失败后再调、两个来源各一次等用例验证宿主端口。分别统计回调、受限推理入口、模型适配器请求和写回次数。验证仅以真实模型请求为计费风险口径。多页、无页、SSE 重放和服务重启均不重复自动调用。
- [ ] 验证自动与命令前后交错只发一个请求。开局、stopped、无有效正文、结算失败、临时调用和重连不触发 World 分析。确认分析不阻塞下一轮，插件失败不影响其他来源或主 Run，服务关闭取消在途工作。
- [ ] 从真实 Trace 接口和会话观测页核对来源、原 runId、子 executionId、触发方式、模型、请求次数、耗时、独立用量和写回结果。覆盖跳过、冲突、取消、length、无效输出、观测不可用和敏感配置脱敏。主 Run 成功后异步节点仍可收尾。

**通过条件**　每个已授权来源每轮最多一个自动模型请求。失败后明确的手动重试另计。业务状态不依赖 Trace，观察故障不改变实际调用次数。

### T9　验收、成本和恢复

- [ ] 同一卡片和历史只改变一项状态，比较主请求共同前缀、工具声明字节、输入 Token、缓存读写 Token 和响应时间。再分别对照已有工具续调、历史摘要、自动分析开关。状态分析单列原始前缀复用比例、实际缓存用量、输入成本、请求次数和进程内存增量。没有真实模型调用授权时只交付脚本模型和请求结构证据，缓存命中率标记未测。
- [ ] 统计典型卡、小状态和大 JSON 各 1000 轮存储增量及读写成本，区分快照、历史与 trace。核对关闭观测和开关分析不改变已提交的叙事。
- [ ] 核对服务端说明中旧的数据库标识版本。在独立临时根验证数据库标识版本 2 下的旧卡读取、新卡开局、重启、删尾和恢复副本。交付前复核模块依赖、公开契约、额外模型请求次数和文档，保留未验证环境。
- [ ] 从仓库根依次运行 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm test:stage`、`pnpm test:product`、`pnpm test:release`。另核对 `pnpm desktop:build`、`pnpm android:assets` 的标准组件资源。打包结果与原生设备实测分开记录。

**通过条件**　提供各项执行结果、测试数量、失败原因、读取范围与费用证据。没有外部服务或原生设备实测时明确保留限制。不得通过放宽架构或测试规则通过检查。

## 计划文件树

`+` 新增，`~` 修改。花括号列举同目录文件。无计划删除。以本次读取到的工作区为基线，具体命名可在模块内部调整。

```text
packages/
  contracts/src/
    ~ session-events.ts                         RunData 页、状态事件与目标类型
    ~ session.ts, plugin.ts                     按来源授权、插件后处理声明
    ~ observation.ts, trace.ts                  源 Run 和后续执行的关联信息
    ~ frame.ts                                  分页、目标、分析请求守卫
  sr-sdk/src/
    ~ types.ts, services.ts, hooks.ts, index.ts  组件和命令统一入口、响应式刷新
  sr-plugin-sdk/src/
    ~ runtime.ts, index.ts                       服务端状态与受限回调类型
apps/server/
  ~ AGENTS.md                                   评审通过后明确受理与后续推理权限
  ~ package.json                                构建复制标准 floating 组件源码
  src/
    ~ main/compose.ts                           绑定来源、世界状态操作、插件能力
    ~ api/routes/{threads,world-state}.ts       分页与状态分析的 HTTP 入口
    ~ platform/sessions/config.ts               配置变更校验
    ~ platform/plugins/manifest.ts              可选完成回调声明
    ~ platform/sessions/index.ts                来源卸载时清理对应授权
    platform/threads/
      ~ index.ts, types.ts, record.ts            按目标检查空闲、分页、受理事务
      ~ store/{index,run-data,runs}.ts           SQL 分页、历史位置、初始项写入
      + run-data.ts, run-data.test.ts           受理前读写与来源隔离
      ~ history/window.ts                        固定上界的历史读取
      ~ history/cost.test.ts, record.test.ts    查询成本、受理与冲突回归
    platform/agent/
      ~ context/prepare.ts, execute.ts, history.ts 受理时传递已验证的来源 ID
      ~ complete.ts, index.ts                    共享单次推理实现，保留公开字面消息语义
      ~ execute.test.ts                          验证结构化输入和单次请求
    platform/session-runtime/
      ~ extension.ts, hooks.ts, index.ts         注册和释放准备操作，Hook 仍只通知
      ~ bind.ts, run.ts, invoke.ts               绑定历史与操作、受理初始项、临时只读
      ~ selection.ts, execution.ts              授权选择、父子执行关联和观测
      + request-prefix.ts                        按目标保留和释放最后一次叙事输入与回复
      + after-run.ts                            成功分派、单请求约束、取消及释放
    platform/plugin-runtime/
      ~ index.ts, provider.ts, ports.ts          逐次授权并向脚本暴露可用方法
    world/
      ~ content/{state-validation,validation}.ts   协议与规则校验
      ~ state/{index,types,initial,paths}.ts    作用域分流、值校验、补丁及通知
      + state/run.ts                            投影、批量合并与分析标记
      ~ store/{saves,worlds}.ts                 收窄原作用域，按需查询声明与 UI 标志
      ~ sessions/{create,index,replacement}.ts  开局初始化与兼容检查
      + sessions/run-state.ts                   通过公开入口协调身份与轮次数据
      + sessions/analysis.ts                    同轮请求合并、进度、结果复核和提交
      ~ read/index.ts                           只读定义与投影所需信息
    world-provider/
      ~ index.ts, variables.ts, ui.ts            来源绑定、模板、静态贡献及源码分发
      + run-state.ts                            临时贡献、字段投影和 YAML 序列化
      + analysis.ts                             更新 user 指令、结果解析及来源回调
      + WorldRunState.tsx.txt                   无画面组件、命令和完成事件
      ~ provider.test.ts                        投影、顺序和分析输入
apps/web/src/
  ~ host/client/sdk.ts                          前端桥分派与来源凭证
  ~ host/pages/worlds/{state-validation,state-description}.ts   卡片说明
  ~ host/pages/worlds/WorldState.tsx            展示 run 作用域和规则
  ~ ui/i18n/locales/management.ts               世界状态说明本地化
  ~ host/client/session.ts                      会话授权请求
  ~ host/stage/SessionPanel.tsx                 授权入口、用途与费用
  ~ host/stage/trace/TimelineView.tsx          关联入口和观测信息
  ~ host/stage/trace/labels.ts                  完成回调标签
  ~ ui/i18n/locales/stage.ts                    权限及观测文案
tests/
  + provider-run-data.test.ts                  QuickJS context 读写与临时只读
  ~ fixtures/{world,session-sources}.ts         有规则的卡片与普通来源
  ~ fixtures/extensions/index.ts                共享状态及来源隔离测试插件
  ~ world-library.test.ts, world-state.test.ts  旧卡、替换、校验
  ~ session-runtime.test.ts, plugin-runtime.test.ts   正式受理及脚本权限
  ~ run-deletion.test.ts, world-provider.test.ts     回退与模型输入
  ~ trace.test.ts                               触发关系、用量和失败隔离
  + after-run.test.ts                           脚本权限、请求次数和释放
  + run-state.test.ts                           端到端、故障及并发
  + stage/run-state.spec.ts                     命令、独立开关、跨页与重试
  ~ release/world-provider.test.ts               标准组件资源与预设无改动
docs/
  ~ architecture.md, authoring.md, product.md   所有权、创作者调用示例与费用
  ~ runtime/{world,world-provider,plugins}.md    卡片、分析、脚本 ctx
  ~ runtime/{session-runtime,server,stage}.md    受理、路由、触发与回退
```

**模块约束**　预期不修改通用 Agent 驱动、Pi、数据库 schema、宿主舞台布局或根 AGENTS.md。若实现发现需要新增跨模块静态依赖，先复核 [modules.mjs](../../tools/architecture/modules.mjs) 的公开入口，说明所有者、使用方和必要性，补正反例后再落地。不能让 world-provider 导入存储实现，不能把 SQL 交给业务模块，也不能把未公开的特殊权限交给内置脚本。
