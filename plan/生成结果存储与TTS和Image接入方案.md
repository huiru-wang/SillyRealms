# 生成结果存储、TTS 与 Image 接入

状态为待实施。按 A、B、C 三个阶段交付，每阶段可单独合并与验收。文件读取以当前[运行时 HTTP 契约](../docs/runtime/server-http.md)和[资源 Hook](../docs/sdk/05-world.md)为准。本方案承接[原能力设计](./TTS与Image能力接口方案.md)中的模型分发、事件关联和舞台调用设计。后续执行以本文的存储、模型输入、事件与任务清单为准。

## 基线和契约变更

| 已有能力 | 后续工作 |
| --- | --- |
| 世界和插件文件按实际相对路径 GET/HEAD，浏览器支持 Range，缺失返回空 404 | 写入现有读取器能打开的文件，发布成功后交付同一个 assetPath |
| 模型域已装配 prepare、synthesizeSpeech、generateImages 和 TTS describe | 补 capability HTTP、舞台 SDK、调用来源绑定、文件交付与会话事件 |
| 配置 ID 决定供应商和型号，TTS 适配器与 Pi 已执行协议映射 | 调用方给业务参数，capability 转交模型域。聊天 Agent 不参与 |
| 现有模型参考输入使用 worldAsset/uri；MiMo 克隆与图像 references 共用校验 | 统一改用平台 assetPath。同步修改 schema、resolveRef、MiMo describe、测试及调用方。实施前核对实际消费者，有旧输入兼容需求时停下确认 |

资源直接写入对应目录，只交付文件路径。平台不保存生成记录。文件读写独立交付，后续模型能力复用。

## A · 先交付生成结果存储

世界域负责写世界包，插件域负责写插件运行时媒体根。公共写文件逻辑负责路径校验、文件类型和扩展名、整批提交与失败清理。资源写入接收归属、相对文件路径和内容，成功后返回路径。后续生成调用方决定下列目录和文件名。在本阶段使用真实 PNG/WAV 夹具，无需提供公开写盘接口。

| 调用来源 | 实际目标 | 返回的 assetPath 示例 |
| --- | --- | --- |
| 世界组件 | `<worldPackage>/assets/<directory>/<invocationId>/<序号>.<扩展名>` | `sr-asset://assets/generated/<invocationId>/1.png` |
| 插件组件，包括挂载在世界中的插件 | `<dataRoot>/plugin-data/<publisher>/<name>/media/<directory>/<invocationId>/<序号>.<扩展名>` | `sr-asset://plugins/acme/reader/voices/<invocationId>/1.wav` |

省略目录使用 `generated`，自定义目录按原路径保存。序号从 1 开始，扩展名按已验证的实际 MIME 生成。采用模型域当前支持的输出格式。世界结果保留可随卡迁移的包内引用；跨世界展示时，使用结果所属的世界 ID 组成已有的 `sr-asset://worlds/<worldId>/assets/...`。HTTP 调用方知道发起世界，事件订阅者可从来源字段取得它。插件结果自带插件 ID。

发布步骤：

1. 调模型前检查配置、调用来源、相对目录、请求限额和参考输入。拒绝绝对目录、越界目录、符号链接穿越与超出读侧路径约束的最终文件名。
2. 在对应存储卷上、公开读取根以外准备批次，验证完整字节与大小。目标由已有绑定确定。世界用现有世界写入与替换协调机制；提交前校验期间是否替换或删除世界。插件提交前复核绑定和目标根。
3. 所有文件就绪后，将批次目录原子发布到新 invocationId 目录。并发调用不覆盖，失败或提交前取消时清除未发布内容；已提交文件不因推送失败回滚。进程异常退出留下的未发布工作文件可安全清理，此过程不会产生临时资源 URL。
4. 通过实际 GET/HEAD 验证即时可读、跨会话读取、音频跳转和重启后恢复。多图必须整批可见，且输出顺序与供应商一致。

**世界包生命周期需要显式决定。** 当前导出器枚举包内文件，包更新则可以整包替换。建议首版默认将世界生成文件作为普通素材随包导出，包括 generated/；原稿的默认排除会改变当前导出行为。建议整包替换沿用既有替换语义，文档明示仅存在于旧包的生成文件可能随替换移除。如果要求跨版本合并保留，需另定同路径冲突、回滚和导出规则。插件文件位于安装目录之外，插件启停、升级或会话结束不应删除它们。[导出实现](../apps/server/src/domains/worlds/archive.ts) · [世界替换实现](../apps/server/src/domains/worlds/service.ts)

## B · TTS 端到端接入

建议 SDK 为 `capabilities.tts(input, controls?)`，对应 `POST /api/v1/capabilities/tts`。SDK 输入含 modelConfigId、text、可选 textFormat、voiceId、options、providerOptions、directory。voiceId 的必填性取决于型号和输入组合。舞台模型筛选补 text-to-speech；参数查询走模型域 `GET /api/v1/api-model-configs/:id/parameters` 和 `capabilities.models.describe({modelConfigId, operation:'tts'})`，复用已有 describe 结果。

舞台宿主补 sessionId 和现有 binding。服务端消费 directory，将业务输入原样交给 `modelOps.prepare('tts', ...)`；MiMo 音色克隆的 referenceAudio 按 assetPath 读取并校验。随后调用 `modelOps.synthesizeSpeech(prepared, signal)` 得到音频字节，交给阶段 A。官方朗读插件用法作为集成夹具：点击当前或历史消息，获取结果路径，加载、播放并跳转；插件若关联 Run，由点击入口捕获该轮 ID。

## C · Image 端到端接入

建议 SDK 为 `capabilities.generateImage(input, controls?)`，对应 `POST /api/v1/capabilities/image`。输入含 modelConfigId、prompt、references、options、providerOptions、directory。参考项建议统一为 `{ role: 'source' | 'reference' | 'mask', assetPath: string }`。按所选型号校验角色、数量、次序和媒体内容；明确来源的世界或插件资源均可供读取，包内相对路径按调用所在世界解释。参考文件直接通过服务端资源读取能力取得，无需回调 HTTP 或交给浏览器下载。外部供应商抓取任意用户 URL 不属于本次参考输入协议。

调用 `modelOps.prepare('image', ...)` 后，由 `modelOps.generateImages(prepared, signal)` 经共享 Pi registry 调用模型。发布有序的所有图片，保留可选模型文本。用图像插件样例验证文生图、参考图、蒙版、有序多图、取消、坏图导致整批失败，以及把刚生成的图片再次用作参考图。

## 公共响应、会话事件和故障语义

~~~ts
type AssetPath = string;
type ModelIdentity = { modelConfigId: string; providerId: string; modelId: string };
type TtsResponse = { invocationId: string; model: ModelIdentity; result: { audio: AssetPath } };
type ImageResponse = {
  invocationId: string; model: ModelIdentity; result: { images: AssetPath[]; text?: string };
};
~~~

HTTP 成功使用现有成功信封；SDK Promise 解包上面的响应。两个独立 capability 复用同一存储和事件机制。每次受理时生成 invocationId，没有 requestId、执行表或结果查询接口。每次点击绑定自己的 Promise；广播按 invocationId 分组，seq 表示本次事件的顺序。生成请求不自动重试。

| 阶段 | 事件名及 data |
| --- | --- |
| 受理后 | `<prefix>.<tts或image>.created`，仅公共字段 |
| 整批已保存且可读 | `…persisted`，公共字段加 `assets: AssetPath[]`。每批一次 |
| 成功终态 | `…completed`，公共字段加 `result`，与 HTTP 的 result 相同 |
| 受理后在提交前失败或取消 | `…stopped`，公共字段加 `reason, code` |

公共字段为 sessionId、ownerKind、ownerId、componentId、invocationId、seq、timestamp。世界前缀为 world，插件前缀为绑定的 publisher/name。成功序列为 created(1)、persisted(2)、completed(3)；准入失败仅返回 HTTP 错误，已受理失败为 created(1)、stopped(2)。HTTP 与 SSE 的到达先后不保证。供应商响应经模型域归一化，媒体字节走文件，结果中的媒体项仅包含路径。调用的 signal、超时与取消覆盖模型执行到文件提交，提交后的通知或连接故障不会撤销文件。沿用原稿首版上限：TTS 4,000 字符，图像提示词 8,000 字符，参考图与输出分别最多 4 张，10 MiB/文件、32 MiB/批次；默认执行期限 TTS 60 秒、Image 120 秒，上限 180 秒。媒体调用及事件不创建叙事 Run，不计入叙事 Token。

```mermaid
sequenceDiagram
    participant P as 世界卡或插件
    participant C as Capability
    participant M as 模型域
    participant S as 世界或插件文件存储
    participant E as 会话 SSE
    P->>C: tts 或 generateImage，指定模型配置
    C->>M: prepare，按需读取参考文件
    C->>E: created
    C->>M: synthesizeSpeech 或 generateImages
    M-->>C: 音频或有序图片字节，可选文本
    C->>S: 整批发布到 directory/invocationId
    S-->>C: 可读的文件路径
    C->>E: persisted，然后 completed
    C-->>P: HTTP 成功响应
    P->>P: useSRAssetUrl(assetPath)
    P->>S: 浏览器通过既有 assets GET 加载
```


## 计划文件树

下列路径按职责列举。实施时优先复用现有入口。涉及架构或兼容策略调整时先确认。

~~~text
apps/server/src/
  platform/                                     新增同卷批次文件发布工具，复用现有路径与读侧校验
  domains/worlds/{files,service,index}.ts        修改，世界包内写入和更新/替换协调
  domains/plugins/{media-files,index}.ts         修改，复用插件媒体根，提供插件文件发布
  domains/models/providers/{media,tts/xiaomi}.ts 修改，参考输入与参数 schema 统一到 assetPath
  domains/models/operations/{media,media.test}.ts 修改，验证路径引用、顺序及已支持适配器
  domains/models/routes.ts                      修改，提供 TTS 参数查询
  domains/capabilities/{tts,image,media-request}.ts 新增，执行各能力并解析公共输入
  domains/capabilities/{routes,index}.ts        修改，装配两条生成路由与独立事件
  app/{services,usecases,mount}.ts              修改，注入文件读写、模型域和事件发布
  shared/events.ts、platform/errors.ts          修改，定义事件与准入、执行、交付错误
packages/sr-sdk/src/
  media-contract.ts                             新增，公开输入、结果、事件及类型
  stage/{capabilities.ts,index.tsx}、stage-contract.ts 修改，暴露能力、模型查询和订阅类型
apps/web/src/
  stage-host/{commands,agent-scopes}.ts、frame.tsx 修改，复用来源绑定，桥接调用、超时、取消、事件
apps/server/src/domains/capabilities/media.test.ts、apps/web/tests/ 新增集成用例与插件示例夹具
docs/runtime/{server-http,server-events,server-plugins}.md、docs/sdk/ 修改，交付调用与存储契约
~~~

不计划删除现有文件。验收和每次可交付范围见[实施任务](./生成结果存储与TTS和Image接入任务.md)。
