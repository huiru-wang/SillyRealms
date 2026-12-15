# Capability Image · 会话组件生图

**状态：已实施。** 世界组件和插件组件均可通过 `createCapabilities()` 返回的统一接口 `SRCapabilities.generateImages` 发起生图。服务端复用已有模型调用，按发起组件的归属整批发布图片。实现与验证记录见[任务清单](Capability%20Image任务.md)，组件调用示例见[组件 SDK 文档](../docs/sdk/07-components.md)。

## 复评基线与本次交付

| 层次 | 重构后的基线 `eae74c3` | 本次交付 |
| --- | --- | --- |
| 服务端模型域 | `modelOps.prepare('image', ...)` 固定型号、凭据、代理，读取参考图并校验型号参数。`modelOps.generateImages(prepared, signal)` 经 Pi 返回有序的图片字节、MIME 和可选文本 | 复用这两个内部方法。供应商适配与媒体内容校验继续由模型域负责。[模型实现](../apps/server/src/domains/models/operations/media.ts) |
| 会话组件 SDK | `models.list({task})` 已能筛选生图模型。生成调用目前有 `runAgent` 和 `tts`，参数发现仅支持 TTS | 新增 `useSRCapabilities().generateImages(input, controls?)` 和对应的输入、结果、事件类型。[舞台 SDK](../packages/sr-sdk/src/stage/capabilities.ts) |
| 宿主与 HTTP | 宿主已有组件 scope、取消传递与会话绑定；服务端已挂载 Agent 和 TTS | 新增桥接命令 `capabilities.generateImages`、同步路由 `POST /api/v1/capabilities/image` 和会话 image 事件。[宿主分发](../apps/web/src/stage-host/commands.ts) · [路由挂载](../apps/server/src/app/mount.ts) |
| 资源 | `openReference` 可读取平台资源，现有写入一次发布一个文件。`useSRAssetUrl` 可展示已发布的图片 | 新增每次调用的整目录原子发布，返回可展示、可再次作为参考的逻辑路径。[资源服务](../apps/server/src/module/assets/service.ts) · [资源 Hook](../docs/sdk/05-world.md) |

## 重构后的接入位置

- **能力对象。** `createCapabilities` 实现统一的 `SRCapabilities` interface，包含 `runAgent`、`tts`、`generateImages` 和 `models`。frame、组件加载器和命令绑定共用这个工厂，`useSRCapabilities()` 与 `CommandCall.capabilities` 共用同一契约。后续舞台模型能力也在这里声明并由工厂实现。图像的输入、结果、事件和限额定义在 image-contract。[工厂](../packages/sr-sdk/src/stage/capabilities.ts) · [Context](../packages/sr-sdk/src/stage/context.tsx) · [命令回调](../packages/sr-sdk/src/stage/commands.ts) · [加载器](../apps/web/src/frame/component-loader.ts)
- **世界组件绑定。** 世界 UI 已统一存入 `ui_json`。舞台投影提供 `ui` 与 `contentKey`；Web 从 `ui.stage_main`、`ui.stage_slots`、`ui.message_rules` 收集入口并编译，再由宿主按实际加载的模块分配 scope。Image 沿用这条绑定路径。世界预览和插件设置页可查模型目录，生图要求有效会话与组件绑定。[舞台投影](../apps/server/src/domains/worlds/projection.ts) · [舞台加载](../apps/web/src/features/worlds/stage-world.ts) · [scope 绑定](../apps/web/src/stage-host/component-scopes.ts)
- **世界写入保护。** 手动覆盖与在线更新现在共用 worlds 域的 `replaceWorld`。UI 编辑和整包替换都会更新 contentKey。生成用例在受理前用 `captureAssetOwner` 捕获快照和 contentKey，在世界写保护内、最终 rename 前再次检查。由 worlds 对外提供批量写入，capabilities 只调用资源服务。这样，即使更新后复用了同一组件 ID，更新前已受理的调用也无法把文件写进新版世界。[世界服务](../apps/server/src/domains/worlds/service.ts) · [共享替换用例](../apps/server/src/domains/worlds/operations/replace-world.ts) · [世界文件写入](../apps/server/src/domains/worlds/files.ts)

## Pi 接口与组件接口的对应关系

项目使用 `@earendil-works/pi-ai@1.5.0`。Pi 的入口是 `models.generateImages(model, context, options?)`，一次调用等待整批结果。组件方法取同一复数名称，单图调用也返回数组。模型选择、资源读写与错误交付采用 SR 的舞台契约。[Pi 1.5.0 生图文档](https://github.com/earendil-works/pi/blob/v1.5.0/packages/ai/README.md#image-generation) · [SR 模型域映射](../apps/server/src/domains/models/operations/media.ts)

| 组件传入或取得 | 服务端怎样对接 Pi |
| --- | --- |
| `modelConfigId`、`controls.signal` | 按已保存的连接选择 Pi 图像模型、凭据和代理，将有效取消信号传入模型调用。 |
| `prompt`、`references[].assetPath` 和 `role` | 把提示词和读出的图片组装成 Pi 的有序文本块、图片块。图片块携带 MIME 与 Base64。SR 为项目适配器在 metadata 中按图片顺序附加角色，供原图、参考图和蒙版的型号规则使用。 |
| `options`、`providerOptions` | 这两组生成参数由 SR 的适配器解释，经 metadata 传递。Pi 的调用选项另有鉴权、取消等用途。 |
| `result.images`、`result.text` | Pi 返回 `AssistantImages`。模型域检查 stopReason，成功时按顺序解码图片，把文本块按原顺序用换行拼接。能力层发布图片并交付资源路径。组件契约提供图片顺序和汇总文本，图文在 Pi 输出中的交错位置只存在于原始响应中。 |

## 新增的组件接口

```ts
type ImageOptions = {
  size?: {width: number; height: number};
  aspectRatio?: string;
  count?: number;
  seed?: number;
  negativePrompt?: string;
  outputMimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
};
type ImageInput = {
  modelConfigId: string;
  prompt?: string;
  references?: {role: 'source' | 'reference' | 'mask'; assetPath: string}[];
  options?: ImageOptions;
  providerOptions?: Record<string, Json>;
  directory?: string;
};
type ImageControls = {signal?: AbortSignal; timeoutMs?: number};
type ImageResult = {
  invocationId: string;
  model: {modelConfigId: string; providerId: string; modelId: string};
  result: {images: string[]; text?: string};
};
// 在 stage/capabilities.ts 定义，作为 createCapabilities 的显式返回类型
export interface SRCapabilities {
  runAgent(request: AgentRequest, controls?: AgentControls): Promise<TextResult>;
  tts(request: TtsInput, controls?: TtsControls): Promise<TtsResult>;
  models: {
    list(query?: {task?: ModelTask; limit?: number; cursor?: string; signal?: AbortSignal}): Promise<ModelConnectionPage>;
    describe(query: {modelConfigId: string; operation: 'tts'; signal?: AbortSignal}): Promise<TtsDescription>;
  };
  generateImages(input: ImageInput, controls?: ImageControls): Promise<ImageResult>;
}
```

`ImageOptions` 列出作者可选的公共字段，SDK 提供类型提示，HTTP 严格校验字段名和类型。字段省略时交给型号采用默认值。尺寸范围、宽高比、组合限制和输出格式按所选型号校验，例如 MOSI 只接受一张 PNG，MiniMax 支持 JPEG，但要求 size 与 aspectRatio 互斥。型号专属字段放在 `providerOptions`，例如有原图时 NovelAI 可使用 `strength`。对于没有注册 SR 图像选项映射的 Pi 型号，沿用模型域对非空选项及 mask 的拒绝规则。[MOSI](../apps/server/src/domains/models/providers/pi/mosi.ts) · [MiniMax](../apps/server/src/domains/models/providers/pi/minimax-cn.ts) · [NovelAI](../apps/server/src/domains/models/providers/pi/novelai.ts)

作者用 `models.list({task})` 选择配置，文生图使用 `text-to-image`，带参考图使用 `image-text-to-image`。组件通过 `useSRCapabilities().generateImages(...)` 调用，命令通过 `await call.capabilities.generateImages(...)` 调用。前者继承组件生命周期，后者继承命令 signal，并可叠加调用方 signal。每次调用有独立的 Promise 和服务端分配的 invocationId。组件传入 ImageInput；宿主从有效 scope 取得 binding，从当前会话取得 sessionId，在 HTTP JSON 正文中附加这两个字段和可选 timeoutMs。signal 通过请求取消链传递。路由严格校验字段并使用标准响应信封，SDK 向组件返回信封内的 ImageResult。

`result.images` 按模型域返回顺序排列。默认目录为 `generated`，自定义 directory 是属主根下的相对目录。返回路径如下，序号从 1 开始，扩展名按校验通过的 MIME 选择。组件可把任一路径传给 `useSRAssetUrl`，或原样用作下次调用的 `references[].assetPath`。

| 写入属主 | 第一张 PNG 的返回路径 |
| --- | --- |
| 当前会话的世界 | `sr-asset://assets/<directory>/<invocationId>/1.png` |
| 当前组件所属的插件 | `sr-asset://plugins/<packageId>/<directory>/<invocationId>/1.png` |

## 能力接口执行时序图

下图展示成功调用。SSE 发布到会话，HTTP 将结果返回发起调用的组件；两条通道的网络到达顺序独立。

```mermaid
sequenceDiagram
    participant C as 会话组件或命令回调
    participant K as createCapabilities 返回的能力对象
    participant H as 舞台宿主
    participant I as Image 路由与用例
    participant M as 服务端模型域
    participant P as Pi 模型注册表
    participant A as 资源服务与属主
    participant E as 会话事件
    C->>K: capabilities.generateImages(input, controls)
    K->>H: capabilities.generateImages（scope、参数、取消信号）
    H->>I: POST /api/v1/capabilities/image（注入会话和绑定）
    I->>I: 校验访问、属主、目标目录与产品限额
    I->>M: prepare('image', input, resources)
    opt 有参考图
        M->>A: 通过用例提供的读取器打开参考资源
        A-->>M: 经读取器限量的图片字节与 MIME
    end
    M-->>I: 已校验的模型请求
    I->>I: 重验绑定和取消信号
    I->>E: created
    I->>M: modelOps.generateImages(prepared, signal)
    M->>P: models.generateImages(model, context, options)
    P-->>M: AssistantImages（stopReason 与有序输出块）
    M-->>I: 有序图片字节与可选文本
    I->>A: 校验输出后整批暂存
    A->>A: 重验属主和目标后整目录 rename
    A-->>I: 已提交的有序资源路径
    I->>E: persisted（assets）
    I->>E: completed（result）
    I-->>H: HTTP 成功信封
    H-->>K: 依桥接请求 ID 返回结果
    K-->>C: Promise 返回 ImageResult
```

## 准入与资源归属

- **付费前校验。** 至少有非空提示词或一张参考图。提示词上限 8,000 个 Unicode 码点，参考图最多 4 张。显式 `options.count` 只接受 1～4 的整数，并继续满足型号约束。例如 MiniMax 的型号上限为 10，组件请求 5 张要在进入供应商前拒绝；MiniMax 和 NovelAI 也要求非空提示词。按原顺序映射参考图为模型域已有的 `{role, asset: {kind: 'worldAsset', uri: assetPath}}`。型号专属参数、mask 和图片内容继续由 prepare 校验。上述拒绝均为零次生成调用、零个 created。[MiniMax](../apps/server/src/domains/models/providers/pi/minimax-cn.ts) · [NovelAI](../apps/server/src/domains/models/providers/pi/novelai.ts)
- **参考图读取。** 仅接受平台 `sr-asset://` 路径。短路径 `assets/...` 或 `components/...` 相对当前世界解析；显式 `worlds/<worldId>/...` 和 `plugins/<packageId>/...` 沿用现有读取规则，可引用其他属主的可读图片。单图最多 10 MiB，单次输入总计最多 32 MiB。读取器按实际流入的字节累计，越限立即取消读取。图片内容需符合 PNG、JPEG 或 WebP。[资源解析](../apps/server/src/module/assets/service.ts) · [媒体校验](../apps/server/src/domains/models/providers/media.ts)
- **输出归属。** 宿主拒绝组件显式指定 owner、binding 或 sessionId。服务端校验会话访问；世界绑定核对会话的 worldId，组件身份由宿主 scope 提供。插件绑定还核对启用状态、实例和组件 ID，拒绝过期实例。准入时捕获世界资源版本或插件实例并校验目录与最终逻辑路径，提交前在属主保护范围内重验。目录沿用世界或插件的路径校验、世界保留名和符号链接防护。[调用方校验](../apps/server/src/domains/capabilities/caller.ts) · [世界资源属主](../apps/server/src/domains/worlds/service.ts) · [插件实例](../apps/server/src/domains/plugins/service.ts)
- **输出验收。** 结果必须有 1～4 张图，每张最多 10 MiB，整批输出最多 32 MiB。复用模型域的媒体签名校验，能力层限定图片 MIME、张数和字节数。供应商意外返回 5 张、音频、坏图或空批次时，整批失败。模型域通用大小保护继续适用；这里的产品输出限额用于判定最终可发布结果。

## 整批发布流程图

```mermaid
flowchart TD
    A[收到生成请求] --> B{准入与 prepare 通过？}
    B -->|否| R[返回错误，无事件、无供应商调用]
    B -->|是| C[重验绑定和信号]
    C -->|失效| R
    C -->|有效| D[发布 created，执行生成]
    D --> E{整批输出合格？}
    E -->|否或生成失败| S[发布一次 stopped，返回错误]
    E -->|是| F[顺序写入同卷私有暂存目录]
    F --> G{写完且提交前重验通过？}
    G -->|否| X[清理本次暂存，保留原目标]
    G -->|是| H{整目录 rename 到全新目标成功？}
    H -->|否| X
    X --> S
    H -->|是，即提交点| P[整批可读，发布 persisted 和 completed]
    P --> Q[HTTP 返回结果；回执丢失仍保留文件]
```

每次调用独占一个私有暂存目录。提交前验证取消信号、会话绑定、世界版本或插件实例、目录解析及冲突；在属主保护范围内把已写完的整批移入全新目录。失败只处理本次暂存。世界图片随完整世界包导出，世界替换及插件媒体沿用各自的资源生命周期。

**提交点是整目录 rename 成功。** 现有单文件测试覆盖了“发布成功后清理暂存失败，调用方收到异常，但文件已经可读”。批量发布要单独区分提交状态：提交后的清理异常记录为清理故障，保留成功结果，若 HTTP 仍连通则正常返回。启动时只回收能确认已废弃的私有批次，其他批次及世界导入暂存均保留。[单文件实现](../apps/server/src/platform/asset-file-write.ts) · [现有清理故障测试](../apps/server/src/platform/asset-file-write.test.ts)

## 事件、取消与断线

事件名为 `world.image.<phase>` 或 `<packageId>.image.<phase>`。公共载荷含 sessionId、invocationId、ownerKind、ownerId、componentId、单次递增的 seq 和毫秒时间戳 timestamp。成功顺序为 `created → persisted → completed`，persisted.assets 等于 result.images，completed.result 等于 HTTP 成功数据中的 result。受理后且提交前失败只发布一次 stopped，携带稳定的错误 code 和 reason，区分取消、超时、关服、供应商、无效输出、绑定、存储及内部错误。已提交的调用只走成功终态。

服务端默认期限 120 秒，最长 180 秒。桥接沿用长请求的回执缓冲时间，生图 Promise 排除在 frame 启动跟踪之外。组件取消、卸载或宿主绑定失效时取消对应生成 HTTP；服务端合并请求取消、期限和关服信号。已发给供应商的请求可能已经计费。[桥接计时](../apps/web/src/stage-frame-protocol.ts) · [启动跟踪](../apps/web/src/frame.tsx)

| 场景 | 组件可以依赖的行为 |
| --- | --- |
| 仅 SSE 掉线 | 生成 HTTP 独立继续，Promise 仍可返回结果；重新订阅只接收之后的事件。 |
| 生成 HTTP 在提交前中断 | 服务端收到取消后中止工作，已受理的调用走 stopped。重连不自动重发生成请求。 |
| 提交后 HTTP 回执丢失 | 文件已发布；在线订阅者仍可收到终态。组件若同时错过终态且没有保存路径，一期没有按 invocationId 找回结果的接口。 |

并发调用按 invocationId 区分。历史消息组件在点击时捕获 runId，并将该次 Promise 的结果关联到原消息。插件需要刷新后重显时，可在成功取得路径后用 `useSRPlugin().data` 自行保存关联；生图用例只发布文件和事件，不写剧情历史。[会话事件](../docs/sdk/03-events.md) · [插件私有数据](../docs/sdk/02-session.md)

## 实施边界与恢复

| 项目 | 判定 | 决策 |
| --- | --- | --- |
| 数据库 | 不涉及 | 沿用文件和实时会话事件，无任务表或数据迁移。 |
| 架构 | 涉及 | capabilities 编排，models 执行上游调用，assets 协调发布，worlds / plugins 守护各自的写入。 |
| 接口 | 涉及 | 新增 SDK、桥接、HTTP 与四种 image 事件。 |
| 依赖 | 不涉及 | 复用 Pi、现有文件系统、会话事件和资源 Hook。 |
| 安全 | 涉及 | 严格入参、会话与绑定校验、引用和输出限额、路径防护、提交前属主重验。 |
| 兼容策略 | 涉及 | 增量提供 image 接口；回归现有模型调用方、TTS 和资源单文件契约。 |

本期按同步生成、平台现有引用范围和调用方独占输出属主实施。图像参数发现、后台任务、事件回放及真实计费联调在本期范围之外。实现可决定批量写入函数签名和故障注入方式。回退时撤回新增入口，已发布图片仍可经资源 API 读取。实施验收使用临时工作区和模拟供应商。

## 计划文件树

以下是实施阶段预计新增或修改的文件。复评基线上的模型生图方法直接复用。

```text
packages/sr-sdk/
  src/image-contract.ts                         新增 · 输入、结果、事件与限额
  package.json、src/stage/index.tsx              修改 · 契约子路径与作者类型导出
  src/stage/capabilities.ts                      修改 · 定义 SRCapabilities，在已有工厂实现 generateImages
  src/stage/{context.tsx,commands.ts}            修改 · Hook、Context 与命令使用同一接口类型
  src/stage-contract.ts                         修改 · StageEvent 类型映射
apps/web/
  src/stage-host/commands.ts                     修改 · scope 绑定与 HTTP 映射
  src/frame.tsx、src/stage-frame-protocol.ts      修改 · 启动跟踪、长请求与取消
  src/i18n/locales/errors.ts                     修改 · 图像超时等新增错误的文案
  tests/                                        增加 · 舞台调用、取消、事件及引用再生成的测试
apps/server/src/
  domains/capabilities/{image,image-request}.ts   新增 · 准入、执行与事件
  domains/capabilities/{routes,index}.ts          修改 · HTTP 与能力域导出
  app/{usecases,mount}.ts                        修改 · 装配并挂载图像路由，接入启动清理
  platform/errors.ts                            修改 · 图像超时错误码
  module/assets/service.ts、platform/asset-file-write.ts
                                                修改 · 批次暂存、提交状态与废弃暂存清理
  domains/worlds/{service,files}.ts、domains/plugins/{service,media-files}.ts
                                                修改 · 属主内整目录提交
  domains/capabilities/image.test.ts             新增 · 付费边界、事件与 HTTP
  platform/asset-file-write.test.ts、module/assets/routes.test.ts
                                                修改 · 故障注入、重启与读取验证
AGENTS.md                                       修改 · 记录舞台模型能力统一通过工厂及其公开接口提供
docs/runtime/{server-http,server-events}.md       修改 · HTTP 与事件契约
docs/sdk/{02-session,03-events,05-world,07-components}.md
                                                修改 · 模型选择、事件、资源与组件示例
```
