# SR 文本转语音模型接入

核对日期为 2026-12-07。首期建议由 Server 直接接入 MiniMax 国内同步语音接口，提供模型选择、配置保存和真实合成检测。第一款默认验证 `speech-2.8-turbo`，同协议覆盖 `speech-2.8-hd`。本次已增加任务标签，服务商接入为后续实施范围。会话朗读、角色音色选择与插件接口另行设计。

## Pi 的支持范围

仓库锁定 `@earendil-works/pi-ai@1.5.0`。该版本的 `ModelTypeMap` 包含 `chat`、`image`、`classifier`。聊天流交付助手消息，图像生成和分类各有专用操作，公开类型没有合成语音的操作和音频结果。SR 的 `ModelClient.stream` 同样消费聊天消息。SR 的应用模型目录已能向 Pi 目录补充指定服务商和模型 ID，可以用相同机制登记语音模型，由语音适配器负责执行。[Pi v1.5.0 类型定义](https://github.com/earendil-works/pi/blob/v1.5.0/packages/ai/src/types.ts) · [SR 目录合并](../apps/server/src/infrastructure/model/catalog.ts)

## 云端选型

| 服务商及代表模型 | 服务端如何调用 | 对 SR 的意义 |
| --- | --- | --- |
| MiniMax 国内 `speech-2.8-turbo`、`speech-2.8-hd` | Bearer 鉴权，POST 到 `https://api.minimax.cn/v1/t2a_v2`。发送文本、模型、系统音色及音频格式。同步响应可选 hex。 | 复用现有 `minimax-cn` 分组。两款模型共用协议，一把对应账号的 API Key 加系统音色即可做首轮验证。[同步语音合成](https://platform.minimax.cn/docs/api-reference/speech-t2a-http) |
| ElevenLabs `eleven_multilingual_v2`、`eleven_flash_v2_5` | `xi-api-key` 鉴权，POST 到 `/v1/text-to-speech/{voice_id}`。JSON 传 `text` 和 `model_id`，查询参数指定 `output_format`，响应体是音频。 | 适合用作第二个服务商验证独立音色 ID 和二进制响应。接入时选择账号可用音色。[API](https://elevenlabs.io/docs/api-reference/text-to-speech/convert) · [模型](https://elevenlabs.io/docs/overview/models/) |
| 阿里云百炼 CosyVoice `cosyvoice-v3-flash` | 向北京业务空间的 `/api/v1/services/audio/tts/SpeechSynthesizer` 发送同地域 Bearer Key、`model`、`input.text` 和 `input.voice`。同步结果为带期限的音频 URL，SSE 可逐块取得 Base64 音频。 | 适合有百炼业务空间或明确方言需求的用户。接入时落实地域、空间 ID 与该型号的可用音色。若选择 URL 模式，Server 限定下载来源，下载时单独构造请求，避免转发 API Key。[HTTP API](https://help.aliyun.com/zh/model-studio/cosyvoice-tts-http-api) · [语言与音色](https://help.aliyun.com/zh/model-studio/tts-model) |
| OpenAI Speech / Realtime | 旧 `gpt-4o-mini-tts` 使用 `POST /v1/audio/speech`。官方列出的替代模型 `gpt-realtime-2.1-mini` 使用 Realtime API。 | 旧模型计划于 2027-01-06 下线。若后续接 Realtime，应单独验证会话协议、音频组装和逐字朗读效果。[Speech 指南](https://developers.openai.com/api/docs/guides/text-to-speech) · [退役日程](https://developers.openai.com/api/docs/deprecations) |

接入顺序按 SR 现有目录、凭据形态和协议工作量选择。音质、响应延迟、账号授权及实际费用有待指定账号实测。

## 模型目录与执行契约

- 已添加 `text-to-speech` 到服务端允许的标签。目录按精确的服务商与型号决定标签，配置写入时从目录派生，存入现有 `task_tags_json`。Web 已逐项显示已保存标签，无需数据库迁移。后续的两个 MiniMax 条目声明 `input: ['text']`、`api: 'minimax-speech'`、`taskTags: ['text-to-speech']`，沿用省略聊天专属元数据的目录形态。
- 在 Server 增加语音合成函数。输入包括受支持的模型 ID、文本、音色 ID、凭据和 AbortSignal；首期返回 MP3 字节与 `audio/mpeg`。模型连接沿用现有凭据服务。服务商地址、可执行的型号和默认测试音色由适配器确定。音色是一次合成的参数，同一模型连接后续可以用于多个角色。
- MiniMax 首次连接检测固定用短句“欢迎来到 SillyRealms。”和官方示例音色 `male-qn-qingse`，提交 `stream:false`、`output_format:"hex"`、`audio_setting.format:"mp3"` 以及 `voice_setting.voice_id`。先检查 HTTP 和 `base_resp.status_code`，再验证 `data.audio` 为非空、偶数字符且合法的十六进制，限制读取大小后解码。防止把 HTTP 200 内的业务失败或错误正文当成音频。[MiniMax 请求与响应](https://platform.minimax.cn/docs/api-reference/speech-t2a-http)
- 沿用 `POST /api/v1/api-model-configs/:id/test` 的 JSON 成功契约。服务端根据已保存连接和已登记的执行能力分派。成功完成短句合成才返回 `connected:true`，TTS 的 token 用量为 `null`。保留原有 30 秒截止、用户取消、应用关闭和错误码处理，不自动重试收费调用。检测只在用户发起时执行。音频在完成检测后释放，试听播放器可由后续朗读需求复用合成函数实现。
- 文本模型选择处覆盖应用默认、世界默认、预设和会话。对已知纯 TTS 阻止文本绑定，在执行前重新核对有效连接，覆盖已有连接被改成 TTS 的情况。兼容历史 `taskTags: []` 的既有解析行为；具备多种能力时按所请求的任务判断。目录标签用于发现能力，服务端核对已实现的操作及型号后再发起调用。

## 后续变更文件目录

```text
apps/server/src/
├── infrastructure/model/adapters/minimax-cn.ts   [修改] 补充两个模型条目
├── infrastructure/model/adapters/minimax-speech.ts [新增] 实现同步合成与响应校验
├── usecases.ts、usecases/test-model.ts           [修改] 注入能力并分派连接检测
├── modules/{models,presets,sessions,settings,worlds}/service.ts
│                                                [修改] 复用同一文本模型绑定检查
├── usecases/{narrative,reply-assist}/            [修改] 校验执行时解析出的模型能力
└── infrastructure/model/、usecases/、routes/     [新增或修改测试] 协议、目录、绑定和检测
apps/web/src/features/
├── models/                                       [修改] 共用文本模型候选判断
└── presets/、sessions/、settings/、worlds/       [修改] 文本任务过滤纯 TTS 连接
docs/runtime/{server-http,web-management}.md       [修改] 发布后记录正式行为
AGENTS.md                                         [修改] 记录语音执行边界
```

实施任务与验收见[任务清单](TTS模型接入实施任务.md)。本次标签变更在 [model-task-tags.ts](../apps/server/src/lib/model-task-tags.ts) 和 [HTTP 契约](../docs/runtime/server-http.md)。
