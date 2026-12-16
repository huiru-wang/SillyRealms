# 03　Context、Prompt 与一次 EJS 渲染

[总览](README.md) · [任务清单](03-tasks.md) · [下一阶段](04-tools.md)

**前置**　02 已通过 01 的内存与 SQLite 对照。沿用四类节点与原始输入记录规则，增加 Summary、变量、EJS 和快照。**交付**　一个节点可以组合所有来源的变量并做跨来源判断。没有节点依赖清单，没有分段渲染，也不要求业务复制 Context 规则。

**运行入口**　从 v2 执行 `pnpm dev:agent`，用本地模型和隔离示例数据交互，打印节点来源、公开正文、Run ID 和整轮统计。dev 和 debug 默认进入这一示例。04–05 在同一示例上补充工具轨迹、预算、取消与事件，不独立开发 CLI 产品。

## 一、数据、规则和输出

```ts
type ContextVariables = Record<string, JsonValue>
interface ContextProvider {
  id: string
  resolve(scope: RunScope): Promise<ContextVariables>
}
type PromptNode = { id: string, name?: string, enabled?: boolean } & (
  | { type: "template", role: "system" | "user" | "assistant", content: string }
  | { type: "input" }
  | { type: "messages" }
  | { type: "history", lastRuns?: number }
  | { type: "summary" }
)
interface ContextStrategy {
  maxInputTokens?: number
  maxHistoryRuns?: number
  compression: "trim" | "extract"
  excerptTokens?: number
}
```

本节类型展示 01 契约的扩展形态。03 解析并校验新增策略字段，04 接入完整 Token 预算与 extract。尚未支持的策略不得静默忽略。Summary 在 03 用已有压缩夹具测试，无有效记录时为空。静态模板开启 EJS 后仍须通过 01 的顺序、空输入与记录归属测试。

Provider 只贡献 JSON 值。一次可以返回多个顶层键，id 只用于诊断。Provider 之间互不调用、互不依赖解析顺序。跨来源的条件由模板求值。多个来源需要同一底层数据时，由应用预先固定共同的业务视图。Provider 不修改消息、不推理。

| 概念 | 运行语义 |
| --- | --- |
| Context Variables | 原生 input、messages、agent、model 的公开数据与 Provider 变量组成的不可变快照。实际存在的值不自动发送 |
| Prompt Nodes | 任意组合、顺序、重复类型。节点 ID 唯一。未启用节点跳过，未写 enabled 默认启用 |
| Messages | 模板结果、显式输入、补充消息、历史和摘要按顺序组成的模型消息。无有效消息或模型协议无法表达时给出节点定位，禁止静默改序 |

## 二、构建算法

1. 以受理时的 RunScope 创建初始环境。仅当有模板节点需要变量环境时解析本次已装配的 Provider 集合，每个最多一次。首版不分析 JS 表达式推断依赖。限制体积和执行时长，响应取消。高成本数据走工具。
2. 合并顶层 JSON 键。原生名、函数名和重复顶层名产生可定位错误，无后写覆盖或全局深合并。插件嵌套命名由对应聚合 Provider 在自己的值内解决。冻结数据，节点间不共享可变脚本状态。缺少必需变量时报告节点与表达式位置，可选数据可用显式条件处理。
3. `context.render(source, variables)` 使用内置 EJS 和纯函数 `yaml`、`json`。每个启用的模板节点只求值一次。限制执行时间、内存和输出，不开放宿主对象或文件 include。建议受限 JS 引擎运行 EJS 客户端函数，先做兼容性验证。没有模板引擎注册体系。
4. `context.build(definition, scope)` 依次展开节点。Input 和 Messages 原文插入，不再解释 EJS。History 沿 02 的固定前序链读取已提交完整组，按节点限制选择最近若干组，再恢复正序。若到达链首且预算允许，将开局放在首组之前。无 History 时历史仓储读取为零。Summary 只取当前分支有效的 compaction Entry。无 Thread 时两类节点均为空。
5. 在 Run 上保存一次初始上下文快照，内含 Provider 版本、必要变量或不可变引用、节点来源、渲染结果及消息区间，不为模型每次续调复制一份。续调不得重新解析 Provider 或渲染初始模板。初始快照记录构建时的变量与消息。工具依自身契约读取已绑定对象，可以读固定版本，也可以读到本轮写入后的最新内容。变化通过标准工具结果进入后续推理，不回写初始快照。

### 系统消息按来源恢复

Pi 的 transcript 可以包含多条 SystemMessage。首版采用以下规则，来源由构建器和 Pi 适配器掌握，调用方不能指定持久化策略。

| 来源 | 本次执行 | 下一 Run |
| --- | --- | --- |
| 模板生成的 system、示例 assistant、补充 Messages | 按节点顺序进入上下文，快照保留对应来源和结果 | 按新定义与新变量重新构建，不从历史重复追加 |
| Pi 根据当前绑定合成或合入 system 的工具声明 | 本轮保留实际声明与变更，快照记录有效工具，续调沿用 | 按当前绑定生成，禁止借旧历史重新启用已移除的工具 |
| 有意作为会话事实保留的原生系统指令 | 保存原生 message Entry，保留 content 和 sections 的语义 | 仅经 History 按顺序恢复指令部分。工具集合始终由当前 Definition 决定 |

首版不新增向历史写入系统指令的外部接口。上表第三行通过内部消息夹具验证。若 Pi 将工具变化合入已有指令，保留指令原文，模型视图单独投影工具声明。不能修改原始记录，也不能靠消息文本或角色猜测来源。回放所需的旧指令若因裁剪缺失，须从保留边界可验证的指令状态恢复，无法恢复时拒绝该裁剪方案。

## 三、混合变量验收

两个普通 Provider 分别提供 `user`、`state` 和 `plugins`，嵌套变量可在同一段逻辑中交叉引用。

```ejs
<% if (state.money >= plugins.shop.price && plugins.weather.condition === "晴天") { %>
<%- user.name %> 可以出门购物，背包里有 <%- yaml(plugins.inventory.items) %>。
<% } %>
```

输入 User 名称“青禾”、余额 80、价格 50、晴天、物品“钥匙”时输出该句。变成雨天时该段不产生正文。未引用的余额不自动写入输出。若物品名为 `<%- input %>`，保留为普通文本。换成插件贡献的模板，结果与同内容的用户节点一致。单次运行有三段模板、两次工具续调时，两个 Provider 仍各解析一次。

## 四、平台提供渲染能力，调用位置决定变量

`context.render` 也可脱离推理单独调用。业务决定哪些字段是模板以及何时求值，例如创建时渲染开局、读取工具执行时渲染被请求的资料。它们复用同一渲染器和显式变量视图，不借此创建 Run、加载历史或计费。模型输出、历史和嵌套变量里的模板语法永远不会递归执行。开局渲染不要求先有 Run，由应用提供初始化视图。

## 五、从定义到模型的可执行用例

**准备。** 使用 T1 的两个成功祖先 H1、H2。H2 含一次查询及返回。加入一个与 H2 文本完全相同的模板示例，确认来源不会因文本相同而合并。附加 messages 只含一条用户说明。设置 lastRuns=1，maxHistoryRuns=2。测试传输捕获实际角色与内容。

| 节点顺序 | 展开结果 | 验证点 |
| --- | --- | --- |
| 模板指令、历史、补充、输入 | 指令、完整 H2、补充说明、原文 | H1 不出现，H2 工具只回放，无新调用 |
| 模板示例、输入、输入 | 示例与两次原文 | 用户 Entry 一条，历史读取零次，示例没有新费用 |
| 摘要、输入 | 有效节选与原文 | 无检查点时只发原文，不尝试从全历史推导摘要 |
| 禁用模板、输入 | 只发原文 | 此 Run 的 Provider 调用零次。缺变量不得影响禁用节点 |
| 空模板、缺失输入 | 无有效内容 | 出网零次，Run 有可定位的失败原因 |

**来源快照。** 每个启用节点记录 nodeId、来源修订、输出消息的半开区间 [start,end) 以及必要的历史 Entry 引用。空输出的区间起止相同。此处索引针对初次展开序列，Pi 合成工具声明和 04 的裁剪不能悄悄改变它的含义。复盘以节点与 Entry 标识关联，不能仅凭下标还原供应商报文。

**执行隔离的验证顺序。** 先用受限环境做兼容实验，再决定具体实现。覆盖跨来源条件、循环、Unicode、换行、多层 JSON、缺失可选值、取消、超限以及连续两次上下文之间的变量隔离。模板只得到冻结 JSON 与约定纯函数。验证宿主文件、网络、自定义加载和进程对象未暴露。若无法终止超时求值或清理隔离环境，停止接入外部模板并记录选型结果，不在 Server 主线程直接求值作为降级。

| 失败类型 | 诊断最少包含 | 处理 |
| --- | --- | --- |
| 顶层键冲突 | 键名和两个来源 ID | 整轮失败，不依赖登记顺序 |
| 求值失败 | 节点 ID 与可用位置 | 提示修正模板，不输出整份变量 |
| 取消或超时 | 所在步骤与耗时 | 释放本次执行环境，后续请求可独立运行 |
| 不能按目标模型协议表达 | 触发冲突的消息区间 | 拒绝发送，保留原排序 |

## 六、计划文件树与恢复

```text
新增  examples/interactive.ts、修改 /package.json                  交互调试与根命令
新增  src/agent/context/{providers,variables,nodes,ejs}.ts          变量、节点和渲染
新增  src/infrastructure/templates/isolate.ts                       模板执行环境
新增  test/{history,templates}.test.ts                              摘要、快照、跨来源与限额
修改  test/context.test.ts                                          保留 01 顺序和历史断言，扩展混合变量
修改  package.json、/pnpm-lock.yaml                                  EJS、YAML 及隔离引擎
修改  src/agent/context/{build,history}.ts、src/app/core.ts          扩展构建器与按分支读取
修改  src/agent/definitions/{types,resolve}.ts                      节点和策略扩展校验
修改  src/infrastructure/sqlite/ledger.ts、/docs/runtime/agent-server.md 快照和节点契约
删除  无
```

Provider 或模板异常，终止该 Run 并保留诊断，不发送空替代 Prompt。初始化失败不发布半个会话。恢复时读取旧快照重建展示，修复模板后用新请求验证。

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 涉及，快照 | 涉及 | 涉及 | 涉及，EJS 和 YAML，隔离实现待确认 | 涉及，模板执行边界 | 不涉及 |
