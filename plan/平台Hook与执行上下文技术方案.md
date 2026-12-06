# 平台 Hook 与执行上下文

本文记录本次实施范围。本期交付插件协议及主叙事接入。插件模型请求、任务队列、插件执行上下文及其存储语义留给后续设计。

## 公开契约

安装属于插件生命周期。另两个 Hook 属于一次具体执行。采用 payload、execution、api 的顺序，与现有叙事 Hook 的参数位置一致。每个监听器绑定一个确定的 Hook 名，TypeScript 对对象字面量按名称推断参数和返回值。泛型用于描述契约映射，插件作者无需实现对所有 K 都成立的泛型函数。

```ts
type NarrativeExecution = Readonly<{
  kind: 'narrative';
  sessionId: string;
  executionId: string;
  latestRunId: string;
  mode: 'model';
  input: Readonly<{ messageId: string; text: string }> | null;
}>;
type ExecutionContext = NarrativeExecution;
type Output = Readonly<{ text: string }>;

type HookPayload = {
  'context:afterRender': PluginContext;
  'output.afterGenerate': Output;
};
type HookResult = {
  'context:afterRender': void | ContextEdits;
  'output.afterGenerate': void;
};
type HookExecution = {
  'context:afterRender': NarrativeExecution;
  'output.afterGenerate': ExecutionContext;
};
type Listener<K extends keyof HookPayload> = {
  handle(payload: HookPayload[K], execution: HookExecution[K],
    api: SRPluginApi): Awaitable<HookResult[K]>;
};
type SRPluginHooks = {
  'plugin:installed'?: {
    handle(api: Pick<SRPluginApi, 'kv'>): Promise<void>;
  };
  'context:afterRender'?: Listener<'context:afterRender'>;
  'output.afterGenerate'?: Listener<'output.afterGenerate'> & {
    sources?: readonly ('narrative' | 'plugin')[];
  };
};
```

使用提议中的精确拼写 `output.afterGenerate`。点号和另两个名称的冒号混用是命名取舍。注册、目录、审计、文档都使用同一字面量。若希望全平台统一用冒号，发布前一次性改为 `output:afterGenerate` 即可，避免为同一个新 Hook 开两个别名。

当前 SDK 将 execution 精确标为 narrative。未来启用 plugin 来源时，应由理解新执行上下文的 Hook 协议版本显式订阅，届时再按 sources 确定参数及 API。

- `latestRunId` 指向宿主受理时该会话最新的逻辑 Run。主叙事先建轮再捕获，因此值为本轮 ID。重生成复用该值并分配新的 executionId。异步投递沿用受理快照，后续轮次不改变它。未来允许无轮次会话发起任务时，该执行类型可声明 null。该字段只描述当时的会话位置，数据的来源与归属由具体业务绑定。
- `executionId` 唯一标识一次执行，主叙事使用该次预留的助手条目 ID。Hook 使用 executionId 和 latestRunId。存档、停止请求及会话 SSE 各自沿用其领域标识。
- `input` 取该次原始玩家输入及消息 ID。发送和重生成都从宿主已接纳的数据准备。渲染编辑不会改变原文。保持无输入时的 null 语义。每次向 Worker 交付只读快照，两个 Hook 对同一次尝试看到一致身份。身份由宿主绑定；RPC 继续按插件、会话和尝试授权。
- `sources` 只属于输出 Hook。省略等价于仅订阅 narrative，显式数组须非空、唯一且仅含上述名称。`plugin` 是预留订阅值，本期没有这种执行的生产者。仅订阅 plugin 的监听器注册成功，本期调用次数为零。未来每个来源还须经过宿主授权及可见性判定，再做订阅匹配。订阅字段本身不能授予读取其他插件输出的能力；未来 plugin 的数据归属、事件、跨插件可见性和递归触发需先定义，再启用投递。
- `plugin:installed` 仍只得到安装 KV。Worker 对 JS 实际返回的 Promise<void> 做校验，初始化 KV 与安装就绪状态一并提交。

## 输出数据与时序

原文精确定义为主模型成功终态的 assistant.content，取当前 callModel 的 result.raw。包含原始换行、所有完整或残缺的保留块以及普通正文。推理字段、工具调用、供应商原始响应和凭据均不属于 text。每个匹配的输出监听器每次尝试至多一次，零标签也照常调用。失败、截断、停止、工具调用及缺少正常终态沿用当前 modelOutcome 判定；滚动摘要、AI 帮答和开局不进入本次输出 Hook。

1. 保留已受理尝试冻结的插件集和按插件 ID 排序的顺序。上下文 Hook 继续在预算前执行，后一个插件能看到前一个插件已接受的编辑。
2. 流式 delta、最终快照、存档采用同一保留块可见性规则。未知标签也隐藏；跨片段、含属性和未闭合标签沿用现有分流器语义。终态处理同时保留原始正文，供已订阅插件接收。宿主只为平台的 sr_ext_state 协议收集完整块，插件自行从原文提取所需数据。
3. 模型成功时捕获原文。叙事根据公开输出和平台状态规则完成结算，在提交、释放锁后异步投递。运行时等待 handle 完成以清理 Worker 和记录审计。失败、取消及回滚的叙事不投递。插件返回值不参与正文或 Run 终态判断；移除“插件草稿可创建助手条目”的旧分支。
4. 插件通过宿主绑定的写接口保存轮次结果，包括显式 JSON null。写事务内复核来源会话、目标 Run 当前采用的 executionId 和插件实例有效性。重生成使旧尝试的迟到写入失效；正常进入下一轮仍可保存历史 Run 的有效结果。独立写入提交后再发 plugin.runData.committed。通知采用进程内尽力投递，进程退出可丢失未完成通知。
5. 全文仅作为瞬时输入交付给监听器，不将全文另写一份到审计、Run 数据或 SSE。按现有 Worker 资源限制处理大输出；插件超限只影响该插件。分流是展示约定，保留块对取得全文的插件可见。为某插件生成的私密数据不能依靠标签隔离。

后台长任务需要单独的生命周期。当前 RPC 宿主同步应答、QuickJS Worker 一次性且总期限含排队为五秒。仅把 handle 标为 async 不足以支持一次长模型调用。本期 executionId 提供关联点，未来增加模型能力时应另定任务受理、取消、配额、结果归属及回调；不能在持有叙事锁的 Hook 中等待后台模型。

## Run 数据的会话归属

为 `plugin_run_data` 增加 `session_id TEXT NOT NULL`。它记录**目标 Run 实际所属的会话**。逻辑唯一键保留 `(run_id, plugin_id)`，同一插件在一轮仍只有一条有效记录。数据库用复合外键同时验证会话与 Run 的配对：

```sql
CREATE UNIQUE INDEX idx_runs_session_id ON runs(session_id, id);
-- plugin_run_data 表内约束
FOREIGN KEY (session_id, run_id) REFERENCES runs(session_id, id) ON DELETE CASCADE
-- 面向按会话、插件筛选的索引
CREATE INDEX idx_plugin_run_data_session_plugin ON plugin_run_data(session_id, plugin_id);
```

SQLite 要求父键具有同列组合的唯一约束。runs.id 已全局唯一，新增父索引用于满足复合外键。会话服务在删除会话的事务内先删除所属 Run，Run 外键随之级联清除插件记录。按单轮读取继续走原主键。未来按剧情先后分页时，采用 runs.page_key 排序。created_at 反映记录写入时间，异步写入时可能与剧情顺序不同。

新写入显式列出列名，由宿主提供可信 sessionId。单轮读取、重生成清理和写入均绑定实际会话与目标 Run。会话访问、插件启用及来源执行身份继续独立校验。

## 一次性清理和协议切换

首次升级到数据库 v31 时，在同一个结构升级事务内删除旧 plugin_run_data 和 plugin_hook_audit，按新结构建立两张空表、外键及索引并更新 user_version。旧轮次结果与 Hook 审计全部清空，历史轮次查询返回缺失。清理范围限于这两张插件运行表。插件安装记录、启停与审计设置、plugin_kv、世界、会话、Run 和消息均保留。若升级失败，整个事务回滚。新库直接建新结构；已升级工作区再次启动只做结构校验，须保留升级后新写入的结果与审计。

宿主只登记本方案列出的三个 Hook。安装和启动加载遇到 run:afterGenerate、match 或其他未知声明时，按现有插件加载错误机制指出插件及具体声明。删除旧名称、标签订阅、命中数组交付、返回草稿结算等运行路径。SDK 使用一套签名；无需新增 hookApiVersion 开关。静态只能校验已导出的声明结构；仅声明 context:afterRender 的旧 JS 包如读取已移除的字段，需要作者按新契约更新。作者可沿用 minHostVersion 标注最低宿主。

行动建议 1.7.0 使用旧声明，升级后的宿主将报告该包的加载错误。行动建议 2.0.0 已改用 output.afterGenerate，从全文解析 sr_ext_actions 并显式保存结果。可从 plugins/releases 导入新 ZIP 覆盖安装。

新审计表按正式 Hook 名校验，记录执行标识、耗时和结果。以正常叙事、插件保存结果后产生的真实记录验证新结构。

## 预计文件范围

```text
packages/sr-plugin-sdk/src/index.ts                       修改：公开类型、订阅来源和结果写接口
apps/server/
├── AGENTS.md                                             修改：存储版本和服务端协议约束
└── src/
    ├── infrastructure/
    │   ├── plugin-runtime/{index.ts,plugin-worker.mjs}    修改：类型化投递、按新声明登记、冻结实参
    │   ├── plugin-runtime/index.test.ts                  修改：新 Worker 契约、拒绝旧声明
    │   ├── database/connection.ts                        修改：v31 建库、升级、结构校验
    │   ├── database/schema-v31.ts                       新增：一次性重建两张空表及 v31 约束
    │   └── database/connection.test.ts                   修改：清理范围、重复启动、配对外键和级联
    ├── modules/plugins/{package.ts,service.ts}           修改：声明、订阅、RPC 作用域与来源校验
    ├── modules/plugins/repository.ts                     修改：按会话读取、显式列写入、清理
    ├── usecases/plugins/query-run-data.ts                修改：向已有查询传入经校验的会话 ID
    ├── usecases/narrative/{start.ts,execute.ts}          修改：捕获执行位置、解锁后投递异步通知
    ├── usecases/narrative/regenerate.ts                  修改：按实际会话和目标轮清理
    ├── usecases/narrative/model-call.ts                  修改：明确原文、公开快照和内部命中用途
    ├── usecases/plugins/stream-splitter.test.ts          修改：分片、未知块与原文行为回归
    ├── usecases/narrative/index.test.ts                  修改：原文、取消、状态、重生成与结算
    └── routes/plugins.test.ts                            修改：安装、目录和单一契约投递
plugins/sillyrealms/action-suggestions/                   新增：可维护的更新包源码
plugins/releases/action-suggestions-2.0.0.zip             新增：通过宿主安装验证的发行包
docs/runtime/server-plugins.md                            修改：Hook 作者契约及示例
AGENTS.md                                                 修改：平台 Hook、结算边界和数据库版本
```

计划删除旧协议的分派分支及其成功路径测试，平台状态块的内部解析由叙事负责。Web 插件目录消费字符串 Hook 名称，沿用现有展示。实施分解及验收见同目录《平台Hook与执行上下文实施任务》。
