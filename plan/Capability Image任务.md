# Capability Image 实施任务

**状态：六项已实施。** 组件 SDK、宿主桥接、HTTP 用例、会话事件和整批资源发布已接通，服务端复用基线 `eae74c3` 已提供的 `modelOps.prepare('image', ...)` 和 `modelOps.generateImages(...)`。接口签名、限额、执行时序图和流程图见[技术方案](Capability%20Image方案.md)。

| 顺序 | 任务 | 依赖 |
| --- | --- | --- |
| 1 | 定义组件与 HTTP 契约 | 复评基线 |
| 2 | 实现属主内整批文件发布 | 任务 1 的路径和结果契约 |
| 3 | 接入已有模型能力及付费前准入 | 任务 1、2 |
| 4 | 接通舞台调用与取消 | 任务 1，可与服务端工作并行 |
| 5 | 联调 HTTP、SSE 与提交点 | 任务 2～4 |
| 6 | 验收作者工作流并更新运行文档 | 任务 5 |

### 验证记录

- 服务端使用临时数据库、文件目录和模拟模型验证世界与插件生图、参考图复用、限额、事件顺序、取消、超时及重启读取。世界 UI 编辑、手动覆盖和在线更新均覆盖了组件 ID 复用时的旧调用。文件测试注入写入和清理故障，区分整目录发布前后的结果。[能力集成测试](../apps/server/src/domains/capabilities/image.test.ts) · [文件发布测试](../apps/server/src/platform/asset-file-write.test.ts)
- 浏览器通过真实组件 Hook 和命令回调调用模拟宿主服务，验证并发结果与消息的关联、图片展示、参考图复用及卸载取消。桥接测试还覆盖超时、会话与组件绑定检查。[舞台测试](../apps/web/tests/stage-host.test.mjs) · [作者组件样例](../apps/web/tests/fixtures/image-reader.tsx)
- 仓库回归 `pnpm test`、静态检查 `pnpm typecheck` 与 `pnpm lint`、Web 生产构建 `pnpm build` 均通过。供应商交互使用模拟响应，真实型号和计费链路未联调。

### 1. 定义组件与 HTTP 契约

- 在现有 `stage/capabilities.ts` 定义并导出统一的 `SRCapabilities`，列出 runAgent、tts、models.list、models.describe 和 generateImages。为 `createCapabilities` 标注该返回类型，在其返回对象内实现生图。Context、组件 Hook 与 CommandCall.capabilities 直接使用同一类型，从 SDK 公开入口导出 ImageOptions、输入、控制、结果和事件类型，将具名 image 事件接入 StageEvent 类型映射。
- 定义桥接命令 `capabilities.generateImages`、`POST /api/v1/capabilities/image`、标准信封、图像超时错误及本地化文案。组件输入、宿主注入字段和 signal 传递分别验证。
- **验收**　用同一组样例检查严格字段、可选 text、图片顺序、两种 task、合法与非法 timeoutMs。从 SDK 根入口导入 SRCapabilities，让组件 Hook 和命令回调分别通过同一接口的类型检查；回归 runAgent、tts 及两个模型目录方法的现有签名与行为。作者类型可从公开入口导入，订阅者可按阶段收窄载荷类型。用方案列出的六个 ImageOptions 字段检查类型与 HTTP 契约一致。对象字面量拼错字段或传错类型时应产生类型错误，直接向 HTTP 发送同样的无效参数应在准入阶段拒绝。

### 2. 实现属主内整批文件发布

- 在 assets 和各属主中增加批次写入，私有暂存与目标在同一卷。世界沿用目录名解析和世界写保护，插件沿用运行时媒体路径和实例检查。每次在全新目标执行一次目录 rename。
- **提交前验收**　世界和插件分别验证默认与自定义目录。注入第二张写盘失败、提交前取消、目标冲突、符号链接、世界替换、插件停用或重装。新批次均不可读，已有目标和其他批次内容完整。
- **世界重构回归**　在已受理的世界调用和 rename 之间分别执行 UI 编辑、手动覆盖、在线更新，覆盖组件 ID 复用场景。复用 worlds 域的公开写保护和 contentKey 快照，验证旧批次不能写入新版世界，新组件可正常发布。
- **提交后验收**　注入清理失败，确认全部文件立即可读、批量方法返回成功、故障可定位。模拟重启验证仅清理确认废弃的私有暂存。现有单文件清理失败测试继续通过。

### 3. 接入模型与付费前准入

- 将 image 用例接入 capabilities 路由、组合根和 `app/mount.ts`。校验会话访问和调用方绑定，捕获世界资源版本或插件实例，检查目标目录。将公开引用映射到模型输入，通过 `assets.openReference` 按序限量读取，再复用 prepare 与 generateImages。
- **零付费验收**　监测模拟供应商的调用次数和 created 次数。显式 `options.count: 5`（使用支持更多张数的 MiniMax 配置）、五张参考图、单图超过 10 MiB、输入累计超过 32 MiB、坏图、无效引用、型号与任务不匹配、型号要求提示词却只传参考图，均为零次。对大小提示偏小的输入流按实际字节验证中止。检查提示词 8,000 码点及各限额的边界值。分别验证公共字段在型号上不受支持（MOSI 请求 JPEG）、字段组合互斥（MiniMax 同传 size 和 aspectRatio）、已声明的 providerOptions 正常传递，以及无 SR 选项映射的型号拒绝非空选项。
- **读取与写入归属验收**　覆盖当前世界简写、显式其他世界和插件媒体引用，以及外部 URL、越界路径和伪造属主字段。有效跨属主引用的结果写入发起组件的属主。
- **已调用供应商后的验收**　覆盖文生图、带参考图、支持型号的 source/reference/mask、模型选项、项目代理和可选 text。用文本、图片交错的 Pi 输出验证图片次序和文本按换行合并，最终组件取得可读路径。模拟供应商多返第 5 张、单图或总字节超限、返回音频、坏图和空批次，均以 invalid_output 停止且无文件发布。

### 4. 接通宿主和组件生命周期

- 宿主解析 scope，注入会话和绑定，合并组件卸载、调用方与 HTTP 取消信号。服务端合并生成请求、期限和关服信号。按 image 期限配置 StageBridge 回执缓冲，frame 启动跟踪排除生图 Promise。
- 通过重构后的世界舞台投影加载 fixture，将组件挂入 ui.stage_slots 或 ui.message_rules。分别用组件 Hook 和命令回调调用同一工厂的 generateImages，卸载组件或取消命令，验证对应请求中断。回归无会话的预览和设置页仍可查询模型目录。
- **验收**　让一次模拟调用跨过通用的 30 秒期限，舞台先就绪，Promise 随后成功。验证默认 120 秒、上限 180 秒、主动取消、卸载、宿主关闭及关服。无会话、无有效 scope、旧插件实例均被拒绝。组件取消其中一次调用时，另一并发调用仍能成功。

### 5. 联调 HTTP、SSE 与提交点

- **事件与顺序**　世界和插件分别验收事件前缀、归属字段、单次递增 seq。成功为 created → persisted → completed，persisted.assets 等于 result.images，completed.result 等于 HTTP 成功数据中的 result。准入拒绝无事件；已受理的提交前失败只有一个 stopped 并携带对应 reason、code。
- **并发与提交**　同一组件同时发起两次调用，令后发的先完成，两个 Promise、invocationId、事件序列和文件目录分别对应。rename 成功后注入清理失败，观察成功终态，HTTP 连通时仍取得结果。
- **断线**　分别模拟仅 SSE 掉线（HTTP 仍成功）、生成 HTTP 提交前断开（取消后无目标批次）、提交后丢失 HTTP 回执（整批可读）。重连只订阅新事件，供应商调用次数不增加。进程重启后用已知路径读文件。

### 6. 验收作者工作流并更新文档

- 世界组件和已启用的插件组件各完成一次“选配置 → 生成多图 → useSRAssetUrl 展示指定图片 → 把返回路径传入下一次生成”。核对同一调用的图片顺序、扩展名、目录和可选 text。
- 在历史消息点击时捕获 runId，切换到另一轮后，结果仍关联原消息。插件示例通过 `useSRPlugin().data` 保存已收到的路径并在刷新后展示。验证生图未推进主叙事、世界包导出包含世界图片、插件图片保存在插件运行时媒体目录。
- 在 AGENTS.md 记录统一能力入口的长期原则。更新方案文件树中列出的 HTTP、事件及 SDK 文档。运行 SDK 类型检查、服务端模型与能力测试、文件发布测试和 Web 舞台回归，分别记录覆盖范围与结果。真实型号和真实计费联调单列，须另行授权。
