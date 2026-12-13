# 方案二 · TTS、Image capability 与舞台 SDK

世界卡和插件按模型配置生成音频或图片。生成方将文件写入对应的世界素材目录或插件运行时媒体目录，返回路径。会话事件通过 invocationId 关联当前调用。

## 实施范围与现有依赖

| 事项 | 当前项目 | 方案二交付 |
| --- | --- | --- |
| 模型与舞台接口 | 模型域已提供 prepare、TTS、生图及 TTS describe | 后续补生成入口、参数查询及 TTS 列表筛选 |
| 资源读写 | 已有按路径读取世界和插件文件的路由与 Hook | 写入复用独立资源模块，生成只返回文件路径，平台不保存生成记录 |
| 调用与事件 | 已有会话 EventHub、SSE、舞台桥接和叙事事件 | 增加分能力的 created / persisted / completed / stopped、SDK 事件类型、媒体命令超时与取消。执行标识只有 invocationId；断线不能查询执行历史，重新提交会独立执行 |
| 叙事状态与官方插件示例 | 现有轮后状态计算异步运行，runData 是独立的插件业务存储 | 更新作者文档、调用示例和验收用例，明确历史消息归属及依赖状态时的触发条件。示例中的自动生成策略由使用能力的插件选择，本期不安装或启用自动生成插件 |

本期不引入轮后计算完成事件、平台级按轮自动生成、媒体执行表或结果查询、模型参数配置页。媒体接口不接收 `runId`，不创建叙事 Run，不写入世界状态或叙事用量。现有状态更新器、叙事结算及其事件的说明用于解释时序，不是待实施改造。修改这些边界须先更新方案与任务清单。

[资源读取方案](./生成文件读取方案.md)定义展示入口；[分阶段方案](./生成结果存储与TTS和Image接入方案.md)定义文件交付与模型接入顺序。

## 参数由谁构建

| 模块 | 输入、输出与职责 | 采用这一边界的原因 |
| --- | --- | --- |
| 世界卡或插件 | 选择 modelConfigId、输入和可选的相对 directory | 调用方确定音色、风格、尺寸与蒙版，型号专属字段放入 providerOptions |
| SDK 与 capability | 保留字段、嵌套值和引用顺序，宿主补充会话与绑定。服务端向模型域注入 `resolveRef`，负责分配执行标识、发布结果及通知 | 模型差异已由方案一处理，在这一层再次按服务商分支会产生两套映射 |
| 模型域 | `prepare('tts' 或 'image', input, {signal, resolveRef})` 按配置取得型号与凭据，校验用途、字段与引用，返回本次调用的准备结果。TTS 的 `describe(configId, 'tts')` 从相同规则导出输入 JSON Schema | 调用准备成功后才进入付费执行。模型参数值只对当前调用生效 |
| 模型适配器与 Pi | capability 按能力分别执行 `modelOps.synthesizeSpeech(preparedTts, signal)` 或 `modelOps.generateImages(preparedImage, signal)`。适配器构建上游字段、处理鉴权与响应。生图通过共享 Pi registry 分发 | 两个方法分别是整个 TTS 和 Image 模型族的通用执行入口。前者返回 `{bytes, mimeType}`，后者返回 `{images: [{bytes, mimeType}], text?}` |

以上模型域入口已在[方案一实现](../apps/server/src/domains/models/operations/media.ts)。舞台组件使用下述拟新增 SDK；服务端消费归一化字节，组件无需构造上游 HTTP 请求或解析供应商返回的 URL、Base64、事件流。

## SDK 与 HTTP 契约

SDK 入口为 useSRCapabilities()，命令处理函数内亦可用已绑定的 capabilities。通过 capabilities.models.list({task}) 选出保存的连接并传其 id。SDK 接受模型、内容和本次的持久化选项，宿主从当前会话和组件 scope 注入 sessionId、binding。controls 可含 `signal`、`timeoutMs`。每次提交都是独立调用。SDK 将 HTTP 响应交给发起这次调用的 Promise。

~~~ts
type MediaControls = { signal?: AbortSignal; timeoutMs?: number };
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type TtsInput = {
  directory?: string;
  text: string;
  textFormat?: 'plain' | 'ssml';  // 仅向声明该字段的型号传值
  modelConfigId: string;
  voiceId?: string;
  options?: { language?: string; speed?: number; outputMimeType?: string; sampleRateHz?: number };
  providerOptions?: Record<string, Json>;
};
type ImageInput = {
  directory?: string;
  modelConfigId: string;
  prompt?: string;
  references?: { role: 'source' | 'reference' | 'mask'; assetPath: string }[];
  options?: {
    size?: { width: number; height: number }; aspectRatio?: string;
    count?: number; seed?: number; negativePrompt?: string; outputMimeType?: string;
  };
  providerOptions?: Record<string, Json>;
};
type AssetPath = string;
type SelectedModel = { modelConfigId: string; providerId: string; modelId: string };
type SpeechOutput = { audio: AssetPath };
type ImageOutput = { images: AssetPath[]; text?: string };
type TtsResult = { invocationId: string; model: SelectedModel; result: SpeechOutput };
type ImageResult = { invocationId: string; model: SelectedModel; result: ImageOutput };

capabilities.tts(input: TtsInput, controls?: MediaControls): Promise<TtsResult>
capabilities.generateImage(input: ImageInput, controls?: MediaControls): Promise<ImageResult>
~~~

| HTTP | 请求业务字段 | 成功结果 |
| --- | --- | --- |
| POST /api/v1/capabilities/tts | TtsInput。首版传 text；voiceId 的必填性由模型和输入组合决定。 | 200，data 为 TtsResult，恰好一个音频。 |
| POST /api/v1/capabilities/image | ImageInput。文生图要求非空 prompt；带图模式按 image-text-to-image 校验；支持仅图片输入的模型可以省略 prompt。 | 200，data 为 ImageResult，至少一张图片，顺序沿用供应商结果。 |
| GET/HEAD /api/v1/assets/worlds/:worldId/assets/<path> | 现有世界包调用方同批迁到统一入口。原世界资源 GET/HEAD 路由下线，无别名或重定向。 | 图片或音频内容。 |
| GET/HEAD /api/v1/assets/plugins/:publisher/:name/<path> | 按实际相对路径读取该插件运行时媒体。 | 文件内容，音频支持单区间 Range。 |

展示使用 useSRAssetUrl(assetPath)。跨世界展示时使用带所属世界 ID 的路径，插件路径带 publisher/name。HTTP 成功返回给本次调用的 Promise。

两种生成请求的顶层公共字段为 sessionId、binding、可选 timeoutMs，以及上表的业务字段。binding 只接受当前世界组件或有效插件实例，形状沿用现有协议。系统调用没有指定存储属主，首版不开放；无会话的管理预览或插件设置页仍可列目录。未知字段拒绝。HTTP 生成成功沿用 {success:true,errorCode:null,errorMessage:'',data:…}，失败沿用项目 JSON 错误信封，SDK 对成功响应解包。本期使用同步请求直到发布完成；scope 失效、组件卸载、命令取消、断连、超时和停服的信号一路传至适配器。同步调整 frame 默认 30 秒的命令时限及启动跟踪规则，媒体调用使用统一的执行期限，避免仍在生图时前端提前结算。

~~~json
{
  "sessionId": "session-1",
  "binding": {"kind":"plugin","packageId":"author/reader","instance":"installed-instance","componentId":"Reader"},
  "modelConfigId": "voice-connection",
  "text": "欢迎回来。"
}
~~~

### 持久化目的地与结果读取

省略 `directory` 时默认写入 `generated/`。每次调用按输出顺序保存文件，扩展名取自实际媒体格式。世界组件写入包内 `assets/`，插件组件写入其运行时 `media/`。同一张生成图片保存到 `portraits/npcs/` 后，可通过返回的路径立即展示。资源模块只负责文件读写，平台不持久化生成记录。

## 不同模型的输入和参数

TTS 调用方可以通过拟增的 `capabilities.models.describe({modelConfigId, operation:'tts'})` 查看必填字段、枚举、范围和互斥条件；`requestSchema` 描述业务输入，配置 ID 作为外层选择字段。本期新增只读模型配置接口 `GET /api/v1/api-model-configs/:id/parameters`，由宿主调用；响应 data 为模型域 describe 的 modelConfigId、providerId、modelId、operation、schemaVersion、requestSchema。SDK 的 `models.list` 补齐 `text-to-speech`。Image 继续使用 Pi 目录与模型域的输入校验；具体图像适配器支持的参数以其公开约定为准，首版不承诺图像参数发现。

例如 MiMo 音色设计款要求风格，克隆款要求参考音频，MiniMax 国内语音可选择单个音色或一组混音权重。调用方负责选值。设计款如何把风格变成 user 消息、把台词变成 assistant 消息，以及如何取得 WAV 字节，全部由[MiMo 适配器](../apps/server/src/domains/models/providers/tts/xiaomi.ts)负责。首版 TTS 接受文本，部分豆包型号还接受 SSML。SDK 只透传已声明的参数。错误字段在请求上游前由模型域拒绝。

~~~ts
// voiceDesignId 对应 mimo-v2.5-tts-voicedesign
await capabilities.tts({
  modelConfigId: voiceDesignId, text: '船靠岸了。',
  providerOptions: { style: '平静、略带沙哑的成年旁白' },
});

// mossId 对应 moss-image-sft-1.0
const { result } = await capabilities.generateImage({
  modelConfigId: mossId, prompt: '一位守塔人的半身肖像，背景是雨后的海港。',
  directory: 'portraits/npcs',
  options: { size: { width: 512, height: 512 }, count: 1 },
});
setImagePath(result.images[0]);
~~~

面向多种图像型号的组件可只传提示词及必要引用。需要指定型号特色功能时，调用方按该适配器约定传入，例如 MOSI 的 `providerOptions.guidanceScale`。普通 Pi 模型可能只支持基础输入，未知字段应把模型域的错误返回给调用方。参数映射与协议测试沿用方案一，方案二重点验证参数透传、引用读取和结果交付。

## 插件交付与读取

生成和展示均可独立于叙事轮次。历史消息按钮从发起操作的消息所属轮次取得输入。

### 叙事、状态与媒体的时序

主叙事成功结算后发布 `run.completed`。有尾条目时服务端再发布内部 `run.state_update.requested`，它被会话 SSE 过滤。后台可以在下一轮已开始后才提交前一轮的变更；同一轮的有效更新在一次事务中提交，再逐项发布 `state.changed`。空更新、同值或未成功写入时都没有对应的变更通知。系统 Agent 的 `sr.run.completed` 表示该次文本调用结束，不能证明状态已提交。详见[叙事结算](../apps/server/src/domains/narrative/runs.ts)、[状态更新器](../apps/server/src/domains/capabilities/run-state-update.ts)和[会话 SSE](../apps/server/src/infrastructure/events/session-events.ts)。

| 调用入口 | 插件确定目标轮的方式 | 何时调用模型 |
| --- | --- | --- |
| 历史消息下的朗读或生图 | 渲染该消息的 `Run.id`。SDK 的 `Message` 本身没有 runId，按钮从所属 Run 取得 | 点击即可使用该消息的正文。独立试听可省略轮次关联 |
| 主叙事结束后使用已定稿内容 | 只订阅精确事件 `run.completed`，取 `event.data.runId` | 事件到达后即可使用该轮正文；若按此时状态生成，则显式查询 `{scope:'run', runId}`，以读取当时已提交的值构造输入 |
| 某轮的指定状态变化后生图 | 订阅 `state.changed`，匹配 scope、明确的 runId 和相关路径；路径判断含相关父子路径和整域刷新 | 插件决定哪些变化应生成。对“一轮一个插图”的业务动作，接受第一个匹配事件时先标记已触发，再按该轮重读所需字段并生成。同一批后续字段通知只刷新显示 |
| 明确作用于最新轮的工具栏按钮 | 仅此类入口在点击时捕获 `session.latestRunId` | 生成期间即使切换到下一轮，仍使用已捕获的目标 |

上表的“状态变化后生图”是插件可选的业务示例，触发标记属于当前监听实例。它不保证跨刷新、断线或多个实例恰好生成一次。未携带目标 runId 的状态通知不能驱动这个指定轮次的示例。无变化时该示例不会生图。需要“每一轮无论有无变化，都在轮后计算结束时生成”的业务，目前没有相应的公开完成信号，本期也不以延时、轮询或匹配 `*.completed` 模拟。
媒体的 persisted 表示文件已经发布。媒体事件不会触发叙事状态更新。

同一套交付规则适用于音频和图片。

```mermaid
flowchart LR
  M["模型域返回字节"] --> D{"调用时选定的目标"}
  D -->|世界持久文件| W["整批写入世界 assets 下的默认或指定目录"]
  D -->|插件持久文件| P["整批写入插件运行时媒体根下的默认或指定目录"]
  W --> U["返回包内 assetPath"]
  P --> R["返回带插件归属的文件路径"]
```

### 事件与调用关联

两种能力通过现有 `GET /api/v1/sessions/:id/events` 发布事件。事件名为 `{prefix}.{tts|image}.{阶段}`。世界组件使用 `world` 前缀，插件组件使用实际绑定的插件包 ID。宿主桥接 SSE，SDK 按精确事件名订阅。只展示结果的组件可以只订阅对应的 `completed`；需要更新持久素材列表的组件可独立订阅 `persisted`。

所有事件的 `data` 都有公共字段 `sessionId`、`ownerKind`、`ownerId`、`componentId`、`invocationId`、`seq` 和 `timestamp`（Unix 毫秒）。`seq` 从 1 开始，按本次调用实际产生的事件递增。

| 阶段 | 公共字段之外的 data | 触发条件 |
| --- | --- | --- |
| `created` | 无 | 通过准入，服务端为本次执行分配 invocationId |
| `persisted` | `assets: string[]` | 整批文件均已写入且可读取。每次调用一次，保持输出顺序 |
| `completed` | `result: SpeechOutput` 或 `result: ImageOutput` | 成功终态，整批引用已可读。`result` 包含音频引用，或有序图片引用及模型返回的可选 `text` |
| `stopped` | `reason`、`code` | 调用受理后，在成功提交前取消、超时、模型失败或整批发布失败时产生的终态 |

| 场景 | 同一次调用的完整事件序列 |
| --- | --- |
| 默认目录或指定目录保存成功 | `created(1) → persisted(2) → completed(3)` |
| 已受理，执行失败或保存失败 | `created(1) → stopped(2)` |
| 准入失败 | HTTP 返回错误，不产生 SSE 事件 |

completed.data.result 与 HTTP 成功响应的 data.result 相同。两个通道的到达顺序独立，均只传递文件路径及约定的调用字段。

**并发调用。** 发起请求的组件用每次调用自己的 Promise 将结果关联到台词、按钮或 Run。会话订阅者按来源和组件筛选事件，再按 `invocationId` 归组、按 `seq` 区分阶段。HTTP 响应与 SSE 可以先后到达。对于同一组件发出的多个同类请求，响应返回前，仅凭广播事件无法判断某个执行属于哪次点击；组件应等待对应 Promise，不能按事件到达顺序猜测。展示整个插件的生成动态或刷新素材列表时，可以直接使用 SSE，无需知道发起按钮。

**断线。** 插件可继续使用已收到的结果引用；HTTP 和 SSE 都丢失时，本次结果可能无法取回。平台不保存可供查询的媒体执行记录。SDK 不自动重发生成请求；用户再次生成会取得新的 `invocationId`，并可能再次计费。

#### 官方插件事件示例

以下展示官方插件在成功、失败和取消时的会话事件。

~~~ts
const base = (ownerId, componentId, invocationId, seq, timestamp) =>
  ({ sessionId, ownerKind: 'plugin', ownerId, componentId, invocationId, seq, timestamp });
const t = (seq, ms) => base('sillyrealms/tts', 'VoicePlayer', ttsId, seq, ms);
const i = (seq, ms) => base('sillyrealms/image', 'ImagePanel', imageId, seq, ms);

const audioRef = `sr-asset://plugins/sillyrealms/tts/generated/${ttsId}/1.wav`;
const [firstRef, secondRef] = [1, 2].map(n =>
  `sr-asset://plugins/sillyrealms/image/generated/${imageId}/${n}.png`);
const savedSpeechEvents = [
  { event: 'sillyrealms/tts.tts.created', data: t(1, started) },
  { event: 'sillyrealms/tts.tts.persisted', data: { ...t(2, committed), assets: [audioRef] } },
  { event: 'sillyrealms/tts.tts.completed', data: { ...t(3, ended), result: { audio: audioRef } } },
];
// Image 整批保存成功，模型同时返回了文本
const images = [firstRef, secondRef];
const savedImageEvents = [
  { event: 'sillyrealms/image.image.created', data: i(1, started) },
  { event: 'sillyrealms/image.image.persisted', data: { ...i(2, committed), assets: images } },
  { event: 'sillyrealms/image.image.completed', data: { ...i(3, ended), result: { images, text: modelText } } },
];
// 以下各自接在对应的 created 之后，构成独立的失败场景
const cancelled = { event: 'sillyrealms/tts.tts.stopped', data: { ...t(2, ended), reason: 'cancelled', code: 'RUN_STOPPED' } };
const failed = { event: 'sillyrealms/image.image.stopped', data: { ...i(2, ended), reason: 'provider_error', code: 'PROVIDER_ERROR' } };
~~~

发布成功后，浏览器按路径加载图片或音频。

### 插件调用流程

```mermaid
flowchart TD
  A["插件按需订阅本会话媒体事件"] --> B["调用 capabilities.tts 或 generateImage"]
  B --> C["宿主注入 sessionId 和绑定，服务端校验并分配 invocationId"]
  C --> D{"受理后发布 created，按操作分发"}
  D -->|tts| E["指定配置和凭据 → TTS 适配器 → 音频"]
  D -->|image| F["指定配置和凭据 → Pi registry.generateImages → 图片块"]
  E --> G["校验格式和大小，整批写入对应目录"]
  F --> G
  G --> BATCH{"整批已可读"}
  BATCH --> SAVE["SSE persisted 带文件路径"]
  SAVE --> H["SSE completed 带 result"]
  BATCH --> I["HTTP 200 返回 result"]
  H --> K["插件动态按 invocationId 展示"]
  I --> V["发起请求的 Promise 更新对应按钮"]
  K --> L["useSRAssetUrl 解析 assetPath 后渲染 img 或 audio"]
  V --> L
  L --> N["浏览器加载图片或音频"]
  C -.-> Q["准入失败走 HTTP；执行失败发 stopped，无可见半成品"]
```

### 插件调用时序

```mermaid
sequenceDiagram
  participant P as 插件组件
  participant H as 宿主 / SDK
  participant E as 会话 SSE / EventHub
  participant C as 媒体 capability
  participant M as 模型域
  participant T as TTS 适配器
  participant I as Pi registry
  participant S as 资源文件存储
  H->>E: 建立已有的会话 SSE
  P->>H: 按需订阅精确事件名
  P->>H: tts(input, controls) 或 generateImage(input, controls)
  H->>C: POST + sessionId、binding
  C->>C: 校验绑定与目标目录
  C->>M: 按配置准备模型、校验参数和引用
  C->>C: 受理并分配 invocationId
  C->>E: created 携带 invocationId
  alt TTS
    M->>T: synthesize(模型、规范化输入、apiKey、signal)
    T-->>M: 完整音频字节与 MIME
  else 生图
    M->>I: getModelOfType + generateImages(model, context, options)
    I-->>M: AssistantImages，含 stopReason 及有序 output
  end
  M-->>C: 归一化的媒体结果或错误
  alt 生成和整批发布均成功
    C->>S: 校验整批并发布文件
    par 事件到达
      opt 持久化成功
        C->>E: persisted 公共字段和 assets
        E-->>H: SSE JSON
        H-->>P: 已订阅的素材列表更新
      end
      C->>E: completed 公共字段和 result
      E-->>H: SSE JSON
      H-->>P: 事件回调
    and 调用返回
      C-->>H: HTTP 200，TtsResult 或 ImageResult
      H-->>P: 既有 Promise 完成
    end
    loop 每个需要展示的文件
      P->>P: 用 useSRAssetUrl 解析 assetPath，将 URL 设为标签 src
      P->>S: 浏览器直接请求展示 URL
      S-->>P: 文件内容和 MIME
    end
  else 已受理后失败或取消
    C->>S: 回收未发布批次
    C->>E: stopped(invocationId, reason, code)
    C-->>H: HTTP 错误信封
    H-->>P: 按原调用结算错误
  end
```

## 伪码

以下 helper 表达实现职责，公开 SDK 以契约表为准。模型查找以服务端保存配置为准，不接受调用方传入 endpoint 或密钥。

~~~ts
async function generateMedia(operation, req, signal) {
  const owner = await resolveExistingStageCaller(req.sessionId, req.binding);
  const { directory, ...modelInput } = req.input;
  const target = await resolveDeliveryTarget(owner, directory);
  const prepared = await modelOps.prepare(operation, modelInput, {
    signal, resolveRef: (ref, active) => readMediaRef(req.sessionId, owner, ref, active),
  });
  const call = { sessionId: req.sessionId, owner, invocationId: crypto.randomUUID(), seq: 0 };
  publishBestEffort(call, 'created', {}); // seq 仅在本次执行中递增
  let response;
  try {
    const media = operation === 'tts'
      ? await modelOps.synthesizeSpeech(prepared, signal)
      : await modelOps.generateImages(prepared, signal);
    // 全部文件写入成功后交付路径。
    response = await publishValidatedBatch(target, call, media, owner, signal);
  } catch (error) {
    // publishValidatedBatch 负责清理未提交的文件。
    publishBestEffort(call, 'stopped', publicStopDetails(error));
    throw toPublicError(error);
  }
  // 只在首次提交后通知，按顺序分配 seq。发送故障独立记录，HTTP 仍返回已提交结果。
  publishBestEffort(call, 'persisted', { assets: outputAssets(response.result) });
  publishBestEffort(call, 'completed', { result: response.result });
  return response;
}
~~~

~~~ts
// 组件级订阅可刷新整个插件的素材列表。
const session = useSRSession(), cap = useSRCapabilities();
const off = session.events.subscribe(ownPersistedEventNames, event => {
  if (matchesBoundCaller(event)) upsertGallery(event.data.invocationId, event.data.assets);
});
viewLifetime.onDispose(off);

// 历史消息按钮由所属 Run 提供 id。每个 Promise 保留本次点击的目标。
function readMessage(run, message, signal) {
  return start(message.id, run.id, 'tts', { modelConfigId: voiceIdForPlugin, text: message.content }, signal);
}
async function start(buttonId, targetRunId, operation, input, signal) {
  let response;
  try {
    response = operation === 'tts'
      ? await cap.tts(input, {signal})
      : await cap.generateImage(input, {signal});
  } catch (error) {
    showButtonError(buttonId, error);
    return;
  }
  showButtonResult(buttonId, targetRunId, response.result);
}
function outputAssets(result) {
  return 'audio' in result ? [result.audio] : result.images;
}
~~~

**按状态触发生图的作者示例。** 以下伪码只描述一个已启用此行为的插件：同一挂载实例对选定轮次的一项插图动作至多发起一次调用。生成失败时由用户决定是否手动重试。普通朗读插件无需这个监听器。

~~~ts
const state = useSRStateAPI();
const started = new Set(); // 保存在本次组件挂载期间，例如 React ref
const offState = session.events.subscribe(['state.changed'], ({data}) => {
  if (data.scope !== 'run' || data.runId !== targetRunId || !targetRunId) return;
  if (!affectsInputPaths(data.path, ['weather', 'place']) || started.has(targetRunId)) return;
  started.add(targetRunId); // 在第一次 await 之前占住本轮的这项业务动作
  void drawForRun(targetRunId).catch(showStateReadError);
});
async function drawForRun(runId) {
  const fields = await state.query({scope: 'run', runId}, ['weather', 'place'], {signal});
  await start(sceneButtonId, runId, 'image', buildSceneInput(fields), signal);
}
viewLifetime.onDispose(offState);
~~~

## 生命周期与故障处理

文件生命周期与所属目录一致。世界素材随包导出和替换，插件媒体位于插件安装目录以外。并发生成使用独立的目标路径。
- 首版限制为 TTS 4,000 字符、提示词 8,000 字符、4 张参考图或输出、10 MiB/文件及 32 MiB/批次。默认执行期限为 TTS 60 秒、生图 120 秒，上限 180 秒。
- SSE 连接的重连独立于正在生成的 HTTP 请求。生成请求本身的取消、scope 失效、超时和停服按原契约中止执行；响应丢失可能和成功提交同时发生，已发布的文件按既定生命周期保留。调用不创建叙事 Run，不计入叙事 Token 面板。

## 计划文件树

服务端、SDK、舞台、文档和验收文件按[分阶段方案的文件树](./生成结果存储与TTS和Image接入方案.md#计划文件树)实施。具体任务见[方案二任务](./TTS与Image能力接口任务.md)。
