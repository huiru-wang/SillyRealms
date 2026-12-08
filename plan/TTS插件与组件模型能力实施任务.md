# TTS 插件与组件模型能力实施任务

六组任务已实施，验证结果见文末。范围、iframe 隔离现状、接口以及计划文件树见[技术方案](TTS插件与组件模型能力技术方案.md)。首版改平台和插件；不提供会话 TTS、旧签名、旧数据迁移或世界卡改动。各任务内的“验收”是实施完成条件。

## 1. 提供轻量模型目录和独立合成入口

- 扩展模型域已有 GET /api/v1/api-model-configs 的可选 task 参数，校验合法类型并按 taskTags 精确匹配，先过滤后稳定分页；无筛选时保留已有响应。TTS 表单字段由宿主复用 GET /api/v1/providers/models，按 providerId 和 modelId 匹配并附到 SDK 列表项。模型目录不新增 HTTP 路由或单项 SDK 方法。
- 保留独立 HTTP 合成和现有 provider adapters、精确模型解析、凭据读取、输出格式选择、错误、取消和大小限制。移除会话合成路由及其装配依赖。模型能力调用没有任何按场景、插件、用户点击或会话的额外授权步骤。
- 对保存配置的应用方，支持可选的预期 providerId/modelId 对；若传入，由 usecase 在选定模型连接、进入同一次合成时作一致性检查。无须提供预期值也能直接调用。此项避免从读取配置到调用期间连接被改型，产生错误音色或错误计费目标。
- 验收：无会话、无世界、无插件条件下能枚举、查询和合成。连接不存在、能力不匹配、无凭据、无效参数、过大输入均有可区分的结果；SDK 只暴露所需字段，管理页沿用既有凭据状态语义；同步与流式交付各有函数级用例。旧会话合成路径返回 404。
- 主要文件：`apps/server/src/domains/{capabilities,models}/`、`app/{mount,usecases}.ts`、两域的 `routes.test.ts`。

## 2. 在统一 frame 入口提供模型能力

- 在 `apps/web/src/frame.tsx` 为每个文档端口创建一次 CapabilitiesContext，挂在公共 React 树上，让组件取得 `models.list` 和 `tts.synthesize(modelConfigId,input,options?)`。从 SessionRuntime 移除 capabilities。
- 将模型命令从会话分发条件中提取出来。模型列表读取沿用首屏跟踪；合成走同一端口的普通 command，受请求取消与文档销毁控制。保留同步 Blob、流式 pull 和超时行为。
- 复用现有 sandbox、CSP、自动播放委托、语言、主题及错误通知。普通试听失败允许编辑后重试；浏览器暂时拦截播放时保留已合成音频。
- 验收：舞台、世界组件预览、插件设置可以调用同一个模型，直接使用 SDK 时无需安装 TTS 插件。慢合成不拖住 mounted；卸载、导航与取消后不会向下一个文档交付音频。静态正文继续清洗作者内容，单纯打开正文产生零次模型请求。
- 主要文件：`packages/sr-sdk/src/stage/`、`apps/web/src/frame.tsx`、`stage-host/{commands,frame-commands,tts}.ts` 及 Web 的 stage-host、stage-frame、frame-document 测试。

## 3. 清理会话 TTS 契约

- 从会话创建/编辑类型、入参校验、读取投影、持久化映射、更新事件判断中移除 tts。明确拒绝创建和 PATCH 请求中的旧字段，不能依赖 z.object 默认静默剔除。去掉 requireTtsBinding、旧错误码和对应翻译。
- 移除会话设置的模型、音色、扩展参数、临时表单状态和 speechSettings 插槽。保留主叙事模型选择与其连接列表，以及帮答和阅读设置。无迁移文件、兼容代理、旧路由重定向、旧调用重载。
- 验收：会话创建、编辑和舞台投影只暴露当前字段；常规会话行为通过。检查生产代码中的旧字段引用已清除，首次交付允许现有世界源码仍出现旧签名，不以此为由修改世界。
- 主要文件：Server 会话域 `{routes,schema,service,repository}.ts`、`platform/errors.ts`、Web 会话表单、类型、会话和错误 locale、现有会话和投影测试。

## 4. 实现 TTS 插件设置与试听

- 新建 `plugins/tts/` v3 插件源码，加入设置入口、公共组件登记与 locale。平台初始包通过现有初始化机制分发，测试校验 ZIP 与源码和版本一致。
- 每份语音配置使用独立的插件 KV 键，保存名称、连接 ID、型号和音色参数，补齐包绑定的 KV 单键删除。在模型支持的范围内展示固定音色、开放音色 ID、风格描述、语言和语速。对必须上传参考音频才能使用的型号，在表单中说明限制。
- 设置页提供测试文本和「试听」「停止」「重播上次试听」。试听使用当前草稿，重播复用最近一次成功合成的内存音频。替换结果或卸载页面时释放 Blob URL，丢弃已取消请求的迟到结果。
- 验收：保存配置后重新打开可继续编辑，试听区为空。一次试听后连续重播两次，供应商调用次数仍为一次。覆盖慢请求、停止、浏览器拦截播放、连接失效、无可用模型、列表分页，以及明暗主题、窄屏、键盘和宿主通知。
- 主要文件：`plugins/tts/manifest.json`、`components/Settings.tsx` 及私有组件、插件翻译、`plugins/tests/tts.test.mts`、初始清单及发行 ZIP；KV 单键删除涉及 SDK、宿主分发与 Server 插件域。

## 5. 实现作者选择器与播放器

- 导出默认组件 `sillyrealms/tts/VoiceProfiles`、`sillyrealms/tts/SpeechPlayer`。前者支持默认选择器和 render prop 的配置列表；后者提供默认 UI、自绘和隐藏 UI。函数与控制器仅在同一 React 文档组件间传递，不进 MessagePort，也不要求编译器支持跨包命名导出。
- 暴露 play/stop/replay、真实播放进度与结束事件。组件挂载与普通重绘不合成；play 的新请求可以中断前一个，所有迟到回调核对当前请求。用实际 audio 事件区分合成中、播放中、被拦截、结束和失败。重播复用已交付结果，卸载释放 URL。预览隐藏须同时处理拖延到达的合成结果及正在播放的 audio；恢复可见不自动开始新的收费合成。
- 用组件夹具代表两个角色，以已有 global 路径保存世界默认、以 session 路径保存会话覆盖。覆盖角色切换、删除配置、单项状态回执失败和写锁。预览只使用当前 worldId，舞台不替作者选定优先级。
- 验收：显示、自绘和隐藏三种方式均可控制相同播放行为；作者能够取得列表、自行持久化选择，无跨包 KV 参数和世界卡修改。切换角色、预览隐藏或热替换移除插件组件后，不会播放迟到的上一句，当前内存音频的重播不触发模型。
- 主要文件：`plugins/tts/components/{VoiceProfiles,SpeechPlayer,Playback,Profiles}.tsx` 及插件组件测试夹具。

## 6. 文档、回归与交付

- 同步根 AGENTS、Server AGENTS、SDK 环境表与调用示例、插件与服务端 HTTP 文档、Web 运行时和 UI 规范。说明一个 frame 入口、三种根及四种用途的能力边界、模型无需授权、数据所有权和 API 破坏性变化。核对初始化 ZIP 中的 v3 清单、公开路径与两种发行端的清单收集，不扩大原生文档权限。
- 实施时运行 `pnpm typecheck`、`pnpm lint`、受影响的 Server/Web/SDK 和插件函数级测试，校验 ZIP 能通过项目现有解析和安装用例。复核 `git diff` 中的世界源码与世界 ZIP 没有本功能引入的改动，不能用回退其他人的未提交文件来满足这一条。
- 验收报告分列静态检查、函数级验证、实际安装与真实供应商/设备播放。项目约定本任务不启动服务或搭 mock E2E 环境。跨端实际播放若缺少运行条件，明确记为未验证，不能将 transport 单测等同于扬声器实测。

## 改造前的基线验证

2026-12-09 在本地 main 工作区（HEAD `8b4618f`，含未提交的 iframe 重构）复核。Web 的 isolated-frame-channel、stage-frame、stage-host、worlds、stage-package 共 48 项通过，frame-document 中协议、共享策略和链接确认的 3 项通过。Server 的 capabilities/routes、infrastructure/model/speech-audio、models/routes 共 34 项通过。合计 85 项，覆盖改造前的实现。

## 实施验证

- 静态检查与构建通过 `pnpm typecheck`、`pnpm lint`、`pnpm build`。
- Server 927 项、Web 209 项、TTS 插件安装测试 1 项通过。浏览器组件用例覆盖分页、双角色状态绑定、三种播放界面、一次合成多次重播，以及明暗主题和窄屏布局。
- 在临时工作区通过实际安装接口导入 [TTS 1.0.0 发行包](../data/initial/plugins/tts-1.0.0.zip)，核对解包文件与插件源码一致，重建服务实例后读取已保存的配置。
- 真实供应商合成及设备扬声器播放尚未实测。驾驶世界仍使用旧签名，其朗读需作者另行适配。组件使用方式见 [SDK 文档](../docs/sdk/07-components.md)。
