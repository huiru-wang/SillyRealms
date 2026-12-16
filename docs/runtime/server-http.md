# Server HTTP 契约

## 调用边界

领域路由位于 `apps/server/src/domains/<name>/routes.ts`，跨域会话详情查询的路由位于 `apps/server/src/module/session-detail/routes.ts`。两者由 `app/mount.ts` 挂载。其他域通过 `index.ts` 使用公开业务接口。Service 跨域读取依赖 Reader，Repository 仅由本域 Service 使用。单域 CRUD 可从路由调用 Service。跨域写入由属主域的 operations 或独立流程编排，通过注入的同步 TransactionRunner、写许可和属主 Service 完成。

数据库和 EventHub/SSE 分别位于 `src/infrastructure/database/` 和 `src/infrastructure/events/`。`src/domains/models/` 负责 Pi 模型目录查询、连接配置和连通性检测。`src/domains/narrative/` 提供进程内的单轮叙事调用和叙事工具。

Service 公共输入输出采用显式驼峰领域类型，存储行到领域对象的转换位于 Service，存储行及列名留在模块内部。HTTP 使用 V2 管理接口契约；跨模块展示字段由 route 调属主 Service 组合，不放回 Repository JOIN 或相互依赖的 Service 展示逻辑。作者 JSON、状态键及文档协议里的键不做递归改名。

业务接口统一前缀为 `/api/v1`。以下路径均省略此前缀，健康检查 `GET /health` 除外。V2 使用独立数据库；Web 接入世界内容库、预设、模型配置、设置和基础会话和叙事运行页。新库使用 `user_version=48`。首次启动使用空工作区，旧格式数据库由对应版本的程序打开。世界展示使用可空的 `worlds.presentation_json`，作品发行信息使用必填的 `worlds.publication_json`。createApp 必须同时装配 services 和 usecases；server在每次监听HTTP前执行initialize，业务播种不在openDatabase内。initialize 在同一同步事务中调用 presets.ensureBuiltins 和 settings.ensure，缺失时恢复稳定 ID 为 sr-default-preset 的内置预设并补齐设置记录。已存在的预设内容、revision、时间戳和设置（包括自定义默认项、显式 null）不覆盖；同名自定义预设不覆盖，恢复项采用名称避重。默认模型保持 null，不创建模型或凭据；不需要前端向导。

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
- 资源创建返回 201，普通成功返回 200。删除也返回 200 包络，不使用无正文的 204。
- 健康检查返回成功包络，data 为 `{ ok: true }`。
- 失败保留正确的 HTTP 4xx/5xx 状态，不用 200 表示失败。
- 错误码、中文描述及 HTTP 状态统一定义在 `src/platform/errors.ts`。可公开的参数详情并入 errorMessage，不新增 detail/error 等字段。
- 未知异常统一为 INTERNAL_ERROR/500，不暴露原始 SQL、路径、堆栈或回调异常内容。

普通JSON写入请求使用 `Content-Type: application/json`（也接受 application/*+json），正文必须是 JSON 对象。普通结构字段使用 Service 的 camelCase 命名。世界卡 data 保留作者协议。预设文件和 CRUD 使用相同的 config。业务校验由对应 Service 或用例完成。模型 test 不要求请求正文。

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
| GET | /providers/models | 按 provider 分组的应用模型目录、能力参数与消息顺序兼容性 |
| GET / PATCH | /app-settings | 读取 / 更新应用默认预设、模型、语言、封面马赛克密度和模型代理地址 |

应用语言由 `AppSettings.locale` 保存，只接受 `zh-CN`、`en` 和 `ja`，新安装默认 `zh-CN`，重新打开当前格式数据库时保留已保存的语言。GET 返回 `data.item.locale`；PATCH `{"locale":"en"}` 只更新语言，未提交的默认预设/模型保持原值，其他字段更新也不重置语言。不接受 null、空字符串或未知语言。设置为应用实例共享值；切换成功后开始的新请求使用新语言，已捕获上下文的运行继续使用原语言。

`AppSettings.coverMosaicDensity` 为 8–64 的整数，默认 24，表示列表封面短边的采样格数。PATCH 只更新提交的值，拒绝 null、小数和越界值；保存语言或默认项不重置密度。密度为应用实例设置，不随世界卡导出。

删除预设时如仍有引用，返回 409 `REFERENCE_CONFLICT`。响应的 `errorMessage` 列出实际引用该预设的应用默认设置、世界卡名称及会话标题。同名记录和未命名会话附带 ID。

预设列表支持 type、limit、cursor；模型配置列表支持 limit、cursor，也保留显式 offset 分页。cursor 与 offset 不能同时使用；游标绑定对应资源及筛选条件，不能挪到其他查询。Service 只接收类型化分页参数，HTTP 负责游标编码。

预设详情返回 `{id,source,revision,type,name,description,config,createdAt,updatedAt}`。列表返回省略 config 的摘要。类型为 narrative，config 包含 schemaVersion、nodes、contextStrategy。模型选择由会话保存。

旧版 v6 便携文件导入时丢弃 modelParameters。创建和更新预设使用严格校验，提交模型绑定或参数会返回校验错误。

`GET /api/v1/api-model-configs/options/text` 分页返回文本模型的 `{id,name}`，按创建时间倒序，同一时间按 ID 倒序。兼容缺少能力标签的旧连接，包含文本生成及图文转文本连接。传入 `identity=1` 时每项另含 `providerId`、`modelId`，用于区分同名连接。单条详情 `GET /api-model-configs/:id` 返回 Pi 对当前连接计算的只读 `thinkingLevels`，目录中找不到聊天型号时返回空数组。

创建接收 `{name,description,type,config}`（可提供 id）。PATCH 接收修改字段及必填 expectedRevision，成功后 revision 加一；版本过期返回 PRESET_REVISION_CONFLICT/409，保持服务端内容不变。温度可省略，表示未指定；summaryPrompt 只有 rolling_summary 策略要求非空。

叙事预设须包含唯一的只读 {"id":"context","kind":"context"} 节点。标准模板以 context 结尾。custom 节点可放在 context 前后，状态由 EJS 显式输出。启用节点按顺序以 EJS 渲染，prompt 可为空。保存和导入检查语法及顺序。

默认模板接口返回 `data.item`，没有 ID/revision，不创建持久化记录。便携文档为 `{type,name,description,config}`，type 必填，config.schemaVersion 必须为 6。模型绑定不随文件传输，导入后为 null。导入成功返回领域详情。导出使用同一便携文档协议，当前名称加 .json，排除 ID、revision、时间戳；GET/HEAD 下载成功不套包络。文件导入与导出由 PresetService 校验。

模型创建接收 `{name,providerId,modelId,apiKey}`，ID 由服务端生成；PATCH 接收上述字段的非空子集，省略 apiKey 保留原值，更换 providerId 必须同时提供新 apiKey。客户端不能传 credentialRef。响应为 `{id,name,providerId,modelId,taskTags,credentialStatus,createdAt,updatedAt}`，不返回密钥或引用。credentialStatus 为 configured（凭据存在）、missing（未保存或不属于当前存储）、unavailable（存储不可访问），不代表已验证模型调用。

`GET /providers/models` 返回 `data.items: ProviderModelGroup[]`，服务端按 providerId 聚合 Pi 目录与独立 TTS 目录。每个型号都有只读 taskTags，同名服务商共用一组，同一型号具有聊天能力时保留聊天元数据。项目图像模型通过共享 Pi registry 注册，TTS 目录可离线读取。

项目模型代理由两组既有管理接口配置。`GET/PATCH /app-settings` 的 `proxyUrl` 接受无认证的 HTTP/HTTPS 代理端点，提交 `null` 或空字符串清空。`POST /api-model-configs` 和 `PATCH /api-model-configs/:id` 接受布尔值 `useProxy`，默认关闭。PATCH 省略字段时保留原值，模型列表与详情返回开关。新请求只在开关开启且地址非空时使用项目代理；其他情况沿用原有网络路径。

聊天、摘要、文本连接测试、TTS 和已有生图操作共用此规则，包括项目 WebSocket 和供应商结果下载。Pi 的 Bedrock 使用单次调用的代理环境，Codex Responses 启用代理时使用上游 SSE。Pi 1.5.0 的 Google Generative AI 与 Google Vertex 拒绝自定义 fetch，指定项目代理时返回 `MODEL_PROXY_UNSUPPORTED`；经支持的中转供应商调用同名模型时按所选供应商 API 判断。可识别的代理连接失败返回 `MODEL_PROXY_CONNECTION_FAILED`（502），不改直连重试。浏览器的资产加载和会话 SSE 沿用现有路径。

创建、编辑和按用途查询配置共用五种标签：`text-generation`、`image-text-to-text`、`text-to-image`、`image-text-to-image`、`text-to-speech`。例如 `GET /api/v1/api-model-configs?task=text-to-speech` 分页返回已保存的语音连接。项目图像型号显式声明是否支持纯文本和参考图。下架型号允许保留原身份改名、更新凭据；由会话或默认设置引用的聊天连接改为纯媒体用途时返回 409 REFERENCE_CONFLICT。

服务端内部通过 `modelOps.describe(id, 'tts')` 读指定 TTS 配置的输入 JSON Schema。生成时先执行 `modelOps.prepare('tts' | 'image', {modelConfigId, ...input}, {signal, resolveRef})`，再将准备结果传给对应的 `synthesizeSpeech` 或 `generateImages`。准备阶段固定模型和凭据，调用方按需提供有权限的参考资源读取器。结果为一份音频或有序图片列表，每项含 bytes、mimeType，图片可附带文本。模型域不写入文件，也不产生会话事件。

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

文本模型的 `POST /api-model-configs/:id/test` 只读取已保存模型配置及其凭据，通过 Pi 注册表的 `completeSimple` 发起一次短文本调用，传给 pi 的 maxTokens 为 min(64, model.maxTokens)，整体等待上限 30 秒，不自动重试。成功返回 `data:{connected:true,providerId,modelId,durationMs,usage}`；usage 为标准 token 字段或 null。失败使用普通错误包络，不返回 `connected:false`、供应商原文、模型回复或凭据引用。此接口不创建会话、entry 或 run，也不修改 credentialStatus；检测成功不保证任意叙事消息顺序都兼容。

凭据由独立 credentials 模块保存，默认适配 macOS Keychain，引用按 V2 dataRoot 隔离，数据库只存引用。其他平台默认返回存储不可用，可由启动装配注入 CredentialStore。模型用例协调凭据和配置：写入数据库失败时补偿凭据；删除先检查数据库引用并删记录，再删凭据。凭据清理失败返回 CREDENTIAL_DELETE_FAILED/503，可重试相同 DELETE；补偿失败返回 CREDENTIAL_COMPENSATION_FAILED/500。跨资源流程不是数据库强事务，未提供进程崩溃恢复保证。

默认设置为 `{defaultPresetId,defaultApiModelConfigId}`。PATCH 只更新提交字段，显式 null 清除默认，不存在的引用由属主 Service 报错。导入世界时复制默认叙事预设。创建会话时，服务端将选定的模型写入会话 runtimeConfig。更改应用默认模型后，已有会话保留已保存的选择。应用设置和会话引用的模型受删除保护，世界也可引用叙事预设。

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
| POST | /worlds/tags/rename | `{name,newName}` 在事务内修改标签名称，保留位置及世界绑定，递增受影响世界的 revision，返回标签列表。空名称返回 400，已使用的名称返回 409 |
| POST | /worlds/tags/delete | `{name}` 在同一事务中从所有世界移除该标签，递增受影响世界的 revision，返回当前标签列表 |
| GET | /worlds/:id/ui/component-sources | 已解析组件源码及按组件 ID 返回的错误 |
| GET / HEAD | /worlds/:id/original | 下载或检查已保存原件 |
| GET / HEAD | /assets/worlds/:id/* | 读取或检查包内组件、素材等资源 |
| GET / HEAD | /assets/plugins/:publisher/:name/* | 按相对路径读取插件运行时媒体目录 |
| POST | /assets/worlds/:worldId/assets/* | 写入世界包素材目录，返回当前世界的资源路径 |
| POST | /assets/plugins/:publisher/:name/* | 写入已安装插件的运行时媒体目录，返回带插件 ID 的资源路径 |

手动导入首先提交 multipart 的 `file`。无匹配时返回 201。按 `data.id` 或 trim 后名称查询所有匹配副本，命中时返回 409 `WORLD_IMPORT_CONFIRMATION`，data 包含 id、name、version、token 和 candidates（id、name、version、revision、createdAt、sessionCount）。再次提交同一文件，附带 token 和 action。copy 创建独立副本（201），replace 还需 targetId，原位覆盖成功返回 200。token 绑定文件、匹配依据及候选副本的修订。按名称跨作品覆盖时保留所选本地 ID，采用导入卡的更新源，清除旧发行目录。

世界列表支持 q（名称包含匹配，最多 200 字符）、tag（可重复，精确匹配全部所选标签）、limit（1–200，默认 24）、cursor；不接受 offset/tagId。按 createdAt/id 倒序进行 keyset 分页，编辑内容或状态不改变顺序。游标绑定名称及标签筛选，不能挪到其他查询。Repository 读取摘要、正式发行信息并批量读取本页标签，不逐世界读取作者正文；sessionCount 由 route 调 SessionService 批量组合，版本摘要由同一 worldUpdates.getSummaries 读取本地目录后批量聚合，不跨模块 JOIN，也不访问远端。

列表及详情的 contentKey 用于使同版本覆盖后的渲染缓存失效。列表项为 `{id,contentKey,name,cover,coverMosaicEnabled,tags:string[],sessionCount,createdAt,updatedAt,currentVersion,latestVersion,updateStatus}`。详情为 `data.item`，顶层字段包括 id、contentKey、revision、specVersion、name、presentation、cover、coverMosaicEnabled、tags、characters、resources、openings、lorebook、stateDefinition、ui、extensions、publication、currentVersion、latestVersion、updateStatus、defaultPresetId、createdAt、updatedAt。不再包装 item.data 或返回空 warnings；stateDefinition 是作者声明，详情不包含运行 state。presentation 为 null 或 `{type:"markdown",text:string}` / `{type:"component",component:string}`；不接受字符串简写。角色和开局的 presentation 使用相同结构，角色正文为 prompt；作者对象内部协议键不递归转换。publication 为严格 WorldPublication 对象，内部沿用 creator_notes、release.published_at、update_url 等作者协议键；不是任意 metadata 字典。

会话舞台通过 `GET /api/v1/sessions/:id?include=stage` 获得 `{item, stage: {world, deployment}}`。`module/session-detail` 在会话鉴权后读取会话，检查关联世界可读，再取该世界及内容标识。两个投影复用同一份世界数据，部署配置按请求来源解析。响应设置 `Cache-Control: no-store`。世界投影含发行版本、内容标识、舞台入口和扩展、消息渲染规则、组件标识和路径，以及 SDK 使用的世界名称、角色和资源引用。`data.stage.world` 只包含 `id, contentKey, version, specVersion, ui, info`。普通会话响应不附带舞台，两个投影都不包含组件源码。

标签定义按类型和名称唯一。世界库标签栏使用世界类型标签的工作区排序，只显示有关联的标签。首次导入和导入副本按卡内名称复用或创建标签，关联表保存卡内顺序。覆盖及版本更新保留本地关联。导出时按卡内顺序写回名称数组，标签 ID 仅在本地数据库中使用。

PATCH 仅接受 name、tags、coverMosaicEnabled、defaultPresetId 的非空子集，以及必填 expectedRevision。只写提交的管理列；标签 trim、去重并保留顺序，与 revision 更新在同一事务中完成。成功 revision 加一；过期返回 WORLD_REVISION_CONFLICT/409，引用不存在或校验失败不部分保存。显式 null 清除世界默认引用。默认预设引用是本机配置，不随世界卡导出。不提供 POST /worlds、PUT /worlds/:id/tags 或旧 /tags 别名；除上述马赛克保留键外，作者内容与运行状态不通过管理 PATCH 更新。

`coverMosaicEnabled` 是 `extensions.cover_mosaic_enabled` 的布尔投影，缺省 false。管理写入只合并这一键到 `worlds.extensions_json`，保留其他扩展项，并复用 expectedRevision 的原子更新；不接受任意 extensions 覆盖。列表摘要仅投影该键，不逐世界读取完整内容。正式卡协议为 `data.extensions.cover_mosaic_enabled`，只接受布尔值，普通导出和再次导入保留 true/false；下载原件返回当前安装版保存的原始字节，管理修改不改写原件；OTA 成功后原件为选定发行文件。

世界详情、成功导入、管理保存和应用版本都返回 `data.item.ui`，会话舞台使用 `data.stage.world.ui`。两者都是必有的可空字段，非空时遵循[世界卡声明](../reference/world-card.md)，保留 `components`、`stage_main`、`stage_slots` 和 `message_rules` 的原始层级及声明顺序。无 UI 的卡返回 `ui: null`，显式空对象保留为 `{}`。列表不带 UI。旧字段和混合响应不受支持，Server、Web 主站和隔离舞台应成套更新。

`GET /worlds/:id/ui/component-sources` 返回 `data: {contentKey, items: [{id, component}], errors: Record<string,string>}`。只读取 `ui.components` 声明的文件，`component` 是 TSX 源码。没有声明时返回空数组和空错误表。文件读取失败按组件 ID 报错，不暴露磁盘绝对路径。服务端校验声明、路径、编码和大小，不执行作者代码。客户端按需编译，源码和当前声明的 `contentKey` 必须一致。旧源码路径已移除，无别名。

宿主写入资源时发送 `Content-Type: application/octet-stream` 和原始文件字节。URL 各路径段分别编码。新建返回 201，覆盖返回 200，响应中的 `data` 为资源路径字符串，例如 `sr-asset://assets/portraits/keeper.png` 或 `sr-asset://plugins/acme/reader/voices/intro.wav`。上限为 100,000,000 字节，超限返回 413。目录冲突返回 409，正文类型错误返回 415。世界素材根保留的舞台依赖文件 `sr-stage-npm.cjs` 只通过世界包安装。

服务端调用方可直接使用 `services.assets.write({kind, id}, relativePath, bytesOrStream)`，接收相同的资源路径。上传在数据根的 staging 目录暂存，写完后原子替换文件，取消或失败时清理暂存内容。整个写入只涉及文件，读取已有世界或插件信息确定归属。

资源 GET/HEAD 统一位于 `/api/v1/assets/`。世界路径从指定世界的 `package/` 起算，例如 `assets/cover.png`、`components/intro.tsx`。插件路径从 `<dataRoot>/plugin-data/<publisher>/<name>/media/` 起算。每个文件按实际相对路径读取，缺失返回空正文的 404，音频支持单区间 Range（206，越界 416）。读取无需会话绑定。

原件下载固定文件名为 `original.json` 或 `original.zip`，反映已保存的原始字节。包资源路径允许子目录，拒绝路径穿越和符号链接；资源响应包含 MIME、nosniff、只读文档 CSP 和 Access-Control-Allow-Origin: *；使用再验证缓存策略和随当前内容变化的验证标识，使同路径资源在发行覆盖后重新获取。文件打开和流生命周期在世界模块内部处理，资源范围不包含世界根部 releases.json。

DELETE `/worlds/:id` 在 `deleteSessions=true` 时一并删除关联会话；省略或显式传 `false` 时，若存在会话则返回 WORLD_HAS_SESSIONS/409。可传 `expectedSessionCount`（非负安全整数），服务端在删除事务内核对数量，发生变化返回同一冲突并保留世界和会话。Web 在打开确认弹窗前读取计数，确认后提交对应参数。

删除由用例编排：在同一个同步数据库事务中，通过 SessionService 删除该世界的全部关联会话及其消息，再删除世界和标签；沿用 SESSION_WRITE_LOCKED，任一会话正在运行或任一步骤失败时，整个事务回滚。配置 canAccessSession 时逐一检查关联会话的访问权限；异步检查后在事务内重新查询，发现未授权的新会话时返回 WORLD_HAS_SESSIONS，保持数据不变。数据库提交后同步撤销该世界的检查/下载，再清理整个世界根目录，包括 source/、package/ 和 releases.json。世界覆盖占用期间拒绝冲突删除；晚到检查不能重建已删除目录。目录缺失视为已清理；DB 已不存在但目录残留时，重试同一 DELETE 仍会清理并返回成功。两者均不存在返回 WORLD_NOT_FOUND。

文件清理失败返回 WORLD_FILES_DELETE_FAILED，不回滚已完成的 DB 删除；调用方可重试。文件写入/删除按世界串行，并拒绝不安全的世界根目录；不会跟随内部符号链接删除外部目标。

世界模块内部职责：`parser.ts` 解码 JSON、调用统一校验并转换卡片与领域对象；`validation.ts` 校验卡结构、引用、状态与条件表达式；`assets.ts` 读取组件源码并检查资源引用；`archive.ts` 处理导入文件、ZIP 解压和导出打包；`files.ts` 管理目录、暂存、发布、清理和文件流。条件表达式只做静态验证，不执行。上述实现通过 `service.ts` 对外提供能力，不改变本节 HTTP 和磁盘布局契约。

世界导入采用multipart/form-data，HTTP 层按实际字节限制读取正文流并保留 boundary，不依赖 Node 适配器 Request 对象具有原生 Fetch 内部状态。只接受一个file字段，扩展名为.json或.zip。上传原名只用于判断格式，不保存、不参与导出命名；保留上传原始字节。ZIP根目录为world.json，资源只能位于components/和assets/，允许子目录；验证重复/冲突路径、符号链接、大小、资源引用和世界卡内容。JSON导入不能引用不存在的包内资源。卡使用spec_version和data，不再要求固定spec标识，导出也不生成spec。接受 0.8，且必须有正式 publication；旧格式、旧展示字段、角色content与旧消息替换content均明确拒绝。不会从extensions推断作品身份或发行版本。

启动安装内置 ZIP 和手动上传共用世界导入流程。启动时只要清单 ID 或名称匹配便跳过。手动首次导入使用 data.id，选择继续导入时生成独立 UUID，覆盖保留目标 worldId。副本在本机继续跟踪原更新源；导出时若本机 ID 与更新源 ID 不同，则省略该源的 update_url。

导入由用例读取应用默认预设引用，调用WorldService暂存、校验、发布文件并写入世界及标签；失败清理本次操作产生的数据和文件。数据库事务不包围异步文件操作；清理失败显式返回WORLD_IMPORT_CLEANUP_FAILED。

当前世界导出从DB读取世界卡与标签，结合package/当前资源重新构建ZIP，忽略原始上传字节与package中旧world.json。文件名为当前world.name.zip，非法文件名字符做安全替换，中文使用标准下载头编码；导出使用no-store。导出产物先完整生成，再打开下载流，完成/取消/HEAD后清理临时文件。

导出按唯一当前0.8格式重新校验世界卡并保留publication，不包含releases.json和内存检查状态。横跨内容替换的导出或组件读取会被判定失效，不交付混合版本。正文、presentation 和语义 description 各自按标准保留；未知或旧字段明确返回 INVALID_WORLD_CARD/422，不静默丢弃。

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

`WorldReleaseRecord` 沿用公开目录的 version、title、published_at、notes、spec_version、artifact 等 snake_case 字段；列表按数字三段版本降序。supported 只在 spec_version 为 0.8 时为 true；其他格式仍可展示，客户端禁用应用并提示检查 SR 版本。latestVersion 取完整有效目录的最大版本，不受 supported 过滤。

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

下载和导入准备在世界占用前进行。最后应用前重新检查绑定与 expectedRevision、已有玩家角色和状态兼容性；短暂占用覆盖区与该世界叙事、新会话、状态写入及冲突管理操作互斥，其他世界不受影响。失败按阶段清理或补偿，当前版保持或恢复，不能只改版本号。

成功替换作者定义、publication 与 source/package，保留 worldId、消息、global/session/run 运行状态、本地名称、标签、马赛克设置和默认叙事预设。保持当前 update_url，不使用旧包中的来源回退；已有 releases.json 原文及 mtime 不因覆盖改变，包括下载期间刚刷新的目录。

无更新源、目录缺失/非法、目标不存在、不支持格式、同版哈希冲突、下载或校验失败、世界忙、revision 冲突、玩家角色或状态不兼容均返回标准错误；不得以旧结果伪装本次成功。本地路径和原始网络凭据不作为公共错误内容返回。成功提交后才向关联会话发布[world.updated](server-events.md#世界内容更新)。

在线检查、版本目录协议和下载归 `domains/worlds/updates/`，跨域由 `domains/worlds/index.ts` 公开。手动覆盖和在线应用通过 `operations/replace-world.ts` 共用更新锁、会话角色检查、暂存清理及提交后的 `world.updated` 通知。WorldService 负责内容、文件切换和失败补偿。启动、版本查询、应用、删除撤销和关闭共用一个更新实例。关闭时取消网络任务并等待补偿完成后再关闭数据库。

## 会话、消息与线性历史

| 方法 | 路径 | 能力 |
|---|---|---|
| GET | /sessions/groups/worlds | 按世界分页，含组内全部可见会话的基础信息 |
| GET / POST | /sessions | 会话列表 / 创建 |
| GET / PATCH / DELETE | /sessions/:id | 会话读取 / 修改 / 删除 |
| GET | /sessions/:id?include=stage | {item, stage: {world, deployment}}，沿用会话详情授权 |
| GET | /sessions/:id/runs | 按游标读取 1–5 轮及已保存消息 |
| GET | /sessions/:id/runs/:runId | 单轮详情 |
| GET | /sessions/:id/usage | 已记录的模型用量汇总 |
| GET / HEAD | /sessions/:id/events | SSE 事件连接 / 仅检查响应头 |

Run 列表、详情和已记录用量直接由 `domains/sessions` 提供。列表在同一读事务中取会话末端、Run 分页及活动 Run，批量读取本页消息并按 Run 分组。详情以会话 ID 和 Run ID 定位，在同一读事务中读取该轮消息。两者使用相同的公开 Run 投影。

会话列表支持 worldId、limit、cursor，不提供关键词搜索。route 解析游标位置后调用 SessionService；列表项的 worldName/cover 通过 WorldService 在 route 组合，同一请求缓存重复世界读取。SessionService 只返回自身的 Session 领域对象。已保存消息通过轮次游标分页读取。整数 query 必须是合法安全整数，再由 Service 校验允许范围。

侧栏读取 `GET /sessions/groups/worlds`。它只接受各出现一次的可选参数 `limit`（默认 50，范围 1–200）和 `cursor`，返回标准分页包络并设置 `Cache-Control: no-store`。每项包含 `{worldId,worldName,sessionCount,lastSessionUpdatedAt,sessions:[{id,title,updatedAt}]}`。标题允许 null，时间为 Unix 毫秒。先按当前请求的会话访问范围筛选，再按世界 ID 分组。仅返回非空组；计数等于完整 sessions 数组长度，最新时间等于其首项 updatedAt。组内按 updatedAt/id 倒序，组间按 lastSessionUpdatedAt/worldId 倒序。游标仅用于此分组查询，以末项位置续页，即使该世界已删除仍可使用。各页反映读取时的数据，刷新从首页开始；空页与末页返回 hasMore:false、nextCursor:null。未知、重复、越界参数或无效游标返回 400 INVALID_REQUEST。

`GET /sessions/:id` 返回 `{item}`，指定 `?include=stage` 时额外返回 `stage`，两种查询的 `item` 相同，均按会话鉴权并使用 `Cache-Control: no-store`。只支持省略查询参数或传一次 `include=stage`，其他值、未知参数和重复参数返回 400。插件设置和独立预览通过 `GET /deployment` 读取部署信息。

这两种详情查询中的 `item.runtimeConfig` 额外含只读的 `narrativePreset: {id, source, type, name, description, revision}`。服务端只查询当前绑定预设的元数据，`id` 等于 `narrativePresetId`。`source` 是来源插件完整 ID 或 null。详情不含提示词、模型连接详情或凭据。该对象不能作为创建或修改的输入。

会话列表、创建、详情与更新响应均返回会话的 `runtimeConfig`。配置存储在 `sessions.runtime_config`，两个引用由 SQLite 虚拟生成列维护外键约束。

| API 字段 | JSON 存储键 | 含义 |
|---|---|---|
| narrativePresetId | narrative_preset_id | 必填，叙事预设 |
| apiModelConfigId | api_model_config_id | 可空。创建时省略或传 null，由服务端选定初始模型 |
| thinkingLevel | thinking_level | 当前会话的主叙事思考档位。null 沿用 Pi Agent 默认，旧 JSON 缺键时读作 null |
| fontSize | font_size | 故事正文字号，13–21 的整数，默认 16 |

PATCH /sessions/:id 接受 title 和部分 runtimeConfig，例如 {"runtimeConfig":{"fontSize":18}}。其他字段在同一事务内保留。

创建会话时，显式指定模型 ID 则校验并保存该模型。自动选择时优先使用支持文本生成的应用默认配置，其次选择最新创建的文本模型配置，同一创建时间按 ID 倒序。没有候选时保存 null，仍可进入开场。

旧会话可用 `{"onlyIfModelUnset":true,"runtimeConfig":{"apiModelConfigId":"模型配置 ID"}}` 补选。此请求只接受一个非空模型 ID。事务中若已存在选择，直接返回当前会话。手动切换使用普通 PATCH，绑定改变时在同一事务中清空思考档位。重选相同连接保留档位。

单独调整档位使用 `{"expectedModelConfigId":"当前连接 ID","runtimeConfig":{"thinkingLevel":"high"}}`，恢复默认时传 null。服务端按绑定检查当前型号的有效档位。其他客户端已切换绑定时返回 409，型号不支持指定档位时返回 422。

每次 `PATCH /sessions/:id` 成功后向当前会话发布一次 `session.configuration.updated`，包括重复提交相同值和条件补选未改变模型的情况。每次 `PATCH /presets/:id` 成功后向引用该预设的每个会话各发布一次。失败请求不发布。

开场、用户和助手消息经轮次查询读取。摘要 entry 在服务内部维护覆盖边界与原文指纹。savedMessageIds 与本轮公开 messages 的 ID 列表一致。tipEntryId 指向实际末端，可能是纯工具调用、结果或摘要。

### 运行期间写入锁

会话、世界和状态写入通过 `infrastructure/cache/RuntimeCache` 检查写许可。下表列出已有 Run 许可时的保护行为。

| 被拦截的写入 | HTTP | errorCode |
|---|---|---|
| 当前会话 PATCH/DELETE，以及服务内部的无持有者计量/结果写入 | 409 | `SESSION_WRITE_LOCKED` |
| 当前会话 session/run 状态 update，包括空更新、同值和原本会忽略的缺失路径 | 409 | `STATE_WRITE_LOCKED` |
| 该世界任意会话运行期间，global 状态 update | 409 | `STATE_WRITE_LOCKED` |

错误继续使用标准 `{success,errorCode,errorMessage,data}` 包络。读取和事件连接可以正常使用；其他会话的独立状态及其他世界不受影响。新建不同 ID 的会话不受阻断，因为不修改已有会话或 global 快照。`GET /sessions/:id/history` 已删除，不保留别名；内部 `getHistory` 仍用于上下文构建。

### 创建可用会话

`POST /sessions` 接收 `{worldId,openingId,userCharacterId,runtimeConfig,id?,title?}`，不接受客户端 state。runtimeConfig 必须提供叙事预设，模型可省略并由服务端选定。title 省略时使用开局名称，显式 null 保留无标题。不存在或不属于该世界的开局返回 INVALID_SESSION_OPENING/422；角色必须属于该世界且 user_selectable=true；若该开局声明 user_character_ids，角色还须在名单中，否则返回 INVALID_SESSION_CHARACTER/422。模型和预设通过本域服务检查引用。

create-session 用例在同一个同步事务中校验选择、计算初始快照、创建会话、保存第一条 assistant 消息、写入该 run 的完成结果并推进 tip。任一步失败整体回滚，不留空会话。初始化直接调用属主 Service，不嵌套发布状态事件的用例，不调用模型、凭据服务或作者组件。

- global 使用 worlds.state 当前值，不重置，也不应用开局覆盖。
- session 按 stateDefinition.session 各项的 value 初始化，缺省为 {}。
- 开场 Run 按 run 定义的 value 初始化，再应用 opening.state：仅允许已声明根、整项替换、不深度合并，校验完整根值；未覆盖根保留默认值。所有字段均初始化，load/when 不决定字段是否存在。结果保存为 [{id,value}]，无定义时为 []。
- 正文取 opening.content，一次性将所有精确的 {{user.name}} 替换为所选玩家角色名称；不修改世界原文，不执行组件或其他模板表达式。
- 开场消息为 complete 助手，其 Run 为 completed。初始状态保存在该 Run 的快照。

成功返回 201，data 为 `{item:SessionView,opening:{runId,message}}`。例如 opening 为 `{"runId":"r0","message":{"id":"a0","role":"assistant","content":"欢迎回来。","timestamp":1000,"status":"complete"}}`。item.tipEntryId 等于 message.id。提交后只发布 session.created，其 data.opening 与 201 相同。

消息保持线性父链。parentId 可省略，默认当前 tip；显式值不匹配时返回 TIP_CONFLICT。追加只核对本会话当前 tip 与最大 seq。新条目、seq 与 tip 的原子更新归 SessionRepository；没有 setTip 或分支切换接口。

消息条目在 `payload.message` 保存 Pi 原生结构，角色与时间和条目列一致。HTTP 使用单独的公开 Message 投影，正文和可展示的思考为字符串。工具参数、结果正文、签名、遮蔽块及内部错误不进入工具展示。详见[存储与回放](server-narrative.md#存储压缩与恢复)。

会话范围的读取、修改、状态及 SSE 入口先确认真实会话，再执行可选访问检查；拒绝与不存在统一返回 SESSION_NOT_FOUND。异步检查结束后先检查停机，再确认会话仍存在。配置了访问检查时，会话列表只返回获准条目。

## 叙事提交与停止

`POST /sessions/:id/narrative/runs` 接收 `{"input":{"text":"推开门。"}}`。服务端取存储最新末端，在事务外展开玩家输入中的 EJS，保存最终正文后返回 202，data 包含 runId、userEntryId、userMessage、tipEntryId。提交原文与展开结果均须非空白且最多 100,000 个 UTF-16 码元。模板执行失败时不创建玩家消息。活动轮占用会话时返回 RUN_ALREADY_ACTIVE。

`POST /sessions/:id/narrative/runs/:runId/stop` 返回 `{runId,stopping:true}`。以 SSE 终态或 Run 查询确认实际停止和已保存的消息。已结束或不属于该会话的 Run 返回 RUN_NOT_FOUND。

## 会话 Run 查询与用量

GET /runs 接受 limit（默认 5，范围 1–5）及绑定会话的 cursor。按创建轮次的稳定分页键倒序，翻页期间追加或摘要均不移动旧轮。尾页 nextCursor 为 null。未知参数、afterSeq、旧游标和跨会话游标返回 400 INVALID_REQUEST。GET /runs/:runId 返回同一 Run 对象，跨会话或缺失返回 404 RUN_NOT_FOUND。以下为一轮被截断时的页响应 data。

```json
{
  "items": [{
    "id": "r1", "status": "stopped", "stopReason": "output_limit_reached",
    "createdAt": 1100, "finishedAt": 1200, "hasRunState": false,
    "tools": [],
    "messages": [
      {"id":"u1","role":"user","status":"complete","content":"推门","timestamp":1100},
      {"id":"a1","role":"assistant","status":"partial","content":"门后传来","timestamp":1200}
    ],
    "usage": {"knownUsage":{"inputTokens":20,"outputTokens":5,"totalTokens":25,"cacheReadTokens":0,"cacheWriteTokens":0},"recordedRequestCount":1,"unknownUsageRequestCount":0}
  }],
  "hasMore": false, "nextCursor": null, "activeRunId": null, "tipEntryId": "a1"
}
```

列表和单轮详情都返回 [Run.tools](../sdk/02-session.md#工具调用)，无工具时为空数组。纯工具消息不占用 messages 中的对白位置。

列表和单轮详情的 hasRunState 均由该轮已保存的状态根数量派生。SQL NULL 与空数组返回 false，有状态根即返回 true，字段值通过现有状态接口按需读取。

运行中的 finishedAt 和 stopReason 为 null，completed 的 stopReason 也为 null。stop 接受后可查询 stopping。重连读最新一页，收到终态可按 runId 立即读详情。Run.usage 与同一执行的 run.usage.data.usage 完全相同。

metrics.requests 每项为 `{requestId,provider,modelId,usage,effectiveInputLimit?,durationMs?,firstTextMs?}`。provider 必须是本次实际调用的 providerId。读取和写入使用同一 schema。

`GET /sessions/:id/usage` 返回 `data:{knownUsage,recordedRequestCount,unknownUsageRequestCount,latestContext,budgetFailure?}`。knownUsage 包含 inputTokens/outputTokens/totalTokens/cacheReadTokens/cacheWriteTokens，是已有 metrics 中可信 usage 的合计；unknownUsageRequestCount 统计 usage:null 的已记录请求，不将其视为零。只有用户消息的轮同样可计入主请求。统计按保留的 Run 汇总。

主叙事调用在实际请求发生后将最终编译快照写入本轮 `metrics_json.main.context`：

```ts
{
  requestId: string; // 对应同一 metrics.requests 内的实际调用
  apiModelConfigId: string;
  contextWindowTokens: number;
  baseline?: { throughEntryId: string; digest: string };
  contextComposition: { systemBytes: number; summaryBytes: number; historyBytes: number };
}
```

`latestContext` 为 `null` 或：

```ts
{
  inputTokens: number | null;
  cacheReadTokens: number | null;
  contextWindowTokens: number | null;
  maxContextTokens: number | null;
  modelId: string;
  stale: boolean;
  legacyLimit?: true;
  contextComposition?: { systemBytes: number; summaryBytes: number; historyBytes: number };
}
```

最近一次包含主请求的 Run 按会话内 `runs.seq DESC` 选取。返回最后一次模型调用的实际 inputTokens，未知为 null。contextWindowTokens 使用本轮的模型窗口。maxContextTokens 为该请求的有效输入上限，历史记录若只知道当时的预设值，会返回该值并带 legacyLimit: true；未知时为 null。只有编译组成与该次调用匹配时才返回 contextComposition。切换模型配置或变更其模型时 stale 为 true。

组成按最终发给模型的 UTF-8 消息计算。原生摘要和对话各自计入 summary、history，并计入每条 16 B 的约定开销。userInput 节点渲染后的整段文字归 history，该节点开销和其他提示词节点归 system。自定义节点通过 EJS 引用用户输入时，输出随自定义节点计入 system。用量面板以这次调用的实际 inputTokens 除以该请求记录的 maxContextTokens 显示占比。缺少任一数值时省略占比。

Run 列表和详情可带 `budgetFailure: { kind, estimatedInput, inputLimit, fixedTokens, nodes: [{name,tokens}] }`。kind 为 fixed（受保护内容超限）、boundary（无合适的历史边界）或 summary（摘要后超限）。用量接口单独返回最后一轮的 budgetFailure。latestContext 始终对应最近一次实际主请求，两者可来自不同轮次。

用量面板的缓存命中率按缓存读取 token 数除以输入 token 数计算。最近请求使用同一条主请求的 `latestContext.cacheReadTokens` 和 `inputTokens`，两者在用量未知时均为 null。会话累计使用 `knownUsage` 的对应合计，跳过用量未知的请求，并提示缺少用量的请求数。输入量大于零时，缓存读取为零显示 0%。用量未知或输入量为零时省略对应百分比。

## 舞台部署配置

`GET /deployment` 返回 `data:{stage:{origin,entryPath:"/frame.html"},debug}`，Cache-Control 为 no-store。origin 是含端口的完整公开 HTTP(S) 来源。本地默认从启动时枚举的回环及网卡 IPv4 主站来源中精确匹配请求来源，为匹配的主站返回同一主机的 5177 端口；未知来源使用固定默认值。显式配置部署来源时使用固定配置。来源不能与 Web 同源；HTTPS Web 不允许 HTTP 舞台。debug 是前端调试开关，不返回内部环境变量或凭据。

传入 `?sessionId=:id` 后校验会话访问权限并返回同一部署配置。不存在或无权访问的会话返回 404 SESSION_NOT_FOUND。

默认舞台来源 `http://127.0.0.1:5177`；CLI 配置 SERVER_STAGE_ORIGIN、SERVER_DEBUG=true，以及已有 SERVER_WEB_ORIGIN。舞台由独立静态来源提供，Server 配置接口不启动额外监听器。Web 隔离构建仅包含 frame.html 作为 HTML 入口，管理来源仅有 index.html；运行 UI 与 Stage SDK 使用本节叙事和 state 契约。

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

state 用例组合属主服务和 StateService，每项实际变化在提交后通过现有会话 SSE 发布 `state.changed`，然后处理下一项。手动更新事件为 `{path,scope,value}`。轮后自动更新提交后，逐条通知并附带目标 `runId`。global 广播到世界下的全部会话，session/run 仅通知所属会话。手动更新历史轮次只修改其快照，当前轮的订阅者仅接收当前轮变化。完整快照追加等内部流程仍以空事件路径表示整个 scope 替换。查询、同值、缺失路径忽略和回滚均不发布事件。

初次加载和重连可省略 paths 查询各 scope 的全部根。更新成功可能表示字段缺失或值相同，调用方通过查询或已提交事件同步有效值。叙事上下文继续使用内部 getViews。详见[会话事件](server-events.md#状态事件)。

## SSE 与下载例外

- SSE 成功返回原始 `text/event-stream`，只有 event/data 帧，data 均为 JSON 对象，不套 HTTP 包络、不输出裸 [DONE]。run.created、run.summarizing、run.summarized、run.delta、run.tool、run.usage 和 run.completed/run.stopped 使用完整运行身份；每个 accepted run 仅发一次总 usage，再发唯一终态。字段与连接生命周期见 [会话事件](server-events.md)。
- SSE 的 HEAD 只返回响应头，不建立订阅、心跳或事件流。
- 文件成功返回原始字节流，保留MIME、长度和attachment下载头；HEAD 返回响应头且释放已打开资源。
- SSE 握手或文件打开之前的失败仍是普通 HTTP JSON 失败包络；传输已经开始后不把流改成 JSON 包络。

## Web 来源与作者预览

普通 `/api/*` 请求带 Origin 时，只接受服务自身来源或配置的 Web 来源；默认 Web 为 `http://127.0.0.1:5176`，启动参数为 `webOrigin` / `SERVER_WEB_ORIGIN`。不带 Origin 的进程内/命令行调用仍可用；Origin 校验不代替身份认证。未授权来源和 null 来源的业务请求返回 ORIGIN_NOT_ALLOWED/403。

跨来源只放行 `/api/v1/assets/` 下格式有效的世界或插件资源 GET/HEAD，不放行世界详情、状态或写入。作者预览由独立静态来源承载，无 API 代理；宿主按世界绑定分发 global 查询与更新。预览部署约束见 [Web 管理](web-management.md)。

## 验证

函数验证使用内存或临时 SQLite、临时文件和最小 CredentialStore 替身，不访问真实凭据。配合 `typecheck`、`lint` 检查接口和边界。state 路由通过进程内请求验证，不启动真实服务或执行浏览器链路测试，前端另有函数级控制器与桥接验证，见 Web 文档。架构 lint 覆盖域属主、业务与路由出口、Reader 依赖、编排边界、context唯一公开出口及无叙事/EventHub反向依赖、跨层存储访问和SQL属主；类型检查验证Reader不可调用写方法及事务不能接受异步回调。

## 已安装的舞台组件

`GET /api/v1/plugins/stage-components` 返回启用插件的组件源码、来源实例、有序舞台扩展 `extensions` 和消息规则数组 `rules`（含纯规则插件），供会话 Host 编译并装配。官方阅读器随 SDK 分发。

## 会话上下文激活

`GET /api/v1/sessions/:id/context-activation` 校验会话访问权限，返回业务数据 `{sessionId, contextActivation}`，禁用 HTTP 缓存。无记录时 contextActivation 为 null，有记录时包含 lorebook 与 characters 两个数组。服务按会话记录的 ID 顺序从当前所属世界卡投影。 面板快照在主叙事 run 结算时保存，反映该 run 最后一次发起的主模型请求。没有发起主请求的 run 保留上一次快照。

- 世界书项返回 `{id,title,condition}`。title 可为 null。condition 包含 mode，可携带 enabled（已关闭时为 false）、keywords、keywordLogic、excludeKeywords 和 when。
- 角色项返回 `{id,name,avatar}`，缺省头像为 null。任一类别中，当前世界卡已缺失的项只返回原始 id。

## Markdown 阅读样式

管理端通过 `GET /api/v1/markdown-styles` 枚举数据根中的 UTF-8 样式文件。响应数据含 `items: [{id,name,version}]` 与 `invalid: [{file,reason}]`。内置默认项由客户端提供。通过 `POST /api/v1/markdown-styles/import` 上传 multipart 字段 `file`，每份 CSS 上限 256 KiB。同名同内容复用，同名不同内容返回 409。导入成功与 `GET /api/v1/markdown-styles/:id` 均返回 `{id,name,version,source}`。文件名按 Unicode 归一化、不区分大小写识别，版本为文件内容 SHA-256。舞台通过现有宿主桥接接收样式。

管理端通过 `DELETE /api/v1/markdown-styles/:id` 删除导入的 CSS 文件，返回 `data.id`。找不到样式返回 404，默认阅读样式不能删除。

## 界面主题

`GET /api/v1/themes` 按文件名枚举可写数据目录 `styles/themes/`，返回 `data.items[{file,theme}]`。目录主题的 `file` 为 ID，`theme` 含 `manifest` 对象与 `css` 原文。旧配色 JSON 返回原有结构。无效条目逐个跳过。暗色、亮色随 Web 分发。服务端按发行清单为工作区一次性导入「奶油狂野像素」主题包及配套阅读样式。同 ID 主题或同名阅读样式发生冲突时保留工作区已有内容。初始化不切换客户端外观，用户删除已初始化的主题或阅读样式后，重启不会恢复。

`POST /api/v1/themes/import` 接收 multipart 字段 `file`，支持单个 ZIP 或旧配色 JSON。ZIP 上限 400 KiB，清单上限 8 KiB，界面 CSS 上限 128 KiB，可选的同目录 `reading.css` 上限 256 KiB。旧 JSON 上限 64 KiB。主题通过界面契约校验后安装到主题目录，配套 CSS 使用独立阅读样式的校验规则，保存为 `styles/markdown/theme-<id>.css`。同名同内容的阅读样式可复用，内容冲突返回 409，导入失败保留原有条目。成功返回 `data.id` 和最新主题列表 `data.items`，包内含阅读样式时同时返回 `data.readingStyle`（id、name、version、source）供客户端立即应用。保留 ID 或重复 ID 返回 409。单包同时声明亮色与暗色或文件无效时返回 400。包结构与示例见[界面主题契约](../design/UI-SPEC.md#主题包)。

管理端通过 `DELETE /api/v1/themes/:id` 按主题 ID 删除导入的 ZIP 主题目录或旧配色 JSON，返回 `data.id`。内置主题返回 400，找不到主题返回 404，重复 ID 或主题目录内还有其他文件时返回 409。

## 插件管理

`POST /api/v1/plugins/install` 首次只传 multipart 文件 `file`。完整校验后统一返回 409 `PLUGIN_INSTALL_CONFIRMATION`，`data` 含 `id`、`publisher`、`exists`、`currentVersion`、`incomingVersion`、`presets: [{id, exists}]` 和 `token`。无安装记录时 `currentVersion` 为 null，同 ID 目录仍会提示覆盖。此时未发布插件或写入预设。

确认时重传同一文件，另传 `confirmation` 凭据和 `selectedPresetIds` 的 JSON 数组字符串。必须显式提交，`[]` 只安装插件。首次成功返回 201，覆盖成功返回 200，均含 `data.item`。无效选择返回 400，文件、安装记录或预设存在状态变化、服务重启需重新确认。保留 ID 或并发安装冲突返回 409 `PLUGIN_INSTALL_CONFLICT`。无效包或安装失败返回 422。

预设列表和详情中的 `source` 为来源插件完整 ID 或 null。普通预设文件不包含这个字段。勾选的同 ID 预设原位更新，保留创建时间和世界、会话绑定，递增修订号。不会主动切换预设或重写历史消息。

`GET /api/v1/plugins` 列出当前登记的插件。每个成功加载的条目保留默认 name、description，有 locales 声明时同时返回按语言索引的 translations。首次目录读取按需加载并缓存翻译，客户端切换语言时逐字段回退。插件级路径前缀为 `/api/v1/plugins/:publisher/:name`。PATCH /enabled 接受 `{"enabled":true|false}`，POST /retry 显式重试安装未完成或加载失败的已登记插件。GET /setting 读取设置组件源码。见[服务端插件契约](server-plugins.md)。

## 临时 Agent

`POST /api/v1/capabilities/agent` 接收 sessionId、宿主绑定 binding、context、options，以及可选的 modelConfigId 和 timeoutMs。会话访问校验适用于两种 context。session 模式展开临时 input 后组装会话消息。messages 模式逐条展开显式正文及可选的 systemPrompt。两者均返回生成结果，不写入剧情历史。能力请求沿用普通 JSON 响应。参数与返回值见 [SDK 临时 Agent 调用](../sdk/02-session.md#临时-agent-调用)。

系统客户端使用 `{kind:"system"}`。舞台宿主按加载模块派发仅对该 frame 有效的调用令牌，依据令牌生成世界绑定（worldId、componentId）或插件绑定（packageId、instance、componentId）。Server 校验会话归属，插件须为已启用的当前实例并包含该组件。frame 不能通过 SDK 请求体覆盖绑定。包身份用于事件归因；同一 JS realm 的组件共享运行环境。命令注册功能独立于本接口。

## 会话 TTS

`GET /api/v1/api-model-configs/:id/parameters?operation=tts` 返回选定型号的 modelConfigId、providerId、modelId、operation、schemaVersion 和 requestSchema。省略 operation 按 tts 查询。MiMo 语音克隆 schemaVersion 为 2，其 providerOptions.referenceAudio 接受 sr-asset:// 字符串。

`POST /api/v1/capabilities/tts` 接收 JSON，包含 sessionId、舞台 world/plugin binding、modelConfigId 和 text，以及可选的 directory、voiceId、textFormat、options、providerOptions、timeoutMs。服务端复用模型域 prepare 和 synthesizeSpeech，等待资源写入，200 成功信封的 data 为 `{invocationId,model:{modelConfigId,providerId,modelId},result:{audio}}`。格式和长度约束见 [SDK](../sdk/02-session.md#会话语音合成)。执行抛错使用标准错误信封，超时为 504 TTS_TIMEOUT。函数的返回或异常决定调用结果。文件系统和 SSE 由各自模块管理。每次请求独立执行。

## 插件私有数据

四个 POST 接口共用前缀 `/api/v1/plugins/:publisher/:name/data/`。请求体为 JSON 对象，响应沿用标准封装。宿主在舞台请求的查询参数中携带真实的 `sessionId` 和当前包的 `instance`，服务端校验会话访问权与已启用的舞台实例。设置页只需已登记并加载成功的插件。

| 路径后缀 | 请求字段 | 成功响应的 data |
|---|---|---|
| get | scope、scopeId、key | `{item: Row 或 null}` |
| list | scope、scopeId，可选 limit、cursor | `{items, nextCursor}` |
| set | scope、scopeId、key、value，可选 sort、ifMatch | `{item: Row}` |
| delete | scope、scopeId、key，可选 ifMatch | `{}` |

行字段、分页和条件写语义见[组件 SDK](../sdk/02-session.md#插件私有数据)。非法参数返回 400，未知插件或不可访问的会话返回 404，舞台实例失效或条件写冲突返回 409。版本不匹配的错误码为 `PLUGIN_DATA_CONFLICT`。

## 会话组件生图

`POST /api/v1/capabilities/image` 接收 JSON。宿主注入 sessionId 和组件 binding，组件提供 modelConfigId、prompt、references、options、providerOptions 和相对 directory，可用 timeoutMs 设置期限。prompt 与 references 至少一项有效。服务端校验会话访问、组件归属、目标路径和限额，模型域再校验型号参数与参考图。输入被拒绝时不会触发供应商调用。[作者参数](../sdk/02-session.md#会话组件生图)

默认期限 120 秒，最长 180 秒，超时返回 504 IMAGE_TIMEOUT。提示词最多 8,000 个 Unicode 码点，参考图和输出各最多 4 张，单张最多 10 MiB，输入、输出各最多 32 MiB。支持 PNG、JPEG 和 WebP。单次调用在同卷私有目录写完全部图片，在世界或插件属主保护范围内重验绑定后整目录发布。目标冲突、世界替换、插件实例失效或提交前中断时，目标中不会出现部分结果。提交后的暂存清理异常会记入服务日志。

HTTP 200 的 data 为 `{invocationId,model:{modelConfigId,providerId,modelId},result:{images:string[],text?:string}}`。images 是按模型输出顺序排列的资源路径。每个 POST 独立执行；提交后丢失 HTTP 回执时，文件仍可通过已知路径读取。再次 POST 会发起新的生成。
