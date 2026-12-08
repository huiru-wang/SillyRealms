# Server HTTP 契约

## 调用边界

HTTP适配器位于 `apps/server/src/routes/`，可调用业务模块Service或应用usecase的读写能力。单域操作直接调用Service，跨模块写编排及世界文件导入导出流程交给usecases；跨模块只读展示投影可在route组合。业务模块位于modules/<name>，唯一出口是service.ts，Repository 及 parser/validation/assets/archive/files、预设 card/default 等内部实现私有。Service跨模块只依赖Reader只读能力；usecase不写SQL，需要事务的用例只接收绑定到共享连接的同步事务能力，Repository保留本域必要原子性。叙事用例不接收事务能力，用户与助手分别保存。

数据库连接与结构、EventHub/SSE、pi 模型适配分别位于 `src/infrastructure/database/`、`src/infrastructure/events/`、`src/infrastructure/model/adapters/pi/`。叙事生命周期位于 `src/usecases/narrative/`，不进入 transport 或基础设施；pi 适配不读写业务存储、不发布业务事件。

Service 公共输入输出采用显式驼峰领域类型，存储行到领域对象的转换位于 Service，存储行及列名留在模块内部。HTTP 使用 V2 管理接口契约；跨模块展示字段由 route 调属主 Service 组合，不放回 Repository JOIN 或相互依赖的 Service 展示逻辑。作者 JSON、状态键及文档协议里的键不做递归改名。

业务接口统一前缀为 `/api/v1`。以下路径均省略此前缀，健康检查 `GET /health` 除外。V2 使用独立数据库；Web 接入世界内容库、预设、模型配置、设置和基础会话和叙事运行页。新库使用 `user_version=28`。结构匹配的 v25、v26 或 v27 自动升级。世界展示使用可空的 `worlds.presentation_json`，作品发行信息使用必填的 `worlds.publication_json`。createApp 必须同时装配 services 和 usecases；server在每次监听HTTP前执行initialize，业务播种不在openDatabase内。initialize 在同一同步事务中调用 presets.ensureBuiltins 和 settings.ensure，缺失时恢复稳定 ID 为 sr-default-preset 和 sr-default-reply-assist-preset 的内置预设并补齐设置记录。已存在的预设内容、revision、时间戳和设置（包括自定义默认项、显式 null）不覆盖；同名自定义预设不覆盖，恢复项采用名称避重。默认模型保持 null，不创建模型或凭据；不需要前端向导。

## 普通 JSON 响应

成功：

```json
{
  "success": true,
  "errorCode": null,
  "errorMessage": "",
  "data": {
    "item": {
      "id": "preset-1",
      "name": "叙事预设"
    }
  }
}
```

失败（HTTP 404）：

```json
{
  "success": false,
  "errorCode": "PRESET_NOT_FOUND",
  "errorMessage": "预设不存在",
  "data": null
}
```

- 常规单项读取、创建及更新的 data 为 `{ item }`，包括会话详情和预设默认模板；删除为 `{ id }`。
- 世界、预设、模型、会话列表返回 `{ items, hasMore, nextCursor }`；标签、条目和线性历史返回 `{ items }`。
- 资源创建返回 201，叙事受理返回 202，普通成功返回 200。删除也返回 200 包络，不使用无正文的 204。
- 健康检查返回成功包络，data 为 `{ ok: true }`。
- 失败保留正确的 HTTP 4xx/5xx 状态，不用 200 表示失败。
- 错误码、中文描述及 HTTP 状态统一定义在 `src/errors.ts`。可公开的参数详情并入 errorMessage，不新增 detail/error 等字段。
- 未知异常统一为 INTERNAL_ERROR/500，不暴露原始 SQL、路径、堆栈或回调异常内容。

普通JSON写入请求使用 `Content-Type: application/json`（也接受 application/*+json），正文必须是 JSON 对象。普通结构字段使用 Service 的 camelCase 命名。世界卡 data 保留作者协议。预设文件和 CRUD 使用相同的 config。业务校验由对应 Service 或用例完成。叙事 stop 与模型 test 不要求请求正文。

| 情况 | HTTP | 常用 errorCode |
|---|---|---|
| JSON 格式无效 | 400 | INVALID_JSON |
| 字段、类型或分页参数无效 | 400 | INVALID_REQUEST 或对应已注册业务校验码 |
| Content-Type 不支持 | 415 | UNSUPPORTED_MEDIA_TYPE |
| 预设、模型、世界、会话或消息不存在 | 404 | PRESET_NOT_FOUND、MODEL_CONFIG_NOT_FOUND、WORLD_NOT_FOUND、SESSION_NOT_FOUND、ENTRY_NOT_FOUND |
| 资源重复 | 409 | RESOURCE_CONFLICT |
| 被引用的数据不能删除或关联数据已变化 | 409 | REFERENCE_CONFLICT |
| 世界存在关联会话，需确认一并删除 | 409 | WORLD_HAS_SESSIONS |
| 追加前驱不是当前 tip | 409 | TIP_CONFLICT |
| 存储暂时繁忙 | 503 | STORAGE_BUSY |
| 服务关闭中 | 503 | SERVER_SHUTTING_DOWN |
| 世界管理版本已过期 | 409 | WORLD_REVISION_CONFLICT |
| 请求来源不被允许 | 403 | ORIGIN_NOT_ALLOWED |
| 世界卡或资源包无效 | 422 | INVALID_WORLD_CARD、INVALID_WORLD_PACKAGE |
| 上传内容超过限制 | 413 | PAYLOAD_TOO_LARGE |
| 世界文件清理失败，可重试同一删除请求 | 500 | WORLD_FILES_DELETE_FAILED |
| 世界导入、导入清理或导出失败 | 500 | WORLD_IMPORT_FAILED、WORLD_IMPORT_CLEANUP_FAILED、WORLD_EXPORT_FAILED |
| 未知异常 | 500 | INTERNAL_ERROR |

## 预设、模型与默认设置

| 方法 | 路径 | 能力 |
|---|---|---|
| GET / POST | /presets | 预设列表 / 创建 |
| GET | /presets/default | 读取发行清单指定的默认模板，返回预设领域对象，不写数据库 |
| POST | /presets/import | 导入预设JSON文档，同名自动选择可用名称 |
| GET / HEAD | /presets/:id/export | 当前预设JSON附件 / 下载头 |
| GET / PATCH / DELETE | /presets/:id | 预设读取 / 修改 / 删除 |
| GET / POST | /api-model-configs | 模型配置列表 / 创建 |
| GET / PATCH / DELETE | /api-model-configs/:id | 模型配置读取 / 修改 / 删除 |
| POST | /api-model-configs/:id/test | 使用已保存配置执行一次短文本连通性检测 |
| POST | /sessions/:id/capabilities/tts/synthesize | 使用该会话授权的模型返回语音 |
| POST | /capabilities/tts/synthesize | 按已保存模型配置合成语音，返回音频字节或音频流 |
| GET | /providers/models | 按 provider 分组的应用模型目录、能力参数与消息顺序兼容性 |
| GET / PATCH | /app-settings | 读取 / 更新应用默认预设、模型、语言和封面马赛克密度 |

应用语言由 `AppSettings.locale` 保存，只接受 `zh-CN`、`en` 和 `ja`，新安装默认 `zh-CN`，重新打开当前格式数据库时保留已保存的语言。GET 返回 `data.item.locale`；PATCH `{"locale":"en"}` 只更新语言，未提交的默认预设/模型保持原值，其他字段更新也不重置语言。不接受 null、空字符串或未知语言。设置为应用实例共享值；切换成功后开始的新请求使用新语言，已捕获上下文的运行继续使用原语言。叙事提交/重新生成不新增 locale 请求字段。

`AppSettings.coverMosaicDensity` 为 8–64 的整数，默认 24，表示列表封面短边的采样格数。PATCH 只更新提交的值，拒绝 null、小数和越界值；保存语言或默认项不重置密度。密度为应用实例设置，不随世界卡导出。

删除预设时如仍有引用，返回 409 `REFERENCE_CONFLICT`。响应的 `errorMessage` 列出实际引用该预设的应用默认设置、世界卡名称及会话标题。同名记录和未命名会话附带 ID。

预设列表支持 type、limit、cursor；模型配置列表支持 limit、cursor，也保留显式 offset 分页。cursor 与 offset 不能同时使用；游标绑定对应资源及筛选条件，不能挪到其他查询。Service 只接收类型化分页参数，HTTP 负责游标编码。

预设详情返回 `{id,revision,type,name,description,apiModelConfigId,config,createdAt,updatedAt}`；列表返回含 apiModelConfigName 的摘要，不读取每个预设的配置正文。类型支持 `narrative` 与 `reply_assist`，创建后固定。列表和默认模板的 type 查询参数默认 narrative。两类预设的本机模型绑定均可空。config 为 `{schemaVersion:5,nodes,contextStrategy,modelParameters}`。CRUD 不再接受 config_json/context_strategy/model_parameters 顶层字段。

modelParameters 包含可选有限数值 temperature（0–2）、topP（0–1）、frequencyPenalty 与 presencePenalty（各 −2–2），以及 thinkingEnabled 开关及可选 thinkingLevel（minimal、low、medium、high、xhigh、max）。预设保存原始选择。开启思考且未指定深度时沿用默认行为。显式指定的深度在请求时按所用模型的支持档位解析：支持时原样使用，否则优先向上选取第一个可用档位，没有更高档时向下选择。关闭思考或模型不支持思考时，SR 省略传给 Pi 的 reasoning 选项。便携文件及 SQLite JSON 使用相同的 modelParameters 字段。

采样区间包含端点。省略键表示使用模型默认，显式 0 是有效值。保存完整 config 时移除对应键即可恢复默认。

创建接收 `{name,description,type,config}`（可提供 id）。PATCH 接收修改字段及必填 expectedRevision，成功后 revision 加一；版本过期返回 PRESET_REVISION_CONFLICT/409，保持服务端内容不变。温度可省略，表示未指定；summaryPrompt 只有 rolling_summary 策略要求非空。

叙事预设中的 worldState 是 worldInfo 与 context 之间必需的 system 节点。标准预设在 worldState 输出全部 run 记录及规则。提示词节点按提交的数组顺序保存和编译，可移动、移除或关闭。提示词节点的 prompt 可为空，保存与导入检查 EJS 语法，运行时按候选共享顶层声明并逐节点收集文本；不在读取时补节点、补默认提示词或转换 state.entries。两类预设均须包含唯一的 `{"id":"context","kind":"context"}`；额外字段、替换类型和非法顺序均在写入时拒绝。自定义提示节点使用 custom，支持角色、世界资源和世界书条目选择，详见 [预设创作](../creator/presets-and-models.md)。

默认模板接口返回 `data.item`，没有 ID/revision，不创建持久化记录。便携文档为 `{type,name,description,config}`，type 必填，config.schemaVersion 必须为 5。帮答预设使用 sliding_window，summaryPrompt 为空字符串。模型绑定不随文件传输，导入后为 null。导入成功返回领域详情。导出使用同一便携文档协议，当前名称加 .json，排除 ID、revision、时间戳；GET/HEAD 下载成功不套包络。文件导入与导出由 PresetService 校验。

模型创建接收 `{name,providerId,modelId,apiKey}`，ID 由服务端生成；PATCH 接收上述字段的非空子集，省略 apiKey 保留原值，更换 providerId 必须同时提供新 apiKey。客户端不能传 credentialRef。响应为 `{id,name,providerId,modelId,taskTags,credentialStatus,createdAt,updatedAt}`，不返回密钥或引用。credentialStatus 为 configured（凭据存在）、missing（未保存或不属于当前存储）、unavailable（存储不可访问），不代表已验证模型调用。

`GET /providers/models` 返回 `data.items: ProviderModelGroup[]`，应用目录将 Pi 的公开元数据与随版本发布的服务商声明按 providerId 分组，保留已有分组名和顺序。Pi 内同一 modelId 优先展示聊天元数据。MOSI 新增 moss-image-sft-1.0，MiniMax 国内在原 minimax-cn 分组下提供 MiniMax-H3-Image。纯生图或分类器条目仅显示标识、名称、协议与输入模态。前端先选 provider，再从该组 models 选择模型。

配置写入时从同一应用目录按 providerId/modelId 读取只读 taskTags，取值为 `text-generation`、`image-text-to-text`、`text-to-image`、`image-text-to-image`、`text-to-speech`。其中 `text-to-speech` 表示文本转语音。兼收图文的生图条目只有已确认可省略参考图的路由才附加 text-to-image。列表和详情直接读取保存的数组，未知新模型拒绝创建；原身份下架后可保留标签并修改名称或凭据。

#### NovelAI 生图模型

在模型配置中选择 `NovelAI`（`providerId: novelai`），在 API Key 栏填写账户的 Persistent API Token。目录协议为 `novelai-images`。下表列出可保存的 API 标识。V5 Curated 局部重绘复用 V4.5 Curated 的条目。官方列为退役的 V1 Anime Full / Curated、Furry Beta V1.3 和 Anime V2 已从可选范围排除。[官方模型目录](https://docs.novelai.net/en/image/models/) · [模型 ID 对照](https://github.com/Nya-Foundation/NekoAI-JS#models)

| 型号 | 文生图 / 图生图 ID | 局部重绘 ID |
| --- | --- | --- |
| V5 Full | `nai-diffusion-5-full` | `nai-diffusion-5-full-inpainting` |
| V5 Full (Medium Effort) | `nai-diffusion-5-full-medium` | `nai-diffusion-5-full-medium-inpainting` |
| V5 Curated | `nai-diffusion-5-curated` | 复用 `nai-diffusion-4-5-curated-inpainting` |
| V4.5 Full | `nai-diffusion-4-5-full` | `nai-diffusion-4-5-full-inpainting` |
| V4.5 Curated | `nai-diffusion-4-5-curated` | `nai-diffusion-4-5-curated-inpainting` |
| V4 Full | `nai-diffusion-4-full` | `nai-diffusion-4-full-inpainting` |
| V4 Curated | `nai-diffusion-4-curated-preview` | `nai-diffusion-4-curated-inpainting` |
| Anime V3 | `nai-diffusion-3` | `nai-diffusion-3-inpainting` |
| Furry V3 | `nai-diffusion-furry-3` | `nai-diffusion-furry-3-inpainting` |

**上游调用方式。** NovelAI 在 `https://image.novelai.net` 接收 JSON POST，使用 `Authorization: Bearer <Persistent API Token>`。请求体包含提示词 `input`、精确的 `model`、`action` 和 `parameters`。文生图用 `generate`，图生图用 `img2img` 并提供 Base64 原图、强度和噪声，局部重绘用 `infill` 并提供原图和遮罩。[官方 API](https://image.novelai.net/docs/index.html) · [图生图说明](https://docs.novelai.net/en/image/controltools/) · [局部重绘说明](https://docs.novelai.net/en/image/inpaint/)

公开客户端对 V3 使用 `POST /ai/generate-image` 并从 ZIP 读取图片，对 V4、V4.5、V5 使用 `POST /ai/generate-image-stream` 并解码 MessagePack 结果流。V4 起通过 `v4_prompt` 和 `v4_negative_prompt` 组织画面和角色提示。V5 使用 `params_version: 4`，其中 Medium Effort 固定为 14 步、Euler Ancestral 采样器，且限制自定义负面提示。SR 在模型配置中登记这些协议能力；保存配置只验证目录身份并保存凭据。[公开客户端调用参考](https://github.com/xinvxueyuan/NovelAI-Image-MCP/blob/main/skills/novelai-mcp-tools/SKILL.md) · [Medium Effort 官方说明](https://docs.novelai.net/en/image/effort/)

| ModelInfo 字段 | 含义 |
| --- | --- |
| providerId、modelId、name | 服务商 ID、模型 ID 与目录名称 |
| contextWindow、maxTokens | 上下文窗口与模型最大输出 tokens |
| reasoning | 是否为推理模型 |
| thinkingLevelMap | SDK 原始档位映射或 null；映射中的 null 表示该档不支持，缺少键可能使用 SDK 默认 |
| thinkingLevels | 由 SDK getSupportedThinkingLevels(model) 计算的有效档位；非推理模型只有 off，客户端不复制推导规则 |
| api | 模型所用协议标识 |
| input | 支持的输入模态列表 |
| promptCache | SDK 缓存元信息 `{short:number|null,long:number|null}` 或 null，单位秒；缺少某档时该档为 null |
| supportsMidConversationSystemMessages | 是否可保持叙事编排中的中途 system 消息顺序 |

promptCache 是 SDK 提供的最佳估计保留时长，缺失表示未提供，不等于不支持；它与请求 cacheRetention 偏好不同，返回长档时长不表示当前调用已启用长档，也不保证供应商实际保留期限。本次只展示目录能力，不修改生成或缓存请求配置。接口不返回 SDK baseUrl、headers、凭据或原始模型对象。

`supportsMidConversationSystemMessages` 为 false 的模型，在实际编译结果没有中途 system 消息时仍可调用。未知模型不会自动替换。

### 通用语音合成

`POST /api/v1/capabilities/tts/synthesize` 接受已保存连接和输入。该路由遵循平台管理 API 的访问策略，可以独立于世界、会话和 Run 使用。

```json
{"modelConfigId":"<已保存的 MiniMax 连接 ID>","input":"你好。","option":{"mode":"stream","voiceId":"male-qn-qingse","output":{"format":"mp3"}}}
```

- `input` 接受字符串或 `{kind,value}`。型号的 `tts.inputKinds` 声明支持的输入形式。豆包 1.0 可传 `{kind:"ssml",value:"<speak>你好</speak>"}`，实际发音能力取决于音色。仅 `modelConfigId`、`input` 为平台必填。
- 可选 `option` 支持 `mode`、`voiceId`、`language`、`speed`、`output` 和 `extensions`。目录的 `tts.parameters` 是该型号的选声与控制参数 JSON Schema；`tts.outputs` 按原生模式列出编码、采样率、声道与可指定的比特率组合。显式参数不匹配时在上游请求之前返回 400。MiniMax 可在 `extensions["minimax.speech.v1"]` 指定 volume、pitch 或 timbreWeights。
- 默认 `sync` 等待完整音频。请求 `stream` 时，通过同一次 POST 响应体增量读取音频。缺少对应原生模式时，收集一次原生流或一次性交付同步结果。显式编码始终参与模式匹配。MiMo 预置音色的默认同步输出为 WAV，原生流式输出为 24 kHz 单声道有符号 16 位小端 PCM。
- 成功响应的 `Content-Type` 标明 MIME 类型，`X-SR-Audio-Format` 标明具体编码，`X-SR-Source-Mode` 标明实际使用的上游模式。已知采样率和声道通过 `X-SR-Sample-Rate`、`X-SR-Channels` 返回。客户端可以用 `fetch` 读取 `response.body` 并用 AbortSignal 取消。此次音频只回给调用方。
- 首段音频之前的失败使用标准 JSON 错误包络。流中途失败使响应体读取失败。服务端设置 120 秒执行截止时间、32 MiB 单次音频上限，处理取消、提前退出和应用关闭；不会因上游错误重发。模型检测沿用独立的 30 秒截止时间。
- 通过 `GET /api/v1/providers/models` 查找含 `tts` 的型号，通过 `POST /api/v1/api-model-configs` 保存连接。TTS 连接检测按目录的 `probe` 设置合成短句，成功响应沿用 `connected:true` 和 `usage:null`。当目录指定 `probeInput` 时，检测正文提供账号可用的 `{"voiceId":"…"}` 或 MiMo 克隆用的 `{"referenceAudio":"data:audio/wav;base64,…"}`。参考录音仅用于该次调用。

会话入口 `POST /api/v1/sessions/:id/capabilities/tts/synthesize` 接受 `{input, option?}`，响应头和音频格式与独立入口一致。服务端检查会话访问权限，再从 `runtimeConfig.tts` 读取本地授权。授权包含 `modelConfigId`、`providerId`、`modelId`，可带 `voiceId` 和 `extensions`。调用选项覆盖默认音色，扩展按命名空间覆盖。写入 `tts: null` 关闭授权。配置缺失时返回 403，已绑定连接更换型号后需要重新选择。合成不创建 Run、条目、审计或音频文件，也不广播会话事件。

文本模型的 `POST /api-model-configs/:id/test` 只读取已保存模型配置及其凭据，发起一次短文本调用，传给 pi 的 maxTokens 为 min(64, model.maxTokens)，整体等待上限 30 秒，不自动重试。成功返回 `data:{connected:true,providerId,modelId,durationMs,usage}`；usage 为标准 token 字段或 null。失败使用普通错误包络，不返回 `connected:false`、供应商原文、模型回复或凭据引用。此接口不创建会话、entry 或 run，也不修改 credentialStatus；检测成功不保证任意叙事消息顺序都兼容。

凭据由独立 credentials 模块保存，默认适配 macOS Keychain，引用按 V2 dataRoot 隔离，数据库只存引用。其他平台默认返回存储不可用，可由启动装配注入 CredentialStore。模型用例协调凭据和配置：写入数据库失败时补偿凭据；删除先检查数据库引用并删记录，再删凭据。凭据清理失败返回 CREDENTIAL_DELETE_FAILED/503，可重试相同 DELETE；补偿失败返回 CREDENTIAL_COMPENSATION_FAILED/500。跨资源流程不是数据库强事务，未提供进程崩溃恢复保证。

默认设置为 `{defaultPresetId,defaultApiModelConfigId,defaultReplyAssistPresetId}`。PATCH 只更新提交字段，显式 null 清除默认，不存在的引用由属主 Service 报错。叙事预设、帮答预设和模型默认值在世界导入时复制一次，不批量覆盖已有世界或会话。被默认设置、世界或会话引用的预设/模型不能直接删除。

## 世界与文件

| 方法 | 路径 | 能力 |
|---|---|---|
| GET | /worlds | 摘要列表，名称和标签筛选，当前/最新版本与检查状态 |
| POST | /worlds/import | multipart file 字段上传 JSON 或 ZIP 世界卡 |
| GET / HEAD | /worlds/:id/export | 按当前世界重建 ZIP / 下载头 |
| GET | /worlds/:id/session-count | 查询该世界的关联会话数，返回 `{sessionCount}`，禁止缓存 |
| GET / PATCH / DELETE | /worlds/:id | 领域详情 / 管理字段修改 / 删除世界及确认后的关联会话 |
| GET | /worlds/tags | 按工作区展示顺序返回已绑定标签 `{name,worldCount}`，尚未排序的标签按名称追加 |
| POST | /worlds/tags/move | `{name,target,after}` 将标签移到目标标签之前或之后，返回当前标签列表 |
| POST | /worlds/tags/delete | `{name}` 在同一事务中从所有世界移除该标签，递增受影响世界的 revision，返回当前标签列表 |
| GET | /worlds/:id/stage | 会话舞台渲染清单与 WorldView 数据 |
| GET | /worlds/:id/components | 已解析组件源码及按组件 ID 返回的错误 |
| GET / HEAD | /worlds/:id/original | 下载或检查已保存原件 |
| GET / HEAD | /worlds/:id/resources/* | 读取或检查包内组件、素材等资源 |

手动导入首先提交 multipart 的 `file`。无匹配时返回 201。按 `data.id` 或 trim 后名称查询所有匹配副本，命中时返回 409 `WORLD_IMPORT_CONFIRMATION`，data 包含 id、name、version、token 和 candidates（id、name、version、revision、createdAt、sessionCount）。再次提交同一文件，附带 token 和 action。copy 创建独立副本（201），replace 还需 targetId，原位覆盖成功返回 200。token 绑定文件、匹配依据及候选副本的修订。按名称跨作品覆盖时保留所选本地 ID，采用导入卡的更新源，清除旧发行目录。

世界列表支持 q（名称包含匹配，最多 200 字符）、tag（可重复，精确匹配全部所选标签）、limit（1–200，默认 24）、cursor；不接受 offset/tagId。按 createdAt/id 倒序进行 keyset 分页，编辑内容或状态不改变顺序。游标绑定名称及标签筛选，不能挪到其他查询。Repository 读取摘要、正式发行信息并批量读取本页标签，不逐世界读取作者正文；sessionCount 由 route 调 SessionService 批量组合，版本摘要由同一 worldUpdates.getSummaries 读取本地目录后批量聚合，不跨模块 JOIN，也不访问远端。

列表及详情的 contentKey 用于使同版本覆盖后的渲染缓存失效。列表项为 `{id,contentKey,name,cover,coverMosaicEnabled,tags:string[],sessionCount,createdAt,updatedAt,currentVersion,latestVersion,updateStatus}`。详情为 `data.item`，顶层字段包括 id、revision、specVersion、name、presentation、cover、coverMosaicEnabled、tags、characters、resources、openings、lorebook、stateDefinition、messageRender、components、stageComponent、extensions、publication、currentVersion、latestVersion、updateStatus、defaultPresetId、defaultReplyAssistPresetId、defaultApiModelConfigId、createdAt、updatedAt。不再包装 item.data 或返回空 warnings；stateDefinition 是作者声明，详情不包含运行 state。presentation 为 null 或 `{type:"markdown",text:string}` / `{type:"component",component:string}`；不接受字符串简写。角色和开局的 presentation 使用相同结构，角色正文为 prompt；作者对象内部协议键不递归转换。publication 为严格 WorldPublication 对象，内部沿用 creator_notes、release.published_at、update_url 等作者协议键；不是任意 metadata 字典。

会话舞台通过 `GET /api/v1/worlds/:id/stage` 获取发行版本、内容标识、舞台入口和扩展、消息渲染规则、组件标识和路径，以及 SDK 使用的世界名称、角色、资源引用和各作用域状态根。组件源码单独从 `/components` 加载。

PATCH 仅接受 name、tags、coverMosaicEnabled、defaultPresetId、defaultReplyAssistPresetId、defaultApiModelConfigId 的非空子集，以及必填 expectedRevision。只写提交的管理列；标签 trim、去重并保留顺序，与 revision 更新在同一事务中完成。成功 revision 加一；过期返回 WORLD_REVISION_CONFLICT/409，引用不存在或校验失败不部分保存。显式 null 清除世界默认引用；defaultReplyAssistPresetId 仅接受 reply_assist 类型预设，创建会话时预填到 runtimeConfig.replyAssistPresetId，null 继续表示跟随应用默认。默认预设和模型引用是本机配置，不随世界卡导出。不提供 POST /worlds、PUT /worlds/:id/tags 或旧 /tags 别名；除上述马赛克保留键外，作者内容与运行状态不通过管理 PATCH 更新。

`coverMosaicEnabled` 是 `extensions.cover_mosaic_enabled` 的布尔投影，缺省 false。管理写入只合并这一键到 `worlds.extensions_json`，保留其他扩展项，并复用 expectedRevision 的原子更新；不接受任意 extensions 覆盖。列表摘要仅投影该键，不逐世界读取完整内容。正式卡协议为 `data.extensions.cover_mosaic_enabled`，只接受布尔值，普通导出和再次导入保留 true/false；下载原件返回当前安装版保存的原始字节，管理修改不改写原件；OTA 成功后原件为选定发行文件。

`/components` 返回 `data:{items:[{id,component}],errors:Record<string,string>}`。path 声明优先于 inline，文件读取失败不回退；路径、编码和大小检查由 worlds 内部复用，单个组件错误不阻塞其他组件读取，错误不暴露绝对磁盘路径。前端按需编译，接口不执行作者代码。

资源接口 `/worlds/:id/resources/*` 的通配路径相对于磁盘 `package/` 根目录，例如 `resources/assets/cover.png`、`resources/components/intro.tsx`；保留读取包内文件的范围，不限于素材目录。HTTP 路径命名不改变磁盘布局或现有路径安全规则。

原件下载固定文件名为 `original.json` 或 `original.zip`，反映已保存的原始字节。包资源路径允许子目录，拒绝路径穿越和符号链接；资源响应包含 MIME、nosniff、只读文档 CSP 和 Access-Control-Allow-Origin: *；使用再验证缓存策略和随当前内容变化的验证标识，使同路径资源在发行覆盖后重新获取。文件打开和流生命周期在世界模块内部处理，资源范围不包含世界根部 releases.json。

DELETE `/worlds/:id` 在 `deleteSessions=true` 时一并删除关联会话；省略或显式传 `false` 时，若存在会话则返回 WORLD_HAS_SESSIONS/409。可传 `expectedSessionCount`（非负安全整数），服务端在删除事务内核对数量，发生变化返回同一冲突并保留世界和会话。Web 在打开确认弹窗前读取计数，确认后提交对应参数。

删除由用例编排：在同一个同步数据库事务中，通过 SessionService 删除该世界的全部关联会话及其消息，再删除世界和标签；沿用 SESSION_WRITE_LOCKED，任一会话正在运行或任一步骤失败时，整个事务回滚。配置 canAccessSession 时逐一检查关联会话的访问权限；异步检查后在事务内重新查询，发现未授权的新会话时返回 WORLD_HAS_SESSIONS，保持数据不变。数据库提交后同步撤销该世界的检查/下载，再清理整个世界根目录，包括 source/、package/ 和 releases.json。世界覆盖占用期间拒绝冲突删除；晚到检查不能重建已删除目录。目录缺失视为已清理；DB 已不存在但目录残留时，重试同一 DELETE 仍会清理并返回成功。两者均不存在返回 WORLD_NOT_FOUND。

文件清理失败返回 WORLD_FILES_DELETE_FAILED，不回滚已完成的 DB 删除；调用方可重试。文件写入/删除按世界串行，并拒绝不安全的世界根目录；不会跟随内部符号链接删除外部目标。

世界模块内部职责：`parser.ts` 解码 JSON、调用统一校验并转换卡片与领域对象；`validation.ts` 校验卡结构、引用、状态与条件表达式；`assets.ts` 读取组件源码并检查资源引用；`archive.ts` 处理导入文件、ZIP 解压和导出打包；`files.ts` 管理目录、暂存、发布、清理和文件流。条件表达式只做静态验证，不执行。上述实现通过 `service.ts` 对外提供能力，不改变本节 HTTP 和磁盘布局契约。

世界导入采用multipart/form-data，HTTP 层按实际字节限制读取正文流并保留 boundary，不依赖 Node 适配器 Request 对象具有原生 Fetch 内部状态。只接受一个file字段，扩展名为.json或.zip。上传原名只用于判断格式，不保存、不参与导出命名；保留上传原始字节。ZIP根目录为world.json，资源只能位于components/和assets/，允许子目录；验证重复/冲突路径、符号链接、大小、资源引用和世界卡内容。JSON导入不能引用不存在的包内资源。卡使用spec_version和data，不再要求固定spec标识，导出也不生成spec。接受 0.5 和 0.6，且必须有正式 publication；旧格式、旧展示字段、角色content与旧消息替换content均明确拒绝。不会从extensions推断作品身份或发行版本。

启动安装内置 ZIP 和手动上传共用世界导入流程。启动时只要清单 ID 或名称匹配便跳过。手动首次导入使用 data.id，选择继续导入时生成独立 UUID，覆盖保留目标 worldId。已有数据库升级到 v32 时保留所有 worldId 和会话，仅迁移旧发行元数据。副本在本机继续跟踪原更新源；导出时若本机 ID 与更新源 ID 不同，则省略该源的 update_url。

导入由用例读取应用默认预设/模型引用，调用WorldService暂存、校验、发布文件并写入世界及标签；失败清理本次操作产生的数据和文件。数据库事务不包围异步文件操作；清理失败显式返回WORLD_IMPORT_CLEANUP_FAILED。

当前世界导出从DB读取世界卡与标签，结合package/当前资源重新构建ZIP，忽略原始上传字节与package中旧world.json。文件名为当前world.name.zip，非法文件名字符做安全替换，中文使用标准下载头编码；导出使用no-store。导出产物先完整生成，再打开下载流，完成/取消/HEAD后清理临时文件。

导出按唯一当前0.5格式重新校验世界卡并保留publication，不包含releases.json和内存检查状态。横跨内容替换的导出或组件读取会被判定失效，不交付混合版本。正文、presentation 和语义 description 各自按标准保留；未知或旧字段明确返回 INVALID_WORLD_CARD/422，不静默丢弃。

## 世界版本与覆盖

本节均为玩家本地 SR 接口。作者托管源只需[公开目录与发行文件](../reference/world-updates.md)，无需实现这些管理路由。

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | /worlds/:id/versions | 只读当前 publication、本地目录与内存检查状态 |
| POST | /worlds/:id/versions/refresh | 明确请求远端完整目录，验证后原子保存，返回新投影 |
| POST | /worlds/:id/apply-version | 从本地目录选定发行记录，下载并校验后原地覆盖 |

版本 GET 与刷新成功均返回 `data.item`：

~~~ts
{
  worldId: string;
  currentVersion: string;
  latestVersion: string | null;
  updateStatus: 'no_source' | 'not_checked' | 'checking' | 'ready' | 'failed';
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  errorCode: string | null;
  versions: Array<WorldReleaseRecord & { supported: boolean }>;
}
~~~

`WorldReleaseRecord` 沿用公开目录的 version、title、published_at、notes、spec_version、artifact 等 snake_case 字段；列表按数字三段版本降序。supported 只在 spec_version 为 0.5 时为 true；其他格式仍可展示，客户端禁用应用并提示检查 SR 版本。latestVersion 取完整有效目录的最大版本，不受 supported 过滤。

currentVersion 来自当前 publication。lastSuccessAt 来自有效目录文件 mtime，lastAttemptAt 为当前进程最近尝试时间，两者均为 Unix 毫秒；errorCode 只表示本进程最近一次失败。updateStatus 优先表达无源、有效进行中检查、最近失败，再区分有有效目录的 ready 和尚无目录的 not_checked。文件缺失、损坏或作品身份不符时按无可用目录返回，不隐式联网。

刷新不需要业务请求体，不接受外部传入的来源地址。Server 只使用该世界的 更新来源 ID 和 update_url，和启动单次检查共用同一应用实例；相同绑定的进行中请求复用到文件发布结束，结束后再次 POST 会重新请求。普通 GET、打开详情/弹窗和导入完成不会发起远端检查。启动检查在 HTTP 监听成功后非阻塞执行一轮，不增加周期任务。

刷新失败使用标准错误包络，保留旧目录及其 mtime；本次尝试与失败只在内存。成功按远端目录整体替换本地原始 JSON，已撤下条目不累计保留；返回版本投影用于客户端立即同步弹窗、详情和列表红点。刷新不改变 publication、world revision、作者内容或运行状态，不发 world.updated。

应用请求体：

~~~json
{
  "version": "1.10.0",
  "expectedSha256": "1111111111111111111111111111111111111111111111111111111111111111",
  "expectedRevision": 7
}
~~~

SHA-256 示例需替换为所选目录记录真实值。服务端校验当前目录仍有该版且哈希一致，下载 URL 从该记录取得；不接受 URL 覆盖、不自动选择最新、不支持同版本强制重装。成功返回 `data.item` 为当前完整世界详情，包含新的 publication 和版本摘要。

下载和导入准备在世界占用前进行。最后应用前重新检查绑定与 expectedRevision、已有玩家角色和状态兼容性；短暂占用覆盖区与该世界叙事/AI 帮答、新会话、状态写入及冲突管理操作互斥，其他世界不受影响。失败按阶段清理或补偿，当前版保持或恢复，不能只改版本号。

成功替换作者定义、publication 与 source/package，保留 worldId、消息、global/session/run 运行状态、本地名称/标签/马赛克和默认预设/模型绑定。保持当前 update_url，不使用旧包中的来源回退；已有 releases.json 原文及 mtime 不因覆盖改变，包括下载期间刚刷新的目录。

无更新源、目录缺失/非法、目标不存在、不支持格式、同版哈希冲突、下载或校验失败、世界忙、revision 冲突、玩家角色或状态不兼容均返回标准错误；不得以旧结果伪装本次成功。本地路径和原始网络凭据不作为公共错误内容返回。成功提交后才向关联会话发布[world.updated](server-events.md#世界内容更新)。

应用能力集中在 `usecases/world-updates/`，通过唯一 index.ts 公开入口装配；世界模块仍负责正式内容、文件串行和替换补偿。check/get/apply 与删除撤销共用同一实例，shutdown 取消网络并等待所有检查、应用和补偿收尾后才关闭数据库。

## 会话、消息与线性历史

| 方法 | 路径 | 能力 |
|---|---|---|
| GET | /sessions/groups/worlds | 按世界分页，含组内全部可见会话的基础信息 |
| GET / POST | /sessions | 会话列表 / 创建 |
| GET / PATCH / DELETE | /sessions/:id | 会话读取 / 修改 / 删除 |
| POST | /sessions/:id/reply-assist | 提交 {requestId,draftText}，UUID 由平台 Composer 生成，草稿上限 100000 字符。成功返回 202 和 {sessionId,requestId,accepted:true} |
| POST | /sessions/:id/reply-assist/:requestId/stop | 取消匹配的帮答，返回 {sessionId,requestId,stopping:true}。已结束或不匹配返回 404 |
| POST | /sessions/:id/narrative/runs | 保存用户消息并受理一次叙事生成 |
| POST | /sessions/:id/narrative/runs/:runId/stop | 显式停止当前匹配的叙事生成 |
| GET | /sessions/:id/narrative/runs | 按游标读取 1–5 轮及已保存消息 |
| GET | /sessions/:id/narrative/runs/:runId | 单轮详情 |
| POST | /sessions/:id/narrative/runs/regenerate | 替换最新用户轮的执行 |
| GET | /sessions/:id/narrative/usage | 已记录的模型用量汇总 |
| GET / HEAD | /sessions/:id/events | SSE 事件连接 / 仅检查响应头 |

会话列表支持 worldId、limit、cursor，不提供关键词搜索。route 解析游标位置后调用 SessionService；列表项的 worldName/cover 通过 WorldService 在 route 组合，同一请求缓存重复世界读取。SessionService 只返回自身的 Session 领域对象。已保存消息通过轮次游标分页读取。整数 query 必须是合法安全整数，再由 Service 校验允许范围。

侧栏读取 `GET /sessions/groups/worlds`。它只接受各出现一次的可选参数 `limit`（默认 50，范围 1–200）和 `cursor`，返回标准分页包络并设置 `Cache-Control: no-store`。每项包含 `{worldId,worldName,sessionCount,lastSessionUpdatedAt,sessions:[{id,title,updatedAt}]}`。标题允许 null，时间为 Unix 毫秒。先按当前请求的会话访问范围筛选，再按世界 ID 分组。仅返回非空组；计数等于完整 sessions 数组长度，最新时间等于其首项 updatedAt。组内按 updatedAt/id 倒序，组间按 lastSessionUpdatedAt/worldId 倒序。游标仅用于此分组查询，以末项位置续页，即使该世界已删除仍可使用。各页反映读取时的数据，刷新从首页开始；空页与末页返回 hasMore:false、nextCursor:null。未知、重复、越界参数或无效游标返回 400 INVALID_REQUEST。

会话列表、创建、详情与更新响应均返回会话的 `runtimeConfig`。配置存储在 `sessions.runtime_config`，三个引用由 SQLite 虚拟生成列维护外键约束。

| API 字段 | JSON 存储键 | 含义 |
|---|---|---|
| narrativePresetId | narrative_preset_id | 必填，叙事预设 |
| apiModelConfigId | api_model_config_id | 可空，创建时省略默认为 null，表示每轮跟随当前叙事预设的模型 |
| replyAssistPresetId | reply_assist_preset_id | 帮答预设，默认 null，表示跟随应用默认值 |
| replyAssistGoal | reply_assist_goal | 帮答目标，最多 2000 字符，默认空字符串 |
| fontSize | font_size | 故事正文字号，13–21 的整数，默认 16 |

`PATCH /sessions/:id` 接受 `title` 和部分 `runtimeConfig`。例如 `{"runtimeConfig":{"fontSize":18,"replyAssistPresetId":null}}` 只调整字号并恢复跟随应用默认，其他配置在同一事务内保留。

会话模型和叙事预设绑定同时为空时，创建、提交叙事和重新生成均返回 `NARRATIVE_MODEL_NOT_CONFIGURED`（400）。在创建会话、追加用户消息或替换旧回复前完成检查。

开场、用户和助手消息经轮次查询读取。摘要 entry 在服务内部维护覆盖边界与原文指纹。savedMessageIds 只列普通消息，tipEntryId 可以指向摘要。

### 运行期间写入锁

本地单进程使用 `infrastructure/cache/RuntimeCache`，与所有 Session/World Service 和叙事用例共享。锁在保存本轮 user 前取得，覆盖上下文、摘要、主模型及结束结果保存。失败、取消和正常关闭均释放；结算完成先解锁，再发布激活通知、usage 与终态。内部持有者令牌按对象身份校验，不接受客户端提供，旧 run 的 finally 不会释放下一轮锁。

| 被拦截的写入 | HTTP | errorCode |
|---|---|---|
| 当前会话 PATCH/DELETE，以及服务内部的无持有者计量/结果写入 | 409 | `SESSION_WRITE_LOCKED` |
| 当前会话 session/run 状态 update，包括空更新、同值和原本会忽略的缺失路径 | 409 | `STATE_WRITE_LOCKED` |
| 该世界任意会话运行期间，global 状态 update | 409 | `STATE_WRITE_LOCKED` |
| 同会话再次提交 run | 409 | `RUN_ALREADY_ACTIVE` |

错误继续使用标准 `{success,errorCode,errorMessage,data}` 包络。读取、事件连接和显式 stop 可以正常使用；其他会话的独立状态及其他世界不受影响。新建不同 ID 的会话不受阻断，因为不修改已有会话或 global 快照。`GET /sessions/:id/history` 已删除，不保留别名；内部 `getHistory` 仍用于上下文构建。

### 创建可用会话

`POST /sessions` 接收 `{worldId,openingId,userCharacterId,runtimeConfig,id?,title?}`，不接受客户端 state。配置必须明确提交，不隐式替换；title 省略时使用开局名称，显式 null 保留无标题。不存在或不属于该世界的开局返回 INVALID_SESSION_OPENING/422；角色必须属于该世界且 user_selectable=true；若该开局声明 user_character_ids，角色还须在名单中，否则返回 INVALID_SESSION_CHARACTER/422。模型和预设通过本域服务检查引用。

create-session 用例在同一个同步事务中校验选择、计算初始快照、创建会话、保存第一条 assistant 消息、写入该 run 的完成结果并推进 tip。任一步失败整体回滚，不留空会话。初始化直接调用属主 Service，不嵌套发布状态事件的用例，不调用模型、凭据服务或作者组件。

- global 使用 worlds.state 当前值，不重置，也不应用开局覆盖。
- session 按 stateDefinition.session 各项的 value 初始化，缺省为 {}。
- 开场 Run 按 run 定义的 value 初始化，再应用 opening.state：仅允许已声明根、整项替换、不深度合并，校验完整根值；未覆盖根保留默认值。所有字段均初始化，load/when 不决定字段是否存在。结果保存为 [{id,value}]，无定义时为 []。
- 正文取 opening.content，一次性将所有精确的 {{user.name}} 替换为所选玩家角色名称；不修改世界原文，不执行组件或其他模板表达式。
- 开场消息为 complete 助手，其 Run 为 completed。初始状态保存在该 Run 的快照。

成功返回 201，data 为 `{item:SessionView,opening:{runId,message}}`。例如 opening 为 `{"runId":"r0","message":{"id":"a0","role":"assistant","content":"欢迎回来。","timestamp":1000,"status":"complete"}}`。item.tipEntryId 等于 message.id。提交后只发布 session.created，其 data.opening 与 201 相同。

消息保持线性父链，重新生成按最新轮次清理旧输出。parentId 可省略，默认当前 tip；显式值不匹配时返回 TIP_CONFLICT。追加只核对本会话当前 tip 与最大 seq。新条目、seq 与 tip 的原子更新归 SessionRepository；没有 setTip 或分支切换接口。

普通消息的存储结构为 `payload: {message: {role, content, timestamp, ...}}`。role 必须与条目一致，content 是字符串，timestamp 是非负整数毫秒。助手消息还可保存 reasoning_content 和 tool_calls，包括中断时尚未完整的函数参数字符串。

消息读取使用公开 Message 投影。内部 entry 的父链、状态快照和摘要元数据留在 Server。

会话范围的读取、修改、状态及 SSE 入口先确认真实会话，再执行可选访问检查；拒绝与不存在统一返回 SESSION_NOT_FOUND。异步检查结束后先检查停机，再确认会话仍存在。配置了访问检查时，会话列表只返回获准条目。

## 叙事提交、重新生成与停止

`POST /sessions/:id/narrative/runs` 正文为：

```json
{
  "input": { "text": "走进庭院，观察门口的守卫。" },
  "expectedTipEntryId": null
}
```

`expectedTipEntryId` 必填；没有历史时为 null，有历史时传最后读取的 tip。输入必须有非空白内容，保存原始文本。请求不接受模型或预设覆盖、requestId、工具列表、prepare 参数。会话存在性、权限、输入、tip 与同会话并发校验失败时，使用 HTTP 错误包络且不追加用户消息；同会话已有运行返回 RUN_ALREADY_ACTIVE/409，tip 过期返回 TIP_CONFLICT/409。

受理时同时保存 running Run 与用户消息，再准备上下文和模型请求。202 的 data 为 `{runId,userEntryId,assistantEntryId,userMessage,tipEntryId,deletedMessageIds}`，tipEntryId 为受理后的真实 tip，普通发送 deletedMessageIds=[]；userMessage 为已保存的 `{id,role:'user',status:'complete',content,timestamp}`，与 run.created 中的用户消息一致。客户端收到响应即可展示用户消息，run.created 按消息 ID 确认或补偿。此时 userEntryId 已持久化，assistantEntryId 仅预分配；202 不代表生成成功。上下文按预设自动裁剪或执行至多一次摘要；一次摘要后仍超限通过 stop_reason=summary_capacity_exceeded 结束，保留已保存用户、摘要与摘要 metrics，摘要失败为 summary_failed。失败/中断摘要不保存记录或计量；成功摘要未知 usage 为 null。之后的配置、历史、预算、凭据或模型错误通过 `run.stopped` 的 stop_reason 返回，保留用户消息；SSE 不返回 error 对象或 errorCode/errorMessage。

助手正常完成、失败或停止时独立保存完整或部分公开快照，包含模型返回的 content、公开 reasoning_content 与 tool_calls；只有公开 reasoning 或工具请求时也保留，完全没有公开内容时只保留用户。SDK 最终快照采用替换语义。助手写入失败不回滚用户；运行期间外部追加由写锁拦截，持久化仍保留 tip 一致性校验。终态 savedMessageIds 与 tipEntryId 表达实际保存结果；后续模型历史以可见正文为底稿，由独立 context 为选中的保留条目追加只读模型旁注；不把 reasoning/工具请求当作提示词正文。内容与计量见 [叙事执行](server-narrative.md)。

`POST /sessions/:id/narrative/runs/:runId/stop` 正文必填 `{assistantEntryId}`，返回 `data:{runId,assistantEntryId,stopping:true}`。同时匹配当前 runId 和 assistantEntryId，旧执行的停止请求不能取消同轮新生成；不匹配或已结束返回 RUN_NOT_FOUND/404。返回值表示已请求停止，最终以 `run.stopped` 及其 stop_reason 为准；保存失败优先于普通取消。断开 POST 或 SSE 都不会代替显式 stop。

`POST /sessions/:id/narrative/runs/regenerate` 发送空请求体，也接受空 JSON 对象。服务端重跑受理时当前会话最新的一轮。普通轮保留同一条玩家输入，零输出失败也可重试。空会话和作者开场返回 409 INVALID_REGENERATION_TARGET，叙事运行中或停止中返回 409 RUN_ALREADY_ACTIVE。提供目标 ID 等字段返回 400 INVALID_REQUEST。

受理前取得会话写锁，在一个事务内删除旧 AI、衔接直接后继、修正 tip 并清除旧结束结果。保留原用户、runId 和摘要，为新输出分配新 assistantEntryId；202 使用普通受理结构，tipEntryId 是提交删除后的实际 tip，deletedMessageIds 为已删 ID（普通发送/无 AI 重试为 []）。提交后发布 message.deleted 与实际 message 状态变化，再使用正常 run.created/增量/用量/终态。准备或生成失败不恢复旧 AI；部分输出按普通发送规则保存，无输出则可对同一用户重试。用量汇总保留的主请求与摘要计量。没有额外的通用消息删除 HTTP 入口。

客户端应先连接 `/sessions/:id/events` 再提交；事件可能早于 POST 响应，按 runId/messageId 关联。断线后重新读取 narrative/runs 判断已保存内容，不自动重发提交。没有事件回放、重启续跑、自动重试或请求去重接口；Web 按这些约束接入会话运行，详见 [Web 运行接入](web-runtime.md)。

## 叙事查询与用量

GET /runs 接受 limit（默认 5，范围 1–5）及绑定会话的 cursor。按创建轮次的稳定分页键倒序，翻页期间追加、摘要或再生均不移动旧轮。尾页 nextCursor 为 null。未知参数、afterSeq、旧游标和跨会话游标返回 400 INVALID_REQUEST。GET /runs/:runId 返回同一 Run 对象，跨会话或缺失返回 404 RUN_NOT_FOUND。以下为一轮被截断时的页响应 data。

```json
{
  "items": [{
    "id": "r1", "status": "stopped", "stopReason": "output_limit_reached",
    "assistantEntryId": "a1", "createdAt": 1100, "finishedAt": 1200,
    "messages": [
      {"id":"u1","role":"user","status":"complete","content":"推门","timestamp":1100},
      {"id":"a1","role":"assistant","status":"partial","content":"门后传来","timestamp":1200,"reasoning_content":"","tool_calls":[]}
    ],
    "usage": {"knownUsage":{"inputTokens":20,"outputTokens":5,"totalTokens":25,"cacheReadTokens":0,"cacheWriteTokens":0},"recordedRequestCount":1,"unknownUsageRequestCount":0}
  }],
  "hasMore": false, "nextCursor": null, "activeRunId": null, "tipEntryId": "a1"
}
```

运行中的 finishedAt 和 stopReason 为 null，completed 的 stopReason 也为 null。stop 接受后可查询 stopping。重连读最新一页，收到终态可按 runId 立即读详情。Run.usage 与同一执行的 run.usage.data.usage 完全相同。

metrics.requests 每项为 `{requestId,provider,modelId,usage,durationMs?,firstTextMs?}`。provider 必须是本次实际调用的 providerId。读取和写入使用同一 schema。

`GET /sessions/:id/narrative/usage` 返回 `data:{knownUsage,recordedRequestCount,unknownUsageRequestCount,latestContext}`。knownUsage 包含 inputTokens/outputTokens/totalTokens/cacheReadTokens/cacheWriteTokens，是已有 metrics 中可信 usage 的合计；unknownUsageRequestCount 统计 usage:null 的已记录请求，不将其视为零。只有用户消息的轮同样可计入主请求。统计按保留的 Run 汇总。

主叙事调用在实际请求发生后将最终编译快照写入本轮 `metrics_json.main.context`：

```ts
{
  requestId: string; // 对应同一 metrics.requests 内的实际调用
  apiModelConfigId: string;
  contextWindowTokens: number;
  contextComposition: { systemBytes: number; summaryBytes: number; historyBytes: number };
}
```

`latestContext` 为 `null` 或：

```ts
{
  inputTokens: number | null;
  contextWindowTokens: number | null;
  modelId: string;
  stale: boolean;
  contextComposition?: { systemBytes: number; summaryBytes: number; historyBytes: number };
}
```

它只选最新已保存的主叙事 assistant 请求，排除 compaction；输入量取该请求真实 usage，未知时为 null，不拿上一轮已知用量替代。记录没有快照时窗口为 null、组成省略，不猜测历史模型窗口。切换配置、当前配置的供应商/模型改变或快照条目的 seq 超过当前 tip时 stale=true；正常追加下一轮或改标题不使旧快照自动过期。没有实际请求或没有保存助手时不产生新快照。

组成按最终发给模型的 UTF-8 消息计算。原生摘要和对话各自计入 summary、history，并计入每条 16 B 的约定开销。userInput 节点渲染后的整段文字归 history，该节点开销和其他提示词节点归 system。自定义节点通过 EJS 引用用户输入时，输出随自定义节点计入 system。上下文窗口使用率取实际 inputTokens/contextWindowTokens。

## 舞台部署配置

`GET /runtime/config` 返回 `data:{stage:{origin,entryPath:"/frame.html"},debug}`，Cache-Control 为 no-store。origin 是含端口的完整公开 HTTP(S) 来源。本地默认从启动时枚举的回环及网卡 IPv4 主站来源中精确匹配请求来源，为匹配的主站返回同一主机的 5177 端口；未知来源使用固定默认值。显式配置部署来源时使用固定配置。来源不能与 Web 同源；HTTPS Web 不允许 HTTP 舞台。debug 是前端调试开关，不返回内部环境变量或凭据。

传入 `?sessionId=:id` 后校验会话访问权限并返回同一部署配置。不存在或无权访问的会话返回 404 SESSION_NOT_FOUND。

默认舞台来源 `http://127.0.0.1:5177`；CLI 配置 SERVER_STAGE_ORIGIN、SERVER_DEBUG=true，以及已有 SERVER_WEB_ORIGIN。舞台由独立静态来源提供，Server 配置接口不启动额外监听器。Web 隔离构建包含 frame.html 和 world-component.html，管理来源仅有 index.html；运行 UI 与 Stage SDK 使用本节叙事和 state 契约。

## 状态接口

两个接口均使用 POST，目标和操作参数放在同一个 JSON 对象中。每次请求只操作一个目标，成功包络的 `data` 直接返回结果数组。

| 路径 | 操作参数 | 结果 |
|---|---|---|
| `/api/v1/state/query` | 可选 `paths` 字符串数组 | 字段行，每行包含 `path`，存在的值包含 `value` |
| `/api/v1/state/update` | 必填 `updates` 数组 | 按输入顺序返回 `StateWriteResult[]` |

| 正文中的 scope | 必填目标字段 |
|---|---|
| `global` | `worldId` |
| `session` | `sessionId` |
| `run` | `sessionId`，可选 `runId`，省略时取最新轮 |

未知字段、混用目标 ID、缺少 ID、空白或带首尾空白的 ID 均返回 400。session/run 使用现有会话访问检查，无权访问或会话缺失返回 `404 SESSION_NOT_FOUND`。轮次缺失或属于其他会话返回 `404 RUN_NOT_FOUND`，世界缺失返回 `404 WORLD_NOT_FOUND`。按 scope 区分的旧 GET/PATCH/PUT 路由已移除。

### 查询字段

查询一个会话的全部根字段时发送 `{"scope":"session","sessionId":"s1"}`。每个实际存在的根返回一行，对象和数组保留完整 JSON 值。指定路径时发送：

```json
{"scope":"session","sessionId":"s1","paths":["coins","inventory.keys","reward","unknown"]}
```

```json
{
  "success": true, "errorCode": null, "errorMessage": "",
  "data": [{"path":"coins","value":8},{"path":"inventory.keys","value":2},{"path":"reward","value":null},{"path":"unknown"}]
}
```

指定字段从同一份目标快照读取，按输入顺序返回，保留重复路径。只有缺失行省略 value。空 paths 通过目标与权限检查后返回空数组。paths 为 null、路径文法错误或容器类型不匹配时返回 400。对象属性使用点号，数组元素使用从零开始的 [n] 下标。超出数组长度的路径按缺失行返回。run 查询直接读取目标轮快照。SQL NULL 和空数组均返回空集合。

### 更新字段

```json
{"scope":"run","sessionId":"s1","runId":"r2","updates":[{"path":"coins","value":10}]}
```

```json
{
  "success": true, "errorCode": null, "errorMessage": "",
  "data": [{"scope":"run","path":"coins","success":true,"errorCode":null,"errorMessage":""}]
}
```

每项必须且只能包含非空字符串 path 和显式 value。请求结构错误整体拒绝。合法批次按输入顺序逐项开启同步事务，读取最新值、计算候选并校验受影响的根。已存在的对象属性、数组元素或整个数组可被替换。缺失路径、没有对应定义的根和同值更新成功忽略。rules 是模型提示，不能授权或阻止公共字段更新。run 更新以本次请求选定的轮次快照为起点，只保存实际变化。

批次接受后返回 200，失败行含业务 errorCode/errorMessage，校验失败可含 stateScope、statePath、rulePath。单项失败仅回滚该项，其他项继续处理。写锁在批次开始和每项事务内检查，冲突返回 `409 STATE_WRITE_LOCKED`。空 updates 同样检查目标、权限和锁。

### 事件与调用方接入边界

state 用例组合属主服务和 StateService，每项实际变化在提交后通过现有会话 SSE 发布 `state.changed`，然后处理下一项。事件仍为 `{path,scope,value}`。global 广播到世界下的全部会话，session/run 仅通知所属会话。手动更新历史轮次只修改其快照，当前轮的订阅者仅接收当前轮变化。完整快照追加等内部流程仍以空事件路径表示整个 scope 替换。查询、同值、缺失路径忽略和回滚均不发布事件。

初次加载和重连可省略 paths 查询各 scope 的全部根。更新成功可能表示字段缺失或值相同，调用方通过查询或已提交事件同步有效值。叙事上下文继续使用内部 getViews/evaluateWhen。详见[会话事件](server-events.md#状态事件)。

## SSE 与下载例外

- SSE 成功返回原始 `text/event-stream`，只有 event/data 帧，data 均为 JSON 对象，不套 HTTP 包络、不输出裸 [DONE]。run.created、run.summarizing、run.summarized、run.delta、run.usage 和 run.completed/run.stopped 使用完整运行身份；每个 accepted run 仅发一次总 usage，再发唯一终态。字段与连接生命周期见 [会话事件](server-events.md)。
- SSE 的 HEAD 只返回响应头，不建立订阅、心跳或事件流。
- 文件成功返回原始字节流，保留MIME、长度和attachment下载头；HEAD 返回响应头且释放已打开资源。
- SSE 握手或文件打开之前的失败仍是普通 HTTP JSON 失败包络；传输已经开始后不把流改成 JSON 包络。

## Web 来源与作者预览

普通 `/api/*` 请求带 Origin 时，只接受服务自身来源或配置的 Web 来源；默认 Web 为 `http://127.0.0.1:5176`，启动参数为 `webOrigin` / `SERVER_WEB_ORIGIN`。不带 Origin 的进程内/命令行调用仍可用；Origin 校验不代替身份认证。未授权来源和 null 来源的业务请求返回 ORIGIN_NOT_ALLOWED/403。

跨来源只放行 `/api/v1/worlds/:id/resources/*` 的 GET/HEAD，不放行世界详情、状态或写入。作者预览由独立静态来源承载，无 API 代理；宿主的只读 bridge 获取状态后仅投影请求的 global 路径。预览部署约束见 [Web 管理](web-management.md)。

## 验证

函数验证使用内存或临时 SQLite、临时文件和最小 CredentialStore 替身，不访问真实凭据。配合 `typecheck`、`lint` 检查接口和边界。state 路由通过进程内请求验证，不启动真实服务或执行浏览器链路测试，前端另有函数级控制器与桥接验证，见 Web 文档。架构lint覆盖modules属主、模块唯一出口、Reader依赖、usecases边界、context唯一公开出口及无叙事/EventHub反向依赖、跨层存储访问和SQL属主；类型检查验证Reader不可调用写方法及事务不能接受异步回调。

## 已安装的舞台组件

`GET /api/v1/plugins/stage-components` 返回启用插件的组件源码、来源实例及有序舞台扩展，供会话 Host 编译并装配。官方阅读器随 SDK 分发。

## 会话上下文激活

`GET /api/v1/sessions/:id/context-activation` 校验会话访问权限，返回业务数据 `{sessionId, contextActivation}`，禁用 HTTP 缓存。无记录时 contextActivation 为 null，有记录时包含 lorebook 与 characters 两个数组。服务按会话记录的 ID 顺序从当前所属世界卡投影。

- 世界书项返回 `{id,title,condition}`。title 可为 null。condition 包含 mode，可携带 enabled（已关闭时为 false）、keywords、keywordLogic、excludeKeywords 和 when。
- 角色项返回 `{id,name,avatar}`，缺省头像为 null。任一类别中，当前世界卡已缺失的项只返回原始 id。

## Markdown 阅读样式

管理端通过 `GET /api/v1/markdown-styles` 枚举数据根中的 UTF-8 样式文件。响应数据含 `items: [{id,name,version}]` 与 `invalid: [{file,reason}]`。内置默认项由客户端提供。通过 `POST /api/v1/markdown-styles/import` 上传 multipart 字段 `file`，每份 CSS 上限 256 KiB。同名同内容复用，同名不同内容返回 409。导入成功与 `GET /api/v1/markdown-styles/:id` 均返回 `{id,name,version,source}`。文件名按 Unicode 归一化、不区分大小写识别，版本为文件内容 SHA-256。舞台通过现有宿主桥接接收样式。

管理端通过 `DELETE /api/v1/markdown-styles/:id` 删除导入的 CSS 文件，返回 `data.id`。找不到样式返回 404，默认阅读样式不能删除。

## 界面主题

`GET /api/v1/themes` 按文件名枚举可写数据目录 `styles/themes/`，返回 `data.items[{file,theme}]`。目录主题的 `file` 为 ID，`theme` 含 `manifest` 对象与 `css` 原文。旧配色 JSON 返回原有结构。无效条目逐个跳过。暗色、亮色随 Web 分发。新工作区的导入目录为空。

`POST /api/v1/themes/import` 接收 multipart 字段 `file`，支持单个 ZIP 或旧配色 JSON。ZIP 上限 400 KiB，清单上限 8 KiB，界面 CSS 上限 128 KiB，可选的同目录 `reading.css` 上限 256 KiB。旧 JSON 上限 64 KiB。主题通过界面契约校验后安装到主题目录，配套 CSS 使用独立阅读样式的校验规则，保存为 `styles/markdown/theme-<id>.css`。同名同内容的阅读样式可复用，内容冲突返回 409，导入失败保留原有条目。成功返回 `data.id` 和最新主题列表 `data.items`，包内含阅读样式时同时返回 `data.readingStyle`（id、name、version、source）供客户端立即应用。保留 ID 或重复 ID 返回 409。单包同时声明亮色与暗色或文件无效时返回 400。包结构与示例见[界面主题契约](../design/UI-SPEC.md#主题包)。

管理端通过 `DELETE /api/v1/themes/:id` 按主题 ID 删除导入的 ZIP 主题目录或旧配色 JSON，返回 `data.id`。内置主题返回 400，找不到主题返回 404，重复 ID 或主题目录内还有其他文件时返回 409。

## 插件管理

`POST /api/v1/plugins/install` 接收 multipart 文件字段 `file`（插件 ZIP）。首次安装和初始化完成后返回 201 和 `data.item`。同 ID 普通插件返回 409 `PLUGIN_OVERWRITE_CONFIRMATION`，其 `data` 包含 `id`、`name`、`currentVersion`、`incomingVersion`、`pending` 和 `token`。只有同 ID 目录而没有安装记录时也返回此确认响应，currentVersion 为 null。管理页提示覆盖旧文件，确认后首次安装成功返回 201。用户确认后，以同一文件和 multipart 文本字段 `confirmation=token` 重传。覆盖成功返回 200 和 `data.item`。文件、安装代次改变或服务重启后须重新确认。插件仍参与活动 Run 时返回 409 `PLUGIN_IN_USE`。发行保留 ID 或安装并发冲突返回 409 `PLUGIN_INSTALL_CONFLICT`。无效包或初始化失败返回 422，待完成安装可显式重试或重新导入。

`POST /api/v1/plugins/:publisher/:name/run-data/query` 接受 `{sessionId, runId}`。服务端验证会话访问权、插件启用状态、插件清单的舞台组件导出以及 Run 归属。所有世界均可引用已启用插件的公开组件。成功信封的 data 为 `{runId, dataVersion, data}` 或 null。无权访问的会话和跨会话 Run 返回 404；插件已停用或未导出舞台组件时返回 409 `PLUGIN_RUN_DATA_UNAVAILABLE`。

`GET /api/v1/plugins` 列出当前登记的插件。每个成功加载的条目保留默认 name、description，有 locales 声明时同时返回按语言索引的 translations。首次目录读取按需加载并缓存翻译，客户端切换语言时逐字段回退。插件级路径前缀为 `/api/v1/plugins/:publisher/:name`。PATCH /enabled 和 PATCH /audit 接受 `{"enabled":true|false}`，DELETE /audit 清除该插件的执行日志，POST /retry 显式重试安装未完成或加载失败的已登记插件。GET /setting 读取设置组件源码。GET /kv?key= 读取单键，GET /kv?pattern= 按 GLOB 匹配并列出键值，PUT /kv 写入单键。设置宿主绑定当前插件；舞台宿主附加 sessionId，服务端验证会话访问权及插件启用状态和舞台组件。实时业务事件通过既有会话 SSE 投递。见[服务端插件契约](server-plugins.md)。
