# TTS 插件与组件模型能力

2026-12-09。核对基线为本地 main 工作区，HEAD 为 `8b4618f`，包含其后的未提交改动。第 1 节记录改造前的实现，其余章节为已落地的首版设计。实施和验证结果见[实施任务](TTS插件与组件模型能力实施任务.md)

## 1. 重构后的 iframe 与本次改造范围

**一个宿主、一个 HTML 入口、三个根、四种用途。** Web 的 iframe 元素由 ComponentFrame 创建。隔离端 frame.tsx 建立专用端口、React root、生命周期和首屏就绪跟踪，然后根据 init.root.kind 挂载 stage、component 或 document。世界组件预览和插件设置共享 component 根。TTS 只需在公共渲染入口提供一次 SDK 能力。网络、媒体、语言、通知与自动播放委托已由统一运行时提供。[宿主](../apps/web/src/frame/ComponentFrame.tsx) · [隔离端入口](../apps/web/src/frame.tsx) · [根类型和校验](../apps/web/src/frame/frame-contract.ts)

| 用途 | 挂载、上下文与当前业务能力 | 与 TTS 有关的现状 |
|---|---|---|
| 会话舞台 | stage 根挂载 SessionRuntime、当前世界、作者及插件组件。StageHost 持有会话 SSE、插件目录热更新和原生听写宿主控件；恢复模式继续使用官方根。 | 已能合成，但 SDK、宿主 RPC 和 HTTP 路径仍依赖会话绑定。换包或移除组件可先于整个 frame 的销毁，播放器需要自己取消未完成的请求。[StageRoot](../apps/web/src/frame/StageRoot.tsx) · [StageHost](../apps/web/src/stage-host/StageHost.tsx) |
| 世界、角色、开局的组件预览 | component 根携带模块、入口、当前世界及资源基址，支持 global 查询与持久化更新。最多缓存 10 个作者组件实例，FIFO 淘汰，切换角色会隐藏原实例。组件入口仍以无 props 的方式挂载。 | 当前没有 SessionRuntime。已支持媒体与网络，作者可通过插件选择配置并写入预声明的角色状态；隐藏时须处理迟到音频。[预览装配](../apps/web/src/features/worlds/WorldComponentView.tsx) · [组件根](../apps/web/src/frame/ComponentRoot.tsx) · [缓存](../apps/web/src/features/worlds/WorldComponentCache.tsx) |
| 插件设置 | 同一 component 根携带插件模块和入口；包身份来自 pluginOwners。没有 world 或 session 绑定。设置宿主只准备数据，通过 ComponentFrame 使用公共运行时；显示高度限制为 40–800 px。 | 已支持 Blob 音频、autoplay 委托、语言/主题和宿主错误通知。待实现项是调用模型、提供配置管理与页内试听。浏览器仍可能要求用户手势才能播放。[设置装配](../apps/web/src/features/plugins/setting-host.tsx) |
| 世界展示及世界书的静态正文 | document 根运行平台渲染代码，用 DOMPurify、属性和 CSS 规则清洗作者内容，在同一 frame 内生成只读正文。没有作者模块入口。锚点在页内处理，其他有效链接经宿主核对目的地址并确认；文档还有触屏手势桥。 | 静态正文同样拥有公共运行时、端口和 CSP；作者提供的脚本、嵌套 iframe 和音视频标签被清洗。阅读正文不触发模型调用，也无需给正文增加播放器。舞台内已有消息的渲染不会逐条创建 iframe。[文档根](../apps/web/src/frame/DocumentRoot.tsx) · [清洗](../packages/sr-sdk/src/world-document/render.ts) · [文档宿主](../apps/web/src/features/worlds/WorldDocument.tsx) |

### 来源、网络和执行边界

- 四种用途共用隔离来源的 `/frame.html`、`sandbox="allow-scripts allow-same-origin"`、`allow="autoplay"`。管理来源与隔离来源必须不同，HTTPS 宿主不得降级到 HTTP。隔离服务不提供管理 API。开发/预览、部署和原生静态服务绑定受信的 frame-ancestors。世界和插件模块在同一 frame 内共享 JS 文档；模块身份用于把 KV 和 Run 数据定向到所属插件。[来源检查](../apps/web/src/stage-url.ts) · [部署](../deploy/nginx.conf.template) · [原生静态服务](../scripts/runtime-surfaces.ts)
- 公共 CSP 的 default、base、form-action、frame 和 object 均为 none；script 允许 self、unsafe-eval、unsafe-inline；style 允许 self、unsafe-inline；图片、媒体和字体允许 self、HTTPS、data、blob 和配置的宿主；worker 为 self；connect 允许 self、HTTP(S)、WS(S)、blob 和 data。四种用途一致。CORS、混合内容及浏览器的实际播放规则仍然生效。本项目通过宿主访问管理 API，凭据在 Server 解析，原生内部请求凭据留在管理主文档。[共享策略](../apps/web/entry-policy.ts) · [构建入口](../apps/web/vite.config.ts) · [Electron](../apps/desktop/src/main.ts) · [Android](../apps/android/app/src/main/java/com/sillyrealms/android/MainActivity.kt)
- 子文档先绑定处理器，再以 `sr-frame-ready` 传递端口。宿主核对 contentWindow、准确 origin、协议版本 1、nonce 和唯一转移端口。数据与端口均就绪才发送一次 init，隔离端校验 root 结构。首个 load 独立于握手；导航、pagehide、重试和卸载撤销旧连接。根类型选择渲染器，模型 RPC 无需根据根类型分支。[握手](../apps/web/src/frame/isolated-frame-channel.ts) · [公共组件加载](../apps/web/src/frame/component-loader.ts)
- 首屏当前由公共 FrameReady 等待已跟踪的读取、可见图片解码和字体。宿主对舞台设置 15 秒挂载超时，其余用途为 20 秒。设置和普通预览共同接收可见性、主题、语言与通知；普通预览的高度限制为 100000 px。隐藏的页面可暂停文档内 HTML 媒体和 CSS 动画，JS 或进行中的模型请求仍需调用者自行管理。[首屏检查](../apps/web/src/frame/FrameReady.tsx) · [可见性](../apps/web/src/features/worlds/preview-activity.ts)
- SDK 和宿主按端口限制最多 100 个在途请求。通用请求当前按 JSON 编码计量 2 MiB、SDK 超时 30 秒；TTS 为 15 MiB、125 秒，Server 模型执行 120 秒、音频上限 32 MiB。保留按请求取消、退出中断、同步 Blob 和流式 pull。插件 KV 绑定已加载包集合；会话和世界状态由宿主绑定目标，遵守访问及写锁规则。取消模型授权不改变这些资源的归属。[命令桥](../apps/web/src/stage-host/frame-commands.ts) · [端口客户端](../apps/web/src/stage-frame-protocol.ts) · [音频传输](../apps/web/src/stage-host/tts.ts)
- 静态正文的 HTML 清洗、链接确认、移动端手势，以及宿主的麦克风/原生听写均沿用各自现有流程。联网的 iframe 并不会取得管理主文档的原生桥或模型密钥。[文档链接](../apps/web/src/frame/document-link.ts) · [听写控件](../apps/web/src/stage-host/VoiceControl.tsx) · [管理请求](../apps/web/src/transport/android.ts)

## 2. 首版产品契约

**模型能力在任何可调用它的地方均无需授权。** 会话舞台、角色或世界预览、插件设置，包括这些入口内的世界组件和插件组件，使用同一组模型 API。请求不需要 sessionId、worldId、pluginId、权限清单、用户授权弹窗或已保存的语音配置。管理端还能直接使用相同 HTTP 接口。浏览器的播放手势要求只影响声音播放；模型调用本身无需点击。静态正文由平台 JS 渲染清洗后的内容，没有作者脚本调用点。首版提供 TTS 和模型连接查询，不新增其他模型模态或后台 Hook 执行入口。

预览编译器已经会收集包限定导入并合并所引用插件的公开组件，设置入口也已经为本包模块绑定所属插件。首版直接复用现有组件加载器和包身份传递机制。[统一组件编译](../apps/web/src/features/worlds/compile-world-components.ts) · [SDK 包绑定](../apps/web/src/frame/component-loader.ts)

平台负责枚举用户已保存的模型连接、按指定连接执行、读取凭据和交付结果。插件提供全部 TTS 产品内容：音色与模型组合、管理页、即时试听、选择器、可定制播放器。世界作者自行决定角色、绑定作用域和触发时机。安装、停用或缺少 TTS 插件只影响该插件内容；平台的模型能力不依赖插件。已有连接才可调用，模型任务类型、参数、容量、取消和超时仍按协议校验。

发布时删除会话 TTS 字段、检查、设置 UI、错误码、会话合成路由和旧 SDK 签名。新写入带旧字段应明确报错；无旧数据读取分支、迁移、回填、别名或降级路径。只删除这项业务契约，不要求清空其他数据库记录。首版不编辑、重打包、升级任何世界卡。驾驶世界仍使用旧签名，其朗读在这次切换后失效，后续需由该世界的作者单独适配。

## 3. 平台 SDK 与服务端

建议的新接口如下，类型中的名字表示拟新增公共契约。

```tsx
const { models, tts } = useSRCapabilities()
const page = await models.list({ task: 'text-to-speech', limit: 50 })
const connection = page.items[0]
if (connection) {
  const result = await tts.synthesize(connection.id, '下一站是码头。', { mode: 'sync' })
  if (result.mode === 'sync') {
    // result.audio 为 Blob，交给当前组件的播放器。
  }
}
```

| 操作 | 数据与落点 |
|---|---|
| `models.list({task?, limit?, cursor?, signal?})` | 扩展模型域已有 `GET /api/v1/api-model-configs?task=text-to-speech`。task 可省略，服务端精确匹配已保存的 taskTags，再按 name/id 排序分页；游标绑定筛选条件。保留现有管理页响应，宿主向 SDK 投影 id、name、providerId、modelId、taskTags 和原分页信息。TTS 配置表单需要参数时，宿主复用已有 `GET /api/v1/providers/models`，按 providerId + modelId 匹配声明，在 TTS 查询结果上附可选 tts 规格；同一设置文档内复用型号目录。连接选择与参数表单均使用这一个 SDK 列表方法。[模型路由](../apps/server/src/domains/models/routes.ts) · [管理页现有匹配方式](../apps/web/src/features/models/ModelsPage.tsx) |
| `tts.synthesize(modelConfigId, input, options?)` | 使用已有 `POST /api/v1/capabilities/tts/synthesize`；必填 `modelConfigId,input`，可选 `option`。插件可在 SDK options 另传 `expectedModel:{providerId,modelId}`，宿主拆成同名 HTTP 顶层字段，Server 在解析该次连接时核对，避免配置改型竞态。直接调用可省略它。沿用文本或结构化输入、sync/stream、音色、语速、语言、编码、扩展和取消。响应区分交付 mode 与上游 sourceMode，并给出实际编码。 |

当前有两道独立的宿主判定。frameCommands 单独分流 TTS 并在缺少 sessionId 时拒绝；普通 dispatch 在无会话时只接受 plugin.kv.* 和 state.*。实现时模型目录与合成统一按模型命令分流，设置页通过现有包绑定 KV 保存语音配置，试听使用独立合成请求。Run 与会话状态操作继续依据其实际目标校验。[TTS 分支](../apps/web/src/stage-host/frame-commands.ts) · [通用命令分发](../apps/web/src/stage-host/commands.ts)

在 `apps/web/src/frame.tsx` 的每次 offerFramePort 回调内创建一次稳定的 capabilities 对象，在公共 React 树中注入 CapabilitiesContext。沿用同一条 StageBridge、lifetime 和现有 providers，四种用途共用这段装配。移除 SessionRuntime.capabilities；StageRoot 继续承载会话业务，ComponentRoot 继续承载可选的 world 与包内状态，DocumentRoot 只渲染正文。保留现有 frame 协议版本、根类型和宿主设置页入口。模型连接查询及合成使用管理宿主 transport；普通试听失败走现有 notice-error，避免进入 root-error 导致整个面板卸载。[公共挂载点](../apps/web/src/frame.tsx) · [现有会话依赖](../packages/sr-sdk/src/stage/context.tsx)

同一份 frame.tsx 当前将所有 command 包进 startup.track。模型列表是首次表单绘制需要的读取，沿用已跟踪 command；合成可能耗时 120 秒，绑定同一端口上的普通 bridge.command 并受文档销毁控制，不进入首次 mounted 等待集合。切换预览或插件热替换时，由播放器取消属于它的调用；普通模型调用不要求用户手势。设置页 CSP、autoplay、主题、语言和通知已经就位，本次不改这些宿主能力。[首屏跟踪](../apps/web/src/frame-startup.ts) · [TTS 分流](../apps/web/src/stage-host/frame-commands.ts)

从会话装配、校验和持久化映射移除 tts。模型测试页原有“测试连接”继续承担连接探测，插件试听用实际输入执行合成并交付音频。[独立合成](../apps/server/src/domains/capabilities/routes.ts) · [模型探测](../apps/server/src/domains/models/operations/test-model.ts) · [会话映射](../apps/server/src/domains/sessions/repository.ts)

## 4. 插件语音配置与页内试听

采用普通 v3 插件 `sillyrealms/tts`。清单用 `ui.setting: "sr-asset://components/Settings.tsx"`，公开 `VoiceProfiles`、`SpeechPlayer` 两个组件；按现有初始清单分发为可停用插件。无需叙事 Hook 或全局自动挂载的舞台扩展。插件有可维护源码、版本化 ZIP 和初始化清单条目。[清单解析](../apps/server/src/domains/plugins/package.ts) · [初始化清单](../data/initial/manifest.json)

**语音配置。** 每份配置以稳定 UUID 为 profileId，按 `profile.<id>` 单键保存名称、modelConfigId、providerId、modelId、音色与适用的模型参数。名称可改，世界保存的 ID 不变。复用所属包的 KV get/list/set，为单条删除增加包绑定的 kv.delete，避免覆盖一整份配置列表。多视图重新打开或恢复可见时刷新列表；写入成功后再显示已保存。单项同时编辑采用最后一次成功保存的值，各配置之间互不覆盖。管理中标识已删除或被改型的连接；插件执行已保存配置时复核实际型号，提示用户重新选择。调用平台原语时可直接指定有效连接，无需先保存配置。

**试听。** 用户输入测试文本，可先试听草稿，再决定是否保存语音配置。点击「试听」才发起合成。设置页用当前模型支持的可播放编码取得音频 Blob，保留最近一次成功结果与对应文本供页内重播。「停止」取消在途请求或停止播放；「重播上次试听」从头播放已有音频。编辑文本或音色后，点击「试听」生成新结果。新结果替换旧结果或页面卸载时，释放 Blob URL 与音频引用。重新打开设置页时可继续使用已保存的语音配置，试听区从空状态开始。

预览隐藏时，宿主经现有端口更新可见性，子文档同步 data-preview-inactive 并暂停已挂载媒体。播放器可监听该属性变化，在隐藏时中止自己的 AbortController；只监听卸载或浏览器 visibilitychange 会漏掉同一详情内切换角色的情形。该行为属于插件播放策略，直接调用模型的组件仍可独立执行。

## 5. 创作者接口与界面

| 导出组件 | 作者默认用法 | 自定义及生命周期 |
|---|---|---|
| `VoiceProfiles` | `value={profileId}`、`onChange={setProfileId}`，默认显示带标签的语音配置选择器，允许清除选择。 | render prop 提供 `items:[{id,name}]`、加载态、错误和 refresh，作者可以自己画角色列表或静默取得配置。组件不写世界状态。失效或已删除的选中项显示“需重新绑定”。 |
| `SpeechPlayer` | `profileId`、`text`，默认显示播放/停止、进度和重播。 | render prop 提供 `play/stop/replay`、状态、播放时间、时长和错误。无界面用法由组件在 onReady 交付稳定控制器、卸载时收回，渲染隐藏的 audio；作者可在事件回调显式调用 play。可选的 play 输入覆盖本次 text；重复点击不重复计费，stop 同时取消请求与播放；新一次显式播放替换前次，旧异步结果按请求标识丢弃。舞台作者可依据真实播放事件驱动嘴型或在 ended 后安排下一句。 |

例如角色介绍用自己的 characterId、显式声明的 global 状态和 VoiceProfiles 保存世界默认；舞台可按世界自定义的优先级先读 session 选择，再读 global。可直接使用独立的字符串根，也可预声明角色映射的已有键。对集合新增键时按状态协议替换完整对象并注意并发覆盖，优先对已有角色路径更新。写入检查逐项回执，遇到写锁保留用户选择并提示重试。状态只存本工作区 profileId；跨工作区找不到配置时引导重新选择。此流程用测试组件表达，首版不改世界文件。

拟定的组件调用示例，以作者已经解析出的有效配置 ID 为输入。公开 props 采用 `children` 函数做自绘，`controls="hidden"` 搭配 `onReady(controller|null)` 做无界面调用，默认值为标准控件。组件实现从浏览器 play/playing、timeupdate、pause、ended 事件提供实际播放状态，onReady 控制器可订阅状态变化；重播现有音频优先于重新合成。相同请求进行中重复触发同一 play 复用在途操作，新的不同文本或目标替换前一项。

```tsx
import VoiceProfiles from 'sillyrealms/tts/VoiceProfiles'
import SpeechPlayer from 'sillyrealms/tts/SpeechPlayer'

export default function DialogueVoice({ profileId, saveChoice, line }) {
  return <>
    <VoiceProfiles value={profileId} onChange={saveChoice} />
    <SpeechPlayer profileId={profileId} text={line}>
      {({ play, stop, status }) => (
        <button onClick={status === 'playing' || status === 'synthesizing' ? stop : () => play()}>
          {status === 'playing' || status === 'synthesizing' ? '停止' : '朗读台词'}
        </button>
      )}
    </SpeechPlayer>
  </>
}
```

插件管理页沿用外层「插件」页标题和设置容器。桌面使用配置列表与所选项编辑区，窄屏使用列表进入单项；表单按“名称、模型连接、音色、更多参数”组织，下方放测试文本和“试听”。固定音色用选择器，开放 ID 用文本框，支持风格描述的模型显示文本框；仅支持上传参考音频的模型在插件表单中标明限制。未配置可用模型时提供前往模型管理的可达路径。控件复用隔离文档有效的 SR 主题变量和公共控件类，提供键盘操作、可访问名称、焦点恢复、明暗主题和错误后重试。操作失败进入宿主右下角通知，字段就地标错。音频完成后的 play 若被浏览器拦截，保留已合成结果，显示“点击播放”；无界面作者可接到 blocked 状态并绘制自己的按钮。隐藏 UI 的 audio 仍挂在文档内以配合预览暂停，预览隐藏或卸载时停止插件播放器、释放 Blob URL 并取消未完成的本次播放。[UI 规范](../docs/design/UI-SPEC.md) · [现有预览媒体行为](../apps/web/src/features/worlds/preview-activity.ts)

## 6. 计划变更文件

下列路径为实施范围。标注“删成员”表示在原文件中删除代码。实际交付包含平台能力、插件源码、初始发行包和接入文档。

```text
.
├── packages/sr-sdk/src/
│   ├── stage-contract.ts                              [改] 模型目录、合成与 KV 单键删除类型
│   └── stage/
│       ├── context.tsx、runtime.ts、index.tsx          [改] 独立能力上下文；删会话能力成员；导出类型
│       ├── speech.ts、component-api.ts、plugin-kv.ts   [改] 新合成签名和 KV 单键删除
│       └── capabilities.ts                            [增] 构建文档级模型目录与合成对象
├── apps/web/src/
│   ├── frame.tsx                                      [改] 每个文档端口注入一次能力，区分首屏读取与合成
│   ├── stage-host/{frame-commands,commands,tts}.ts     [改] 通用模型分发、KV 删除与独立合成 URL
│   ├── features/sessions/{SessionConfiguration,SessionSettingsDialog}.tsx [改/删成员] 会话语音表单
│   ├── features/sessions/types.ts                    [改/删成员] 会话语音类型
│   └── i18n/locales/{sessions,errors}.ts              [改] 清理旧配置与旧错误文案
├── apps/server/src/
│   ├── app/{mount,usecases}.ts               [改] 独立合成路由及用例装配
│   ├── domains/capabilities/{routes,index,tts/index}.ts [改/删成员] 独立 TTS 与可选型号复核；删除会话路由
│   ├── domains/models/{routes,service,repository,types}.ts [改] 现有连接列表支持 task 筛选后分页
│   ├── domains/plugins/{routes,service,repository,index}.ts [改] 包绑定 KV 单项删除
│   ├── domains/sessions/{routes,schema,service,repository}.ts [改/删成员] 移除 TTS 字段与绑定校验
│   └── platform/errors.ts                            [改] 删除 SESSION_TTS_DISABLED
├── plugins/tts/
│   ├── manifest.json、locales/{zh-CN,en,ja}.json      [增] v3 包、设置入口及本地化
│   └── components/{Settings,VoiceProfiles,SpeechPlayer,Profiles,Playback}.tsx [增] 管理页、公共组件和包内复用
├── data/initial/{manifest.json,plugins/tts-1.0.0.zip} [改/增] 分发插件
├── plugins/tests/tts.test.mts                         [增] 组件接口、配置和播放行为
├── apps/{server/src/domains,web/tests}/               [改/增] 具体用例见实施任务各项
├── docs/{sdk,runtime,design}/                         [改] 环境表、HTTP、插件、播放和 UI 契约
└── AGENTS.md、apps/server/AGENTS.md                    [改] 更新核心能力和会话边界
```

## 7. 完成判据

用会话舞台、世界组件预览和插件设置三种业务绑定验证同一连接，输入、结果和错误语义一致，无模型授权步骤。document 根按现有契约运行平台代码、清洗作者正文；打开正文的模型请求次数为零。设置页一次合成后连续重播两次，供应商调用计数仍为一次。关闭设置页后释放试听音频；重新打开时恢复已保存的配置，等待用户重新发起试听。组件夹具能在预览写 global、在舞台写 session，并以默认、自绘及隐藏 UI 控制同一播放器。旧会话路由和签名被删除，新接口无需插件或会话绑定。无任何世界源和 ZIP 的变更。函数级验证、typecheck、lint 与未执行的真实设备或供应商验证分别记录。[实施与验收清单](TTS插件与组件模型能力实施任务.md)
