# SR 文本转语音模型接入

核对日期为 2026-12-07。首期建议由 Server 直接接入 MiniMax 国内同步语音接口，提供模型选择、配置保存、同步与流式音频输出和真实合成检测。第一款默认验证 `speech-2.8-turbo`，同协议覆盖 `speech-2.8-hd`。本次已增加任务标签，服务商接入为后续实施范围。会话朗读、角色音色选择与插件接口另行设计。

## Pi 的支持范围

仓库锁定 `@earendil-works/pi-ai@1.5.0`。该版本的 `ModelTypeMap` 包含 `chat`、`image`、`classifier`。聊天流交付助手消息，图像生成和分类各有专用操作，公开类型没有合成语音的操作和音频结果。SR 的 `ModelClient.stream` 同样消费聊天消息。SR 的应用模型目录已能向 Pi 目录补充指定服务商和模型 ID，可以用相同机制登记语音模型，由语音适配器负责执行。[Pi v1.5.0 类型定义](https://github.com/earendil-works/pi/blob/v1.5.0/packages/ai/src/types.ts) · [SR 目录合并](../apps/server/src/infrastructure/model/catalog.ts)

## 第一批型号与配置流程

首批使用项目已有服务商分组 `minimax-cn`。官方把 `speech-2.8-turbo` 定位为侧重生成速度的型号，把 `speech-2.8-hd` 定位为侧重自然听感和情绪表达的型号。两者使用相同的国内同步语音 HTTP 协议，一套适配器即可验证两个独立的模型配置。实际延迟和音质由账号实测记录。[官方型号目录](https://platform.minimax.cn/docs/guides/models-intro) · [同步语音 API](https://platform.minimax.cn/docs/api-reference/speech-t2a-http)

用户在现有「模型 → 新建配置」选择 MiniMax CN 和具体型号，表单随选择展示该型号的 TTS 规格。用户填写连接名与 API Key，保存后可从列表打开详情、修改名称、更新密钥或显式检测。详情通过已保存的 providerId/modelId 匹配同一个目录条目。配置的用途标签由服务端派生，凭据沿用现有凭据服务。保存、打开详情和刷新都只读写本地配置；只有点击检测才发起一次合成。

本阶段把“详情给出参数”定义为展示型号的规格、可用控制及检测实际使用的输出参数。用户保存的是模型连接。一条连接可以合成不同音色、语速的音频；这些实际取值随单次请求传入。可以在同一工作区为同一型号保存使用不同凭据或不同名称的连接。首批无需为音色或语速扩展数据库。

## 配置详情页

| 区域 | 首版展示 | 数据来源 |
| --- | --- | --- |
| 连接 | 用户命名、服务商、准确型号、文本转语音标签、凭据状态 | 已保存配置及凭据状态 |
| 模型规格 | 文本输入、音频输出、单请求文本少于 10,000 字符、同步语音 HTTP 协议 | 服务端按型号返回的目录元数据 |
| 可调语音参数 | 音色 ID、语速、音量、音调。对应 MiniMax 的 speed 范围 0.5–2、vol 范围 (0, 10]、pitch 为 −12 至 12 的整数。保留合法的 0 音调 | 类型化的语音规格，同一份范围用于适配器校验与界面展示 |
| 输出与检测 | 首版提供同步 MP3 和流式 MP3，显示该型号的原生输出模式及可能的降级行为。检测参数为 32 kHz、128 kbps、单声道，语速 1、音量 1、音调 0。页面标为“检测使用”，音色为系统音色“青涩青年” | SR 适配器明确发送的参数 |

MiniMax 的“同步语音合成”HTTP 接口一次接收完整文本，响应可一次返回音频，也可随生成过程增量返回。首批两个型号均按这两条原生路径接入。文档以字符描述长度限制，界面保留其严格小于的语义。服务商参数采用公开规格；检测参数是 SR 的具体选择。[同步语音 API](https://platform.minimax.cn/docs/api-reference/speech-t2a-http) · [MiniMax 语音设置范围](https://platform.minimaxi.com/document/T2A%20V2?key=66719005a427f0c8a5701643) · [系统音色目录](https://platform.minimax.cn/docs/faq/system-voice-id)

在现有目录模型类型增加可选的、按型号和适配器版本描述的 `tts` 规格（输入长度上界及是否含端点、可用控制与范围、输出格式、执行模式、检测参数），从 `GET /api/v1/providers/models` 返回。现有详情和新建/编辑弹窗均使用 ModelMetadata，按所选型号的 tts 字段显示语音规格。检测预设与后端适配器共用声明。保持当前目录加载失败、退役型号的已存配置可以查看或修复名称和密钥的行为，缺少型号规格时提示不可用。[模型页面](../apps/web/src/features/models/ModelsPage.tsx) · [模型元数据组件](../apps/web/src/features/models/ModelMetadata.tsx)

## 模型目录与执行契约

- 已添加 `text-to-speech` 到服务端允许的标签。目录按精确的服务商与型号决定标签，配置写入时从目录派生，存入现有 `task_tags_json`。Web 已逐项显示已保存标签，无需数据库迁移。后续的两个 MiniMax 条目声明 `input: ['text']`、`api: 'minimax-speech'`、`taskTags: ['text-to-speech']`，沿用省略聊天专属元数据的目录形态。
- MiniMax 首次连接检测固定用短句“欢迎来到 SillyRealms。”和官方示例音色 `male-qn-qingse`，提交 `stream:false`、`output_format:"hex"`、`audio_setting.format:"mp3"` 以及上表列出的音色、语音与编码设置。先检查 HTTP 和 `base_resp.status_code`，再验证 `data.audio` 为非空、偶数字符且合法的十六进制，限制读取大小后解码并验证存在有效 MP3 音频帧。防止把 HTTP 200 内的业务失败或错误正文当成音频。[MiniMax 请求与响应](https://platform.minimax.cn/docs/api-reference/speech-t2a-http)
- 沿用 `POST /api/v1/api-model-configs/:id/test` 的 JSON 成功契约。服务端根据已保存连接和已登记的执行能力分派。成功完成短句合成才返回 `connected:true`，TTS 的 token 用量为 `null`。保留原有 30 秒截止、用户取消、应用关闭和错误码处理，不自动重试收费调用。检测只在用户发起时执行。音频在完成检测后释放，试听播放器可由后续朗读需求复用合成函数实现。
- 文本模型选择处覆盖应用默认、世界默认、预设和会话。对已知纯 TTS 阻止文本绑定，在执行前重新核对有效连接，覆盖已有连接被改成 TTS 的情况。兼容历史 `taskTags: []` 的既有解析行为；具备多种能力时按所请求的任务判断。目录标签用于发现能力，服务端核对已实现的操作及型号后再发起调用。

### 统一入口与模式协商

#### 七种官方请求与响应

下表比较一次提交完整输入、取得语音的 API。供应商所需的鉴权、地区、工作区、型号或引擎由已保存的连接和可信适配器提供。表中的必填指对应服务商和端点的请求要求。

| 官方接口 | 请求在哪里选择声音，还需要什么 | 成功响应及适配要点 |
| --- | --- | --- |
| Google Cloud v1 `text:synthesize` | 正文必填 input、voice、audioConfig。voice.languageCode 必填；name 可省，由服务按条件选声。audioConfig.audioEncoding 必填。输入可为文本或 SSML | REST JSON 的 audioContent 是 Base64，解码后按实际编码交付。[合成请求与响应](https://docs.cloud.google.com/text-to-speech/docs/reference/rest/v1/text/synthesize) · [选声](https://docs.cloud.google.com/text-to-speech/docs/reference/rest/v1/VoiceSelectionParams) · [音频配置](https://docs.cloud.google.com/text-to-speech/docs/reference/rest/v1/AudioConfig) |
| Amazon Polly SynthesizeSpeech | Text、VoiceId、OutputFormat 必填。可指定 Engine、TextType、词典，音色与引擎须兼容 | 音频模式返回带 Content-Type 的字节体；JSON speech marks 是独立输出，不能当作音频。裸 PCM 有采样率、位宽、符号和字节序语义。[Polly API](https://docs.aws.amazon.com/polly/latest/APIReference/API_SynthesizeSpeech.html) |
| ElevenLabs Create speech | voice_id 在 URL 路径中必填，text 在正文必填。model_id 有服务商默认值；SR 按用户选定型号传入。output_format 在查询串，voice_settings 等在正文 | 常规端点返回音频。带时间戳流端点另返回包含 Base64 音频和字符对齐信息的 JSON 块。[常规端点](https://elevenlabs.io/docs/api-reference/text-to-speech/convert) · [时间戳流](https://elevenlabs.io/docs/api-reference/text-to-speech/stream-with-timestamps) |
| OpenAI Audio Speech | model、input、voice 必填。voice 可为内置名称或自定义音色对象。response_format、speed 可选；instructions 和 SSE 的支持随型号变化 | 返回指定格式的音频，支持的型号也可返回 SSE。适配器负责内容格式和事件协议两个不同维度。[Create speech](https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create) |
| Azure Speech REST | 标准音色路径以 SSML 表达声音和语言；X-Microsoft-OutputFormat 是必填头。普通文字经适配器正确转义后可构造 SSML | HTTP 200 的正文为所选格式的音频，可按传输读取。不能仅凭响应对象可读取就登记为已验证的低延迟生成。[REST 请求与响应](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/rest-text-to-speech) |
| 阿里云百炼 Qwen3-TTS-Flash HTTP | model、input.text、input.voice 必填；language_type 可选。示例中的 Cherry 是传入的音色 | 整段响应可给出有时效的音频 URL，流式中间块可给 Base64，末块有完整文件 URL。适配器选择一种路径交付字节，避免重复拼入完整文件。[Qwen-TTS HTTP](https://help.aliyun.com/zh/model-studio/qwen-tts-api) |
| MiniMax Speech 2.8 HTTP | model、text 确定模型和内容。单音色路径指定 voice_setting.voice_id。混音规则通过 timbre_weights 表达，顶层单音色取值与混音方式不同。音色示例不足以证明所有 TTS 共用一个必填位置参数 | 非流式可选择 hex 或 URL；首批适配器取 hex。流式处理增量、终态和汇总音频，业务状态也须检查。语速、音量、音调和音频编码参数分别映射。[国内接口](https://platform.minimax.cn/docs/api-reference/speech-t2a-http) · [语音协议字段定义](https://platform.minimax.io/docs/api-reference/speech-t2a-http.md) |

例如，同一句“你好”可以映射成以下两份完整的合成正文。鉴权由服务端加入。

```json
{"input":{"text":"你好"},"voice":{"languageCode":"cmn-CN"},"audioConfig":{"audioEncoding":"MP3"}}
```

```json
{"Text":"你好","VoiceId":"Zhiyu","OutputFormat":"mp3"}
```

前一份由 Google 选择音色，后一份由 Polly 使用显式声音。两者均需要有效输出编码。下方的平台契约允许调用者提出格式，也允许适配器使用已声明的默认格式。

#### SR 稳定契约 v1

一次完整输入生成一次音频。仅连接和输入在签名外层必填。普通字符串就是纯文本。带标签输入用于 SSML 或未来适配器支持的结构化内容，通过公开的格式标识和对应的值 schema 校验。实时双向会话等改变交互生命周期的功能另设操作版本。

```ts
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Mode = 'sync' | 'stream'
type TtsInput = string | { kind: string, value: Json }
type TtsOption = {
  mode?: Mode                         // 缺省 sync
  voiceId?: string                    // 显式选择的单一音色
  language?: string                   // BCP 47，由适配器映射
  speed?: number                      // 相对于原速的倍率
  output?: { format?: string, sampleRateHz?: number, channels?: number, bitrateBps?: number }
  extensions?: Record<string, Json>   // 键为适配器声明的带版本命名空间
  signal?: AbortSignal                // Server 执行控制，HTTP 断连由宿主映射
  onEvent?: (event: { type: string, data: Json }) => void
}
type AudioFormat = {
  format: string, mimeType: string, sampleRateHz?: number, channels?: number,
  bitrateBps?: number, sampleFormat?: string
}
type TtsResult = { format: AudioFormat, sourceMode: Mode } & (
  | { mode: 'sync', audio: Uint8Array }
  | { mode: 'stream', audio: AsyncIterable<Uint8Array> }
)
declare function synthesize(modelConfigId: string, input: TtsInput, option?: TtsOption): Promise<TtsResult>
```

所有语音参数同样适用于同步调用，实际可用性取决于型号、模式及参数组合。format 采用稳定标识，如 mp3 或 pcm_s16le；裸 PCM 必须给出实际采样率、声道和采样表示，编码文件按其容器交付。onEvent 为可选旁路，用于用量、时间戳等已登记的结构化数据。普通调用只消费音频。流式的末尾元数据在正常迭代结束前交付，取消或失败不能伪造完整用量。Server 回调和 AbortSignal 均留在执行进程；将来的 HTTP 或 SDK 桥将事件与取消映射到各自传输。

**型号负责条件校验。** 每个适配器在目录按 providerId + modelId 发布原生模式、输入类型、格式组合、普通字段、版本化扩展的 JSON Schema 和默认策略。支持 required、oneOf、互斥条件、数值单位与边界。目录给管理页安全投影，Server 用相同规则验证完整的已解析请求。解析顺序为调用方显式值、已声明的适配器默认、供应商文档允许的省略；只对缺失字段应用默认，保留零值。连接提供端点身份和凭据。首版模型连接继续沿用既有存储。检测用的示例音色仅适用检测，普通调用需要音色且无法解析时，在发请求前返回字段路径、原因及可行的补充方式。

**扩展字段的归属。** 例如 `extensions["minimax.speech.v1"]` 可声明 `volume`、`pitch` 或混音权重；Google 的音量单位为 dB，MiniMax 为另一套数值范围，故不共享一个无单位的 volume。每种扩展独立验证，详情页依据描述显示单位、缺省、条件必填及适用模式。单音色与混音、纯文本自动包装与已含声音的 SSML 等出现冲突时给出显式错误。禁止把未经校验的字段原样并入 HTTP 请求，端点、凭据、头和回调地址由可信适配器控制。

**演进规则。** 已发布的公共字段语义和扩展命名空间版本固定。新增供应商通过登记适配器、型号、输入/参数描述和映射即可接入；新增特有音色表示、编码、音频附属事件都可在对应注册名下扩展。服务端拒绝请求中未知或当前型号无效的参数，普通消费者可忽略未订阅的新事件。临时音频地址只在适配器内从受信来源获取，遵守期限、大小和取消约束；不把云厂商授权信息转发给文件主机。新增鉴权机制属于连接层，公共合成签名继续用 modelConfigId。

能力层按下表选择输出模式。mode 表示向调用方交付的形态，sourceMode 表示实际采用的上游模式。先验证所要求的音频格式及显式参数，再在可满足这些要求的模式中选择。模式允许降级，调用者明确要求的音色或输出格式不能静默替换。

| 请求 | 该型号原生能力 | 单次上游调用与返回 |
| --- | --- | --- |
| 同步 | 支持同步 | 调同步接口，返回完整字节 |
| 流式 | 支持流式 | 调流式接口，首批音频就绪即可消费，按顺序交付后续块 |
| 流式 | 仅同步 | 调一次同步接口，完成后通过同一流接口交付一个完整音频块，`sourceMode: 'sync'` |
| 同步 | 仅流式 | 消费一次原生流，在大小上限内收集，成功结束后返回完整字节，`sourceMode: 'stream'` |

按登记能力在发送请求前确定模式。型号两种模式都不可用时，直接返回能力不可用。取消、鉴权失败、限流、网络中断和流中途报错沿原调用返回，避免将执行失败误作能力不足，再次发起计费请求。

MiniMax 适配器分别映射 `stream: false/true`。流式解析按协议事件边界读取音频，处理传输分包、无音频控制事件、终止事件和可能的汇总音频，确保每段音频只交付一次。统一出口给出编码音频字节，控制 JSON 和 hex 解码都在适配器内。调用者取消或提前结束迭代时释放上游连接；在原生流结束前出现错误时向迭代器抛错，缓冲路径也不把残缺音频作为成功结果。两种路径均限制总输出，整个消费期间响应取消。详情页“检测连接”默认验证同步路径，一次点击只发一个请求。两种原生模式独立验收。[MiniMax 同步及流式语音 API](https://platform.minimax.cn/docs/api-reference/speech-t2a-http)

### 从 ST-iPhonie 采用的适配经验

公开名称为 `capabilities.tts.synthesize(modelConfigId, input, option?)`。以下依据 ST-iPhonie v1.0.58 源码，作为 SR 适配器及契约测试的设计依据。

1. **同型号的协议路径影响可用参数。** ST-iPhonie 的 Fish 原生、兼容和中转路径对参考音频的支持有差异。SR 的规格由连接的实际协议和精确型号共同决定。一个适配器可以登记多个型号、共享协议描述，再声明有限差异。能力层通过装配拿到匹配的适配器。[请求构造](https://github.com/hey8v0/ST-iPhonie/blob/395353f35d7364948615f5a9f27639f9170febaf/core/providers.js#L42-L83)
2. **省略字段本身有语义。** 该项目记录了某些 ElevenLabs 型号连默认 false 字段都可能拒绝。SR 将“缺省值的界面提示”和“应写入供应商请求的默认值”分别定义。详情、校验和请求映射依据同一份型号规格；用纯函数构造请求，测试直接断言字段的位置、显式零值和应省略的键。用户显式提交不兼容参数时在请求前返回字段错误。[字段过滤与请求构造](https://github.com/hey8v0/ST-iPhonie/blob/395353f35d7364948615f5a9f27639f9170febaf/core/parameters.js#L158-L177)
3. **声音选择允许多种表示。** MiniMax 混音、Fish 参考音频、MiMo 自然语言声音描述验证了单一 ID 的适用边界。普通单音色使用 option.voiceId；其他方式经适配器版本化扩展传入。引用音频使用授权的资产 ID，在 Server 解析为对应服务的输入。单音色与混音等条件校验归适配器。[音色模式映射](https://github.com/hey8v0/ST-iPhonie/blob/395353f35d7364948615f5a9f27639f9170febaf/core/parameters.js#L163-L175)
4. **响应解码和音频交付分别验收。** 该项目将 hex、URL、PCM 等归一化后交给播放器；MiniMax 的 SSE 路径先读完响应再组装 Blob。SR 的流式适配器须在网络响应结束前产出首个有效音频块，严格处理终态、重复的完整音频以及中断。同步路径可复用同一解码逻辑。[响应解码](https://github.com/hey8v0/ST-iPhonie/blob/395353f35d7364948615f5a9f27639f9170febaf/core/providers.js#L85-L102)

## 后续变更文件目录

```text
apps/server/src/
├── infrastructure/model/{client,catalog}.ts        [修改] 返回可选 TTS 元数据并解析精确型号
├── infrastructure/model/speech.ts                 [新增] 语音适配器契约与音频结果
├── infrastructure/model/adapters/minimax-cn.ts    [修改] 登记两个型号及共用规格
├── infrastructure/model/adapters/minimax-speech.ts [新增] 同步和流式解码、取消与响应校验
├── usecases/capabilities/{index.ts,tts/index.ts}   [新增] 公开通用语音入口、解析和校验条件参数、模式协商与降级
├── usecases.ts、usecases/models/test-model.ts      [修改] 装配，按已保存型号分派检测
├── modules/{presets,sessions,settings,worlds}/、usecases/{narrative,reply-assist}/
│                                                 [按需修改] 文本模型绑定与执行约束
└── infrastructure/model/、usecases/、routes/       [新增或修改测试] 目录、创建、执行和检测
apps/web/src/
├── features/models/{types,catalog,ModelMetadata}.ts* [修改] 创建表单与详情共用 TTS 参数展示
├── features/{presets,sessions,settings,worlds}/     [按需修改] 文本模型选择器
└── i18n/及现有语言资源                             [修改] 规格标签、单位与检测说明
docs/runtime/{server-http,web-management}.md       [修改] 发布后记录正式行为
AGENTS.md                                         [修改] 记录语音执行边界
```

计划删除文件为零。实施任务与验收见[任务清单](TTS模型接入实施任务.md)。本次标签变更在 [model-task-tags.ts](../apps/server/src/lib/model-task-tags.ts) 和 [HTTP 契约](../docs/runtime/server-http.md)。
