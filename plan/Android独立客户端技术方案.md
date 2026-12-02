# Android 独立客户端技术方案

目标是玩家安装一个 APK，在手机上配置模型、导入世界、游玩和保存进度。手机直连用户配置的模型供应商。无网时可打开本地世界、阅读已有会话，在线模型生成和远程世界更新需要网络。本期面向 Android，技术栈为 Kotlin、系统 Android WebView、内嵌 Node.js 24 Full。以下是拟实施设计，SR 尚未在 Android 真机跑通。

## 交付和技术选择

- 首个交付物建议为 arm64-v8a 签名内测 APK，可在 GitHub Release 侧载。x86_64 仅作为可选模拟器测试目标。最低系统版本用候选 SDK 的 NDK 最低版本、AndroidX WebKit 功能支持和最低档真机测试共同确定，在第一项任务中冻结；WebView 可更新，须独立记录实际版本。Google Play 的 AAB 作为后续发行选择。
- 原型锁定社区构建 fogtape/nodejs-mobile 的 Node 24 Full，候选版本 v24.22.1-0，Full 保留 SR 使用的 node:sqlite。下载固定发行资产，核对预先记录的 SHA-256 和许可证，锁定 Gradle、AGP、JDK、NDK 及 SDK 版本。发布前复核该分支上游补丁、可重建性和维护责任。模拟器通过只能证明对应环境；arm64 手机仍需实测。[运行时发行版](https://github.com/fogtape/nodejs-mobile/releases/tag/v24.22.1-0) · [Full 和 Lite 的区别](https://github.com/fogtape/nodejs-mobile/releases/tag/v24.22.0-0)
- 沿用 apps/web、apps/server、舞台 SDK 与 Pi 适配器。普通 UI、预设、叙事与世界卡改动继续在原模块开发，经重新打包进入手机版。Kotlin 负责启动、文件选择、凭据与窗口生命周期。模型目录加载和实际供应商的流式请求分别验收。

## 进程与启动

1. Kotlin Activity 持有 WebView。应用内私有 bound Service 使用独立的 `:runtime` 进程，`exported=false`。Service 维持单个运行时，在专用线程上经 JNI 启动 APK 自带的 libnode.so。Activity 重建时重新绑定同一实例，串行化启动与解包，杜绝同一个工作区被两个 Server 同时打开。
2. 将 JS、WASM、锁定的 Node 生产依赖和受清单控制的资源打进 APK。首次启动以构建 ID 在私有目录展开到临时目录，核对资源清单，完成后原子切换。相同构建复用已有资源。启动新资源之前先关闭旧实例；解包故障允许重试。原生库由 Android 装载。发布包不携带开发机的数据库、API Key、宿主平台的原生依赖或整个仓库 data 目录。
3. Android 自有 Node 入口调用现有 startServer，传入 dataRoot、bundledDataRoot、credentialStore、webOrigin、stageOrigin、wrapHttpListener。沿用 startup initialization、recoverInterruptedRuns 和 close。Server 初始化完毕，主站与舞台监听均成功后，Service 经私有 Binder 返回就绪状态。关停时先关闭 HTTP/SSE、结算在途请求并关闭数据库；需要重启 Node 时重建专用进程。启动失败向 Activity 报告具体阶段。
4. 应用进入后台时允许系统挂起或终止。短时切换后前台重新绑定、订阅并以 Server 已提交的 run 重载；进程被杀后重开工作区并走现有中断恢复。首版不承诺后台连续生成。生成期间主动停止和强杀分别验收，强杀后仅承诺恢复已持久化的内容。

## WebView、HTTP 与作者舞台

管理页与舞台使用同一个 WebView、两个不同的回环 HTTP 来源。首版建议预设两个应用端口以兼容现有前端构建期来源配置和本地偏好存储。绑定地址限 127.0.0.1，双端口占用则原生页报告冲突，不能打开占用者页面。Web 打包显式传 VITE_WEB_ORIGIN、VITE_WORLD_PREVIEW_ORIGIN，禁用桌面标题栏标志。复用 Web 的 entry-policy、stagePolicy 和世界资源读取规则。舞台只承载 frame.html、world-component.html 与静态资源，管理 API 位于主站。WebView 只在本机接受必需的明文通信，对外模型默认 HTTPS。

**管理请求授权。** 回环地址也可被其他应用访问。每次运行由原生层生成随机授权值，通过私有进程通信交给本次 Server；主站 WebView 通过 AndroidX WebKit 的来源限定消息接口取得该值，只保存在受信任管理页内存。回调校验允许的精确 origin、isMainFrame、顶层文档路径以及当前 Service 实例。实例死亡或绑定断开立即失效并关闭旧页面，重新就绪后才装载新页面。受信任文档和舞台入口的顶层导航均按角色限制；不接管外站或任意 file/content 导航。[WebMessageListener](https://developer.android.com/reference/androidx/webkit/WebViewCompat.WebMessageListener) · [Android WebView 桥说明](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges)

**共享请求入口。** 在 Web 管理侧集中处理业务 fetch，仅为精确管理来源的 /api/ 请求添加运行时凭据并拒绝跨来源重定向；覆盖 api.ts、session-events.ts 中的流式 fetch 和 worlds/download.ts 的直接下载请求。浏览器和桌面沿用现有传输。二进制及 SSE 始终通过 HTTP 流，无需逐块跨 Kotlin 桥。沿用被允许的只读世界资源访问及其沙箱响应头。舞台只通过现有 SDK/Host 获取能力，无权请求宿主令牌、原生文件或模型凭据。WebKit 缺少必要特性时提示更新系统 WebView。

**真机验收两套 WASM。** 主站加载世界预览和正式舞台时，Android WebView 内的 esbuild-wasm 编译作者 TSX；Server 的 node:worker_threads 在另一个运行时中执行 QuickJS/EJS。两条路径各验证首次与再次加载、输入、取消及资源释放。保留既有跨来源校验、iframe sandbox 和舞台 CSP。

## 存储与文件

| 内容 | 建议位置与访问方式 |
| --- | --- |
| SQLite、导入世界与资源 | filesDir 下稳定的 sr/data，作为 Server 唯一可写工作区；覆盖安装保持路径稳定 |
| 随包内容 | 私有目录 sr/bundles/<构建ID>，与用户数据分离；失败的解包不覆盖现有工作区 |
| 模型 API Key | Android Keystore 管理不可导出的 AES 密钥，模型密文存私有目录；Node 经应用内原生绑定实现 CredentialStore 的 get/set/has/delete。密钥失效时提示重配。数据库仍只存凭据引用；排除凭据与随包内容的系统备份 |
| 世界 ZIP 导入 | 系统文件选择器取得 content URI，通过 ContentResolver 提供给既有 Web 上传或流入私有临时文件，走原有世界导入校验和事务；取消时清理临时文件 |
| 导出 ZIP / 原始 JSON | 主页面发起 Android 系统“另存为”，Kotlin 用受控资源 ID 和枚举拼接既有导出接口，请求本次授权并流式写入用户选择的 URI；处理取消、写入失败和不完整文件。浏览器保留现有 blob 下载 |

清单初始化保留已有用户数据，数据库升级遵守 Server 当前版本与迁移规则。首装、同签名覆盖升级、清除应用数据分别记录。世界 ZIP 只覆盖其协议所含内容，不能当作含会话的整库备份。[Android Keystore](https://developer.android.com/privacy-and-security/keystore) · [系统文件选择器](https://developer.android.com/training/data-storage/shared/documents-files)

## 构建、测试与发布

抽取桌面构建中已有的通用步骤，包括 Web 与舞台产物、Pi 动态导入和 JSON 资源、独立 worker.mjs、initial manifest 中的世界/预设和 SDK 导出的内置组件。桌面保留 Electron 入口、窗口和签名流程。Android 仅携带锁定的目标平台依赖，检查可选 .node/.so 是否为 Android ABI；在手机上运行生产构建产物。至少记录 APK 下载大小、安装后首启占用、冷启动到可交互时间，以及世界库、复杂世界、流式生成、退出会话后的总 PSS。总 PSS 覆盖宿主、Node 和 WebView 渲染进程，记录设备、系统、WebView 版本及世界资源。

Gradle 生成 debug APK 和 release APK。模拟器执行自动冒烟，arm64 真机执行真实世界及模型验收。核对 libnode.so、JNI 库的 ELF 与 APK 对齐并在 16 KB 页环境启动验证。[Android 16 KB 指南](https://developer.android.com/guide/practices/page-sizes)

Android 建立独立 GitHub Actions 工作流。PR 和手动构建可产出调试 Artifact；内部签名密钥与口令由 GitHub Secrets 提供，仅进入受限发布任务。拟以 android-v<版本> 创建 Android 内测草稿，上传签名 APK、SHA-256 和含设备验证结果的说明。与桌面现有 v* 标签区分。相同 applicationId、签名和递增 versionCode 支持覆盖安装。首次发布需有持久保存的签名密钥。

## 计划变更目录

下列是计划范围。具体拆分在真机原型通过后确定，无计划删除的文件。

```text
apps/
├── android/                              新增 Android 工程
│   ├── settings.gradle.kts、build.gradle.kts、gradlew、gradlew.bat、gradle/   Gradle 配置与 wrapper
│   ├── app/build.gradle.kts              SDK、NDK、ABI、版本与签名
│   ├── app/src/main/AndroidManifest.xml、res/xml/     私有进程、网络与备份规则
│   ├── app/src/main/java/.../            Kotlin Activity、RuntimeService、凭据和文件选择
│   ├── app/src/main/aidl/                应用内部跨进程启动、就绪与停机协议
│   ├── app/src/main/cpp/                 JNI、Node 原生绑定与 CMake
│   ├── runtime/service.ts                Android 的 Node 启动入口
│   ├── scripts/、runtime.lock.json        校验 SDK 来源与摘要、组装 Android 资源
│   └── app/src/androidTest/              安装、会话和 WebView 集成测试
├── desktop/scripts/build.mjs             修改，调用提取出的共享打包步骤
├── desktop/src/surfaces.ts               修改，共享平台无关的静态与 API 入口处理
└── web/src/
    ├── transport/host-fetch.ts           新增，受信任主站请求和运行时授权
    ├── api.ts、transport/session-events.ts 修改，统一业务请求与 SSE 入口
    └── features/worlds/download.ts       修改，适配系统导出目的地
scripts/
├── bundle-runtime.mjs                    新增，共享随包资源和生产依赖准备
└── loopback-surface.ts                   新增，由两端传来源、入口与 API 授权参数
.github/workflows/android.yml             新增，验证及内测制品
package.json、.gitignore                  修改，构建入口与忽略本机 SDK/产物
AGENTS.md、docs/runtime/android.md、README.md   实施后更新或新增，记录运行边界和安装方式
```

若第一阶段发现 Full SDK 的 SQLite、Worker、TLS 或 16 KB 加载问题，先区分是构建选项、打包遗漏还是库本身缺失。可复现地修正并锁定依赖后再继续；若要更换运行时或改写 Server 的业务能力，应重新评估范围。
