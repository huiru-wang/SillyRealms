# 自定义模型连接技术方案（方案一）

方案一，已完成 Pi AI 1.5.0 本地可行性验证，产品功能尚未实施。配套 [任务与验收](tasks.md)。

## 1. 产品决策

沿用 OpenRouter 的操作习惯。一次添加保存一条可选模型连接，包含一个模型、一套请求参数和一份独立凭据。同站点添加第二个模型时重新填写地址与 Key。即使输入相同的 Key，修改、清除和删除也仅影响当前连接。代价是换钥需要逐条操作。

在「模型管理 → 添加连接 → 供应商」中增加固定选项「自定义（OpenAI 兼容）」。不增加供应商管理页、供应商表、共享凭据、远端目录缓存或独立 JSON 文件。连接名承担展示和区分站点的职责，例如「梨叙 · 日常剧情」。现有内置 OpenRouter 等条目继续使用内置目录。

| 表单项 | 行为 |
| --- | --- |
| 连接名称 | 沿用现有 name，建议用户写明站点和用途 |
| 协议 | 首期仅 OpenAI Chat Completions。高级设置可在新建时选择「旧版参数」，默认关闭 |
| Base URL | 填服务商给出的 API 根，如 https://relay.example/v1，预览最终请求地址 |
| API Key | 新建必填，密码框，不回显。每条连接重新输入 |
| 模型 ID | 手填或从「获取模型列表」选一个，保留大小写、斜杠和后缀 |
| 上下文窗口、最大输出 Token | 必填，128000 和 8192 只作占位示例，以站点说明为准 |
| 使用网络代理 | 复用 useProxy。发现和推理使用相同选择，受下文出站限制约束 |

保存后复用「测试连接」，提示可能计费。首次添加文本连接沿用填充空默认值的规则，其他情况不改变用户选择。测试成功只说明短文本可用。首次发送前提示中转站将收到实际对话、世界资料以及工具上下文。模型管理显示连接名、型号与站点主机，舞台、设置和插件继续用连接 ID 选择。

首期范围为公网 HTTPS、Bearer Key、文本输入输出和 SSE。先交付手填闭环，再增加可选模型发现。当前安装的 Pi 的 dist/api/openai-completions.js 使用 model.baseUrl 和 options.fetch，固定 stream=true，要求认证。暂不提供流式开关、免密本机服务、任意请求头、图片、语音、推理等级和其他自定义协议。内置能力保持原状。

## 2. 数据结构与身份

[现有连接表](../../apps/server/src/platform/models/store.ts) api_model_configs 增加四个可空列。复用 id、name、provider_id、model_id、use_proxy、task_tags_json 和时间戳。

| SQLite 列 | 管理 API | 自定义连接约束 |
| --- | --- | --- |
| base_url TEXT | baseUrl | 规范化 API 根，含必要路径前缀 |
| api_protocol TEXT | apiProtocol | 请求格式标识，限定为 `openai-completions` 或 `openai-completions-legacy`，均使用同一个 Pi 协议 |
| context_window INTEGER | contextWindow | 正安全整数，表示总上下文上限 |
| max_tokens INTEGER | maxTokens | 正安全整数，严格小于总窗口，表示输出上限 |

- 保留固定 provider_id 值 sr-custom，实施前验证与内置目录无冲突。它只标识来源，不对应独立记录。id 仍由服务端生成。内置四列全为 NULL，自定义四列全非空。严格请求校验与 SQLite CHECK 同时执行，显式检查 NULL。model_id 去首尾空白，拒绝空值、控制字符。task_tags_json 由服务端派生为单项 text-generation。
- [凭据模块](../../apps/server/src/platform/models/credentials.ts) 已按数据根、连接 ID、providerId 定位。沿用现有系统凭据库、按 ID 串行写入和凭据状态。数据库、草稿持久化、导出和日志均不保存明文 Key。
- 编辑允许改名、模型 ID、预算、代理和密钥。同一连接省略 apiKey 保留，显式 null 清除，新值只轮换本连接。清除后保留配置，调用前报告缺少凭据。
- 建议已保存的自定义连接固定地址和协议。更换站点或在内置与自定义间切换时新建连接，重新输入 Key 并主动切换会话，服务端也拒绝原地改站。原因是所有自定义连接共用来源标识，当前仅比较 providerId 的保留密钥规则会把旧 Key 发往新地址。现有内置之间的切换规则不变。未保存草稿更改地址、协议或来源时清空密钥与候选。
- 复用现有引用保护与分步保存语义。新建先写凭据再保存连接，保存失败可能残留无引用凭据。更新失败后重读配置和凭据状态，删除后清理凭据失败单独报告。无跨存储原子性保证，禁止自动重发模型请求。

## 3. 解析与调用

```mermaid
flowchart TD
    A[模型管理] --> B[连接表与系统凭据库]
    C[会话或设置的连接 ID] --> D[Models 读取连接]
    B --> D
    D --> E{来源}
    E -->|内置| F[ModelCatalog]
    E -->|自定义| G[协议与参数构造 Pi Model]
    F --> H[统一文本能力与预算]
    G --> H
    H --> I[bindText 与请求前复核]
    I --> J[requestPi]
    J -->|内置连接| K[现有 Models 实例的 streamSimple]
    J -->|自定义连接| L[Pi compat 的 streamSimple]
    L --> M[OpenAI Chat Completions]
```

[Models 入口](../../apps/server/src/platform/models/index.ts) 现在在创建时查目录计算标签，详情、requireText、bindText 和请求前复核也依赖目录。自定义连接可能有相同的 providerId 和 modelId，却使用不同地址、预算与凭据。新增按完整连接解析的入口，禁止仅用这两个字段反查自定义模型或缓存运行时对象。

1. 内置沿用 ModelCatalog 和已有媒体分支。自定义按协议构造独立 Pi Model，model.id 使用上游原始型号，provider 采用稳定的连接级标识 `sr-custom-<连接 ID>`，以区分跨站历史，公开配置 providerId 保持 sr-custom。验证 Pi 消息回放、观测和 SDK 映射，不把内部标识拿去查内置目录。
2. 统一从解析结果派生详情、标签、文本选项和推理等级。文本输入、reasoning=false、仅 off，预算来自连接。输出请求超过上限沿用现有报错，不能静默裁剪。缺少价格或用量时不宣称免费。工具按现有流程发送并校验，拒绝工具时明确失败，不删工具重试。
3. [请求链路](../../apps/server/src/platform/models/providers/pi.ts) 复用流式事件、取消和参数校验。绑定时记录影响语义的快照，发送前在 secrets.serial(id) 内重新读取，比较来源、型号、地址、协议、窗口和输出上限，变化返回 MODEL_CHANGED。密钥与代理按本次请求读取，在途请求不切换。禁止修改全局 Pi 注册表。Agent、预设、插件无需新增站点分支。

### 3.1 Pi 调用入口

本地验证使用 Node 22.23.2、`@earendil-works/pi-ai` 1.5.0、SR 的 `requestPi` 和回环 HTTP 模拟服务。只构造 Model 再调用 `builtinModels().streamSimple` 会在发出 HTTP 请求前失败。Pi 原始错误为 `Unknown provider: sr-custom-a`，SR 对外返回 `PROVIDER_ERROR`。

| 调用方式 | 实测结果 | 设计选择 |
| --- | --- | --- |
| 当前内置 Models 实例直接传未注册的 provider | 拒绝请求 | 继续服务内置连接 |
| 独立 createModels 实例注册 createProvider 并声明 API Key 认证 | 通过，空 auth 会失败 | 可行，首期无需维护额外注册表 |
| 从 `@earendil-works/pi-ai/compat` 导入 `streamSimple` | 按 model.api 分发，未注册的连接级 provider 可用 | 自定义连接采用此入口 |

Models 在解析完整连接时同时确定模型定义与调用入口。内置保留现有实例及方法绑定，自定义向 `requestPi` 传入只提供 `streamSimple` 的适配对象。两者共享短测试、正式请求、取消、用量和观测逻辑。显式传本连接 Key，缺失时提前失败。直连和代理都注入受控 fetch，避免代理选项覆盖目标校验。按来源一次选定入口，禁止失败后换入口重发。

### 3.2 请求参数兼容

Pi 的 compat 模块负责协议分发，模型上的 `model.compat` 负责序列化参数。两个层次独立。建议在既有四列内用 api_protocol 区分两个请求格式，由服务端白名单映射，避免用户直接编辑 SDK 参数。两种格式传给 Pi 的 `model.api` 始终是 `openai-completions`。

| 表单选择 | apiProtocol | Pi 设置与实际请求 |
| --- | --- | --- |
| 默认 | `openai-completions` | 沿用 Pi 默认设置。模拟站点收到 `max_completion_tokens`、`store: false` 和 `stream_options.include_usage: true` |
| 旧版参数 | `openai-completions-legacy` | 设置 `model.compat = { maxTokensField: "max_tokens", supportsStore: false, supportsUsageInStreaming: false }`，发送 `max_tokens`，省略 store 与 stream_options |

严格模拟端点拒绝默认请求并返回 HTTP 400，改用旧版参数后成功。该结果只覆盖上述参数组合。两种格式都使用 SSE。旧版参数可能无法取得用量，缺失时显示未知。若服务商拒绝默认参数，可提示用户核对文档并用旧版参数新建连接。沿用协议保存后固定的规则，不根据 HTTP 400 自动改参、重试或猜测站点能力。发现请求始终是 GET models。

### 3.3 验证证据与边界

| 场景 | 上轮临时探针结果 |
| --- | --- |
| 两条连接并发，型号同为 `vendor/new-model:custom` | 同一模拟服务不同路径分别收到正确的 Bearer 假密钥、原始型号及输出限制 55、73。自定义 fetch 确实被调用 |
| 流、采样与用量 | 回调依次得到「你」「你好」，temperature 0.6，输入 11、输出 2、总计 13。无用量时保持未知 |
| 限制与取消 | 超过输出上限在发请求前被拒绝。429 映射 PROVIDER_QUOTA，仅请求一次。流中取消返回 RUN_STOPPED |
| 工具调用 | 成功解析分片参数。带 `serialization: narrative` 的回传保留调用 ID 和工具结果，收到正常结束 |
| 严格 direct 回传 | 返回 MODEL_CAPABILITY_UNSUPPORTED。当前 [verifyPayload](../../apps/server/src/platform/models/providers/pi.ts) 逐项比较角色，SR 的 toolResult 与协议的 tool 存在差异。实施时用序列化断言定位，保持严格校验，禁止静默切换到 narrative 或丢弃工具结果 |

探针没有执行完整 Agent 会话、真实站点、跨域 HTTPS、实际代理、模型发现、数据库或浏览器流程。自定义 fetch 可注入不代表出站策略已经实现。严格 direct 工具回传保留为已知限制，若要改变其语义需单独评估。临时探针未纳入仓库，正式实现须补齐可重复运行的回归测试。

## 4. 管理接口与发现

沿用 [preferences.ts](../../apps/server/src/api/routes/preferences.ts) 的相对路由。自定义创建示例使用虚构地址与凭据占位符。

```json
{
  "name": "梨叙 · 日常剧情",
  "providerId": "sr-custom",
  "apiProtocol": "openai-completions",
  "baseUrl": "https://relay.example/v1",
  "apiKey": "<本次输入的密钥>",
  "modelId": "vendor/model-name",
  "contextWindow": 128000,
  "maxTokens": 8192,
  "useProxy": false
}
```

| 操作 | 契约 |
| --- | --- |
| GET /providers/models | 仅内置目录。自定义入口由宿主表单提供，目录加载失败也能手填 |
| POST /api-model-configs | 按来源严格校验。内置拒绝自定义字段，客户端不能指定标签 |
| PATCH /api-model-configs/:id | 合并旧值后重新校验，拒绝地址、请求格式或来源越界修改 |
| GET 列表、详情、文本选项 | 管理详情返回可编辑字段与凭据状态。列表、插件和文本选项显式投影，禁止直接展开数据库记录暴露地址 |
| DELETE、POST /api-model-configs/:id/test | 沿用现有删除保护、30 秒短消息测试和取消机制，不写历史 |
| POST /api-model-configs/discover | 新增，仅宿主管理端，使用下述二选一输入，返回候选 ID 与截断标记 |

发现支持两种互斥请求。新建或使用刚输入的 Key 时发送草稿 baseUrl、apiProtocol、apiKey、useProxy，不落库。编辑且未输入新 Key 时只传 configId 和当前 useProxy，服务端从该自定义连接读取固定地址、协议和凭据，禁止覆盖地址，禁止读取内置凭据。清除密钥待保存时禁用旧凭据发现。管理操作使用 management(c) 并核对宿主权限，不将这些能力开放给会话绑定端。

点击后只请求一次 GET {baseUrl}/models，提取 data[].id，去重并保留顺序。建议 10 秒、1 MiB、500 项上限，按实际响应流限长。切换参数或关闭表单时取消，忽略迟到结果。404、空列表、认证失败、限流、超时和格式异常分别提示。保留手填与已有预算，不猜测能力，不保存候选，不创建临时连接。发现成功与实际推理测试分别呈现。

## 5. 出站边界

- 仅接受规范 HTTPS 根地址。保留部署路径，去末尾斜杠，不补 v1，拒绝用户信息、查询、片段、异常编码及完整操作路径。示例最终路径为 /v1/models 与 /v1/chat/completions。
- 发现与 Pi 推理共用受控 fetch，限制目标、方法和路径，拒绝重定向。新建连接时检查所有 A/AAAA，排除非公网与映射地址，将校验结果绑定实际网络连接，保留 TLS 主机校验。参照 [OWASP 服务端请求防护](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)。
- 代理只使用宿主配置。远端解析无法保证目的限制时，须固定已验证目标并保留 TLS 校验或验证代理侧限制，否则明确拒绝，不自动直连。内置代理路径不变。
- 认证头与 Key 不进入管理响应、日志、错误、观测或 SDK。检查当前原始上游流事件记录，自定义观测仅保留必要字段并处理上游回显。区分地址、凭据、认证、配额、路径、代理、超时及流格式错误。

## 6. 发布、兼容与恢复

| 维度 | 判断 | 内容 |
| --- | --- | --- |
| 数据库 | 涉及 | 现有表增加四列，无新表 |
| 架构 | 涉及 | Models 按连接解析，保留核心执行边界 |
| 接口 | 涉及 | 扩展宿主管理契约，增加发现，保持 SDK 既有视图 |
| 依赖 | 不涉及 | 计划复用 Pi、Undici、Zod、SQLite 与系统凭据库 |
| 安全 | 涉及 | 任意外部地址、草稿密钥、代理和观测 |
| 兼容策略 | 待确认 | 建议显式 v7 到 v8 离线升级，单独批准 |

[当前代码](../../apps/server/src/infra/sqlite/application.ts) 与 [发行约定](../../docs/release/cutover.md) 均为 v7，严格校验版本，无自动迁移。仅给新库建表语句加列会导致同版本旧库缺列。建议发布时提升到下一可用版本，暂定 v8，application_id 不变。

先在独立空数据根验证。若批准保留 v7 数据，停服备份程序与整个数据根，在副本校验身份、版本及保留标识冲突，事务内增列并建立等价约束，旧行四列均为 NULL，最后更新 user_version。核对行数、连接 ID、外键、完整性、默认模型与会话引用。升级后保持原数据根绝对路径，确保凭据定位不变。失败保留原库，回退成对恢复旧程序与数据根，系统凭据变更单独核对。编写工具与实际迁移分别授权。若沿用当前新库切换策略，须明确旧库不能直接打开，禁止自动清空。

实施前确认两种请求格式及保存后固定的规则、换站新建规则、公网及代理边界、数据库升级路线。函数名、文案、样式和测试夹具可在契约内自行决定。

## 7. 计划文件树

相对仓库根，均为实施预估，无计划删除。

```text
apps/server/src/
  platform/models/
    store.ts                         修改，四列与读写校验
    index.ts、catalog.ts              修改，连接解析、能力、绑定复核
    providers/custom-chat.ts         新增，格式映射、Pi compat 入口和发现
    providers/pi.ts、transport.ts     修改，受控传输与观测
    errors.ts                        修改，错误映射
  infra/sqlite/application.ts        修改，版本门禁
  api/routes/preferences.ts          修改，管理接口与访问控制
apps/web/src/host/
  client/model-types.ts              修改，区分内置与自定义类型
  pages/models/
    ModelsPage.tsx、catalog.ts        修改，入口、草稿、详情与保存
    CustomModelFields.tsx            新增，协议参数与候选
    ModelsPage.module.css            修改，表单布局
tools/upgrade-models-v8.mjs          待确认新增，仅显式升级路线
tests/
  fixtures/model-server.ts           修改，模拟发现和 SSE
  model-agent.test.ts                修改，连接、分发、请求参数与工具回放
  product/pages.spec.ts              修改，浏览器流程
  release/restore.test.ts            修改，版本及恢复
docs/runtime/models-and-presets.md    修改，连接与凭据契约
docs/product.md                      修改，添加与测试流程
docs/release/cutover.md              修改，版本与恢复
AGENTS.md                            核心重构时核对，长期原则变化时更新
```
