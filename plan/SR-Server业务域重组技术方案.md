# SR Server 业务域重组技术方案

建议采用一个业务根 `domains/`。按业务名定位代码，按域内文件识别 HTTP 适配、业务规则、写流程和存储。第一期的交付目标是可导航、可检查的结构迁移。HTTP、数据库、事件、SDK 和发行包沿用现有契约。实施基线以当前工作树为准，尤其要接住 worlds 和 plugins 上正在进行的改动。

## 边界判断

| 问题 | 决策 | 仓库中的依据 |
| --- | --- | --- |
| 创建会话放哪里 | `sessions/operations/create.ts`。以“交付可用会话”为属主 | 当前 `usecases/create-session.ts` 读取世界和开局，校验角色，准备初始快照，在一个事务内保存会话和首条助手消息，提交后发布 `session.created` |
| narrative 是否拥有 runs | narrative 拥有生成、停止、重生成和结算的时序。sessions 拥有会话历史与 Run 存储 | `modules/sessions/repository.ts` 写 sessions、entries、runs，`usecases/narrative/` 协调 permit、模型执行、插件和事件。Run 出现在 URL 或事件中都不足以转移表属主 |
| 每域是否需要四件套 | `index.ts` 是域对外的业务入口。其余文件由实际职责决定 | state 有服务和 HTTP，通过 worlds/sessions 保存。credentials 有存储适配但没有 HTTP。context 有阶段和公开 API。themes 与 markdown-styles 管理文件 |
| 域如何独立 | 以可命名的业务承诺及其受理、提交、失败恢复或生命周期为判据。独立表、URL、两个消费者都是证据 | initialize 有一个启动调用方，却负责可重试的资源播种。反过来，`/providers/models` 是现有模型目录的一次查询，一个 URL 无须新建 providers 域 |
| settings 如何划分 | 保留 settings、themes、markdown-styles 三个域 | settings 拥有 app_settings。主题导入协调主题和可选阅读样式，并按创建回执补偿。导航菜单的分组不决定后端存储归属 |

### 目录与依赖

五个生产目录，`testing/` 只容纳测试设施。图中箭头表示允许依赖的方向，具体角色仍受下面的细则约束。

```mermaid
flowchart LR
  A["app 组合根"] --> R["domains/*/routes.ts"]
  A --> D["domains/*/index.ts 与域内业务"]
  A --> I["infrastructure"]
  A --> H["platform/http"]
  R --> D
  R --> H
  D --> S["shared"]
  D --> I
  D --> P["platform 通用错误与技术函数"]
  I --> S
  I --> P
  S --> P
  H --> P
```

- **HTTP**。生产代码只有 `app/mount.ts` 直接导入各域 `routes.ts`。路由只持有处理请求所需的能力，完成输入、访问控制、响应和只读投影。域的 `index.ts` 显式导出业务 API 和类型，禁止导出路由、Repository、数据库 Row 或使用 `export *`。同域实现直接引用内部文件，防止经自己的入口回环。
- **普通服务**。构造时接收命名 Reader，或依赖另一个域通过 `index.ts` 公开的纯函数、值对象。构造注入本身不能证明依赖只读。对普通 service 的消费者限制可导入的符号，即使整个服务类为了装配从 `index.ts` 导出，也不能通过别名、命名空间或类型查询取得别域完整服务。禁止跨域服务运行时互引和循环构造。
- **写流程**。混合域用 `operations/` 标明跨域编排，例如 sessions/create、state/update、themes/import。流程型域如 narrative、context、reply-assist、world-updates 保留现有内部结构。ESLint 可以按目录识别两种编排位置，其余实现默认没有跨域写权限。流程通过组合根取得明确列出的写方法、已绑定的同步 TransactionRunner 或必要的事件能力。方法集合用已有窄接口或 `Pick` 表达，普通服务的 Reader 禁写规则同样适用于迁入新目录的代码。已有合法的流程调用如 narrative → context 可保留，context 的反向依赖继续禁止。
- **存储**。只有同域 service 和同域存储单测可以直接引用 repository。即使同域，routes、operations、index 也无此权限。数据库基础设施负责 schema、迁移和同步事务机制，server 管连接生命周期。Repository 可以执行本域多条 SQL 的原子写，涉及多域的事务由流程控制。SQLite 表属主沿用既有映射，并把已经由 worlds 读写的 `world_tag_order` 补入 ESLint 表名单。现行规则漏掉此表。
- **共享代码**。`shared/` 收确定性、无 I/O、无可变单例且确有复用的业务规则。可用 Zod 和 SDK 中的纯协议函数，如舞台插槽校验。`platform/` 收与域实现无关的错误和技术工具，HTTP 适配可使用 Hono、Fetch、Node 以及已有的 ZodError 映射。业务与基础设施可用 `platform/errors.ts` 等中性能力，不能沿 `platform/http` 进入传输层。平台和 shared 均不得反向导入任何域，包含 type-only 导入。

### 两个需要在搬迁时消除的反向依赖

1. `usecases/model-outcome.ts` 当前从 **sessions** 取得由 Zod schema 推导的 `NarrativeStopReason`，参数还引用 `ReturnType<typeof collectModel>`。将持久化原因 schema 和推导类型提到 `shared/turn-outcome.ts`，sessions 继续用同一份 schema 读写 Run。将两种中性的模型终止原因类型（finish 和 stop）放在 `shared/model-result.ts`，现有 ModelClient 契约可以显式转出这两个类型。纯判定函数的入参只声明它实际读取的字段，如 failed、error、attempted、原因、正文和工具调用。由 TypeScript 校验真实收集结果可以直接传入。维持取消优先和现有原因映射，持久化字符串、HTTP 字段及帮答失败行为逐项对照。这样 shared 无需 import sessions 或模型收集器，也没有第二份枚举。
2. `http/session-access.ts` 当前引用 `Pick<SessionService,'exists'>`。将访问策略及其绑定放入 `app/session-access.ts`，mount 给有需要的 routes 注入 `access(id, request)` 回调。关停检查 `assertAccepting` 供 HTTP 处理器在异步读请求后复查。保留授权前和异步授权后的两次存在性、关停复查以及既有错误码。`http/narrative-query.ts` 只服务 narrative 路由，其 Run 游标解析跟随该域。另一个例外是 `lib/media-type.ts`，世界资源校验与下载都在用，且实现使用 Hono 的 MIME 查表。归入 `platform/media-type.ts`，两个调用者共用同一解析行为，不将整个 HTTP 层开放给业务代码。

## 路由与装配

`mount.ts` 是挂载前缀、工厂和顺序的单一来源。完整的 method/path 由挂载前缀与各域局部路由组合得到，验收时从 Hono 注册结果比较，避免维护两份路径字符串。下表的业务前缀均相对于 `/api/v1`。

| 挂载位置 | 目标 | 关键细节 |
| --- | --- | --- |
| `/worlds` | worlds | 保留 stage、components、资源、标签、版本查询/刷新/应用和 detail 投影。world-updates 由同一应用实例提供操作能力，版本应用继续返回完整 detail |
| `/sessions` | reply-assist、narrative、sessions | 保留三套工厂的顺序、会话鉴权、静态分组与动态 ID 匹配、SSE HEAD 行为 |
| `/api-model-configs`、`/providers` | models 的两个工厂 | 共用模型域的 `routes.ts`，保留 `GET /providers/models` |
| API 根下的两个 TTS 入口 | capabilities | 保留通用与 `/sessions/:id/capabilities/tts/synthesize` 两种路径。会话授权、绑定解析放在适配端，独立合成 API 和音频流保持原契约 |
| `/state`、`/plugins`、`/presets` | 同名域 | POST state query/update 的 body 目标、插件重装确认和预设变更通知维持当前行为 |
| `/themes`、`/markdown-styles`、`/app-settings` | themes、markdown-styles、settings | 资源路径与响应保持一致 |
| `/health`、`/api/v1/runtime/config` | app | 在 mount 注册。create-app 保留中间件、错误处理、关停及 SSE 收尾；部署配置继续由组合根提供 |

组合根沿用 createServices/createUsecases 两段装配，函数名保留以减少调用方迁移。此处的 usecases.ts 只装配实例。RuntimeCache、EventHub、模型目录和 worldUpdates 保持应用级共享。routes 及域代码不接收整套 Services/Usecases 容器。已有跨域事件回调在装配处绑定并传入；只有确有领域写编排时才移动其执行位置。

## 计划变更树

以下是实施范围。花括号合并同类路径，随迁单测与源文件同域，跨域集成测试可留 testing。标记“移”表示同时删除旧路径。复用现有实现和文件名，避免仅为目录对称拆出当前不存在的文件。

```text
apps/server/
├── AGENTS.md、eslint.config.mjs、package.json           [改] 域边界、规则角色、CLI 入口
└── src/
    ├── app/
    │   ├── create-app.ts、mount.ts                    [移/新] 原 app.ts 拆为生命周期和路由装配
    │   ├── server.ts、server.test.ts                  [移/改] 启动、资源相对位置、测试子进程入口
    │   ├── services.ts、usecases.ts                   [移/改] 服务、流程与适配器装配
    │   └── session-access.ts                          [移/改] 绑定会话存在性和访问策略
    ├── domains/
    │   ├── worlds/                                    [移/改] index、routes、service、repository、types 及现有卡/文件实现
    │   │   └── operations/{import-world,manual-world-import,export-world,delete-world}.ts
    │   ├── sessions/                                  [移/改] index、routes、service、repository、run、schema、types、context-activation
    │   │   └── operations/create.ts                   [移] 原 create-session；开局事务与提交后通知
    │   ├── narrative/                                 [移/改] routes、narrative-query、index、execute、start、regenerate、model-call、events、types
    │   ├── context/                                   [移/改] index、prepare、prepare-reply-assist、types、diagnostics
    │   │   └── stages/{capture,activation,history,render,compact,assemble}/
    │   ├── reply-assist/                              [移/改] routes、index，保持独立受理与终态
    │   ├── state/                                     [移/改] index、routes、service、现有快照及校验；operations/update.ts 承接 query/update
    │   ├── presets/                                   [移/改] index、routes、service、repository、default、schema、types、operations/delete.ts
    │   ├── models/                                    [移/改] index、routes（含 providers）、service、repository、types、operations/{model-config,test-model}.ts
    │   ├── plugins/                                   [移/改] index、routes、service、repository、archive、package、stream-splitter、operations/{install,query-run-data}.ts
    │   ├── settings/                                  [移/改] index、routes、service、repository、types
    │   ├── themes/                                    [移/改] index、routes、service、archive、operations/import.ts
    │   ├── markdown-styles/                           [移/改] index、routes、service
    │   ├── credentials/                               [移/改] index、service、keychain
    │   ├── capabilities/                              [移/改] index、routes、tts/index
    │   ├── world-updates/                             [移/改] index、check、apply、read、downloads、protocol、context、types
    │   └── initialize/index.ts                        [移] 资源播种流程；监听、恢复和关停归 app/server
    ├── shared/
    │   ├── {context-strategy,model-task-tags,narrative-model,plugin-identity,prompt-template,stage-ui}.ts [移] 已复用的纯契约
    │   ├── turn-outcome.ts                            [移/改] 停止原因 schema、类型及纯判定
    │   └── model-result.ts                            [新] 从 model/client 提取的模型 finish/stop 类型
    ├── platform/
    │   ├── errors.ts、media-type.ts                   [移] 通用错误、文件 MIME 判定
    │   └── http/{response,pagination,multipart,origin,runtime-config,admission}.ts [移/拆] 传输工具及关停检查
    ├── infrastructure/                                [改引用] 技术实现沿用；model/client 引入共享结果类型
    ├── testing/{architecture.test,reader-contracts,fixtures,run-fixtures,...}.ts [改] 角色与入口测试、跨域测试支撑
    └── modules/、usecases/、routes/、http/、lib/ 及旧顶层入口 [删] 全部调用方迁移后移除

AGENTS.md                                               [改] 项目级目录和核心流程指引
docs/runtime/{server-http,server-narrative,server-events}.md、docs/reference/world-card.md [改] 现行边界和路径
apps/{desktop/src,android/runtime}/service.ts            [改] 嵌入式 startServer 入口
deploy/{server,credentials}.mjs                         [改] Linux 启动及凭据契约路径
scripts/{runtime-surfaces,runtime-vault,release-world}.ts [改] 公共 origin、凭据、发布能力入口
scripts/{world-card,world-card-checks,world-card.test,release-world.test,session-stage.test}.mts [改] 工具和测试导入
scripts/{stop,stop.test}.mjs                            [改] 启动进程路径识别和测试
plugins/tests/{portrait.test.mts,inn-fixture.mjs}       [改] 改用挂载应用与测试支撑入口
```

各域新建或调整的 index 只导出实际外部调用的符号。例如 sessions 合并后，存储层的 `CreateSessionInput` 与含 openingId 的创建命令输入同名，应对外保留语义清楚的命令输入名，底层输入若必需则显式另命名。不得把两个旧出口机械拼接。域内纯函数、schema 和 CLI 所需的包校验能力按当前调用方逐项核对。跨域 fixture 不挂在生产 index 上。

## 一致性与验证

| 流程 | 写入与可观察行为的验收条件 |
| --- | --- |
| sessions/create | 开局和可扮演角色联合校验。会话、初始快照、首轮消息同成同败。一次 session.created，无附带 run/state 事件 |
| state/update | 一个更新项一个同步事务，检查世界或会话写锁，按作用域调用 worlds/sessions 的写方法。提交后仅广播实际有效变化。历史 Run 的定点修改保持原有广播语义 |
| narrative 与 context | 受理先取 permit、持久化用户和 Run。context 在第一次 await 前捕获，摘要与 checkpoint 仍由 publishContext 复核并保存。结算校验 execution 身份、原子落库、释放原 permit 后发布终态。重生成继续清除目标 Run 的旧输出及对应插件记录 |
| reply-assist 与 TTS | 帮答共用会话受理锁，草稿只由发起方应用。TTS 通过调用方 HTTP 响应交付；二者的持久化和事件语义分别按现有测试核验 |
| worlds、updates、plugins、themes | 保留文件暂存/发布失败补偿、覆盖确认和身份复核。世界更新在获取写锁后再次核验来源与 revision，提交、释放锁后通知。主题安装失败只移除本次新建的阅读样式 |
| 启动与关闭 | 默认源码 dataRoot 仍指向仓库 data/。恢复中断 Run，再完成插件初始化、预设设置事务和世界安装，之后监听；启动版本检查仍于监听后触发。关闭时先完成已受理工作、SSE 和文件补偿再关库 |

实施按配套任务清单分批。验证使用现有函数测试、进程内 Hono 请求、typecheck 与 lint；路由匹配、表属主和 import 反例补在现有测试内。实际监听、设备运行和发行包安装应独立记录，不能用类型检查代替。迁移不需要 SQL 升版或数据转换，每批均可按代码提交整体回退。
