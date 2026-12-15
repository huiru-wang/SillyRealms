# Android 独立客户端

模型代理地址由手机内置服务端访问。环回地址指向手机，使用电脑上的代理时请填写手机可达的地址。

当前工作区仅支持 SQLite v47，拒绝打开其他版本，不执行自动迁移。首次启动使用空目录。旧版工作区须用对应版本的程序打开；原有世界、会话和配置不会自动转入新工作区。可将符合 0.8 的世界卡包重新导入新目录，卡包不含会话进度。切换前完整保留旧目录及其凭据环境，恢复时使用匹配版本的程序和原目录。

Android APK 自带 SR Server、Pi、独立舞台和初始世界。安装后可以配置自己的模型服务。手机访问供应商时需要网络。SQLite 与世界存储在应用私有 files/sr/data，和电脑工作区独立。覆盖安装保留用户数据，清除应用数据或卸载会删除工作区。密钥按引用由 Android Keystore 加密保存。

Android 插件页通过系统文件选择器导入本地 ZIP，服务端将第三方包安装到应用私有目录 `files/sr/data/plugins/<publisher>/<name>/`。

## 构建与安装

目标是 arm64-v8a、Android 9（API 28）及以上，WebView 需支持 AndroidX WebKit 的 WEB_MESSAGE_LISTENER 及当前 Web 构建产物的浏览器 API。最低系统版本和具体 WebView 版本的游玩体验需经过真机验收。本机工具链使用 JDK 17、Node 22.19+、pnpm 10.12.1、Android SDK 36、Build Tools 35.0.0、NDK 28.2.13676358、CMake 3.22.1 与 platform-tools。Gradle Wrapper 固定 8.11.1。

在含有上述组件的环境中设置 ANDROID_HOME 和 JAVA_HOME。若已经解压指定的移动 Node Full SDK，可将 SR_ANDROID_NODE_HOME 设为含 include/node 和 bin/arm64-v8a 的目录；否则构建会通过 curl 和 unzip 下载固定版本并校验压缩包。两种方式都会校验 arm64 libnode.so 的 SHA-256。版本与摘要见 [runtime.lock.json](../../apps/android/runtime.lock.json)。

```sh
pnpm install --frozen-lockfile
pnpm android:build
adb install -r apps/android/app/build/outputs/apk/internal/app-internal.apk
```

内测变体关闭调试，默认使用本机 Android 调试证书签名。需要让多台构建机产出可相互覆盖安装的内测包时，设置 SR_ANDROID_STORE_FILE、SR_ANDROID_STORE_PASSWORD、SR_ANDROID_KEY_ALIAS 和 SR_ANDROID_KEY_PASSWORD，并保管同一证书。applicationId 为 com.sillyrealms.android。版本升级时递增 app/build.gradle.kts 中的 versionCode。Android 工作流可手动生成 CI Artifact；临时 runner 的调试签名只适合验证本次运行。面向测试者长期分发使用固定签名构建，并记录真机验证结果。

## GitHub Release

| 触发方式 | 结果 |
| --- | --- |
| 推送普通分支（含 `main`）或创建、更新 PR | 跳过 Android 工作流 |
| Actions → Android → Run workflow | 生成本次运行的测试 APK 和 SHA-256 校验文件，供 Actions Artifacts 下载 |
| 推送 `android-v0.1.0-beta.2` 这类标签 | 使用固定签名打包，创建 Android 预发布草稿 |
| 推送 `android-v0.1.0` 这类标签 | 使用固定签名打包，创建 Android 正式版草稿 |

首次使用标签构建前，在仓库 Settings → Secrets and variables → Actions 中配置以下 Repository secrets：

- `SR_ANDROID_KEYSTORE_BASE64` 为内测或发布 keystore 文件的 Base64 编码。
- `SR_ANDROID_STORE_PASSWORD`、`SR_ANDROID_KEY_ALIAS`、`SR_ANDROID_KEY_PASSWORD` 为该 keystore 的密码、签名别名和密钥密码。

要覆盖安装本机发出的 Build 2，选择与该包相同的签名密钥。先在目标提交更新版本，标签的主版本、次版本和补丁版本必须与 APK 的 `versionName` 一致。向 GitHub 推送标签后，工作流验证签名、16 KB 对齐及随包运行资源，再把 APK、`SHA256SUMS` 和自动生成的更新说明放入草稿。维护者在 Releases 核对真机结果和说明后点击 **Publish release**。同标签重跑可补传草稿附件，已发布版本保留原附件。

## 运行边界

Android 11 及以上由 Activity 的根容器统一避让系统栏、屏幕缺口和停靠键盘。键盘展开或收起时，容器重新测量 WebView，管理页和会话舞台随实际可用高度布局。Android 9 和 10 使用系统窗口布局和 `adjustResize`。

Kotlin Service 在应用私有 runtime 进程启动 JNI/libnode，初始化通过私有 socketpair 传递，模型凭据操作与启动状态使用同一通道。随包资源按摘要分目录，在校验完成后原子就位。Server 复用现有的启动恢复、数据库和流式 API。主站和隔离舞台分别只监听 127.0.0.1 的 45760 与 45761 端口，端口冲突时启动报错。

受信任主文档从来源限定的 WebView 消息接口获得本次运行授权，业务请求及 SSE 在管理来源内使用。舞台、作者组件和预览继续使用既有 SDK 与隔离策略。世界文件通过系统文件选择器导入导出。运行进程被系统终止后，重新打开恢复已提交的会话；正在生成的回复以数据库中的实际提交为准。

## 回到前台

运行服务和页面正常时，宿主保留原 WebView、滚动位置和页面内的输入。服务连接断开后保留系统绑定，阻止旧页面操作；等待超过约 500ms 显示“正在恢复工作区…”。回到前台后等待系统重新连接，8 秒内未连接则主动重绑一次。连接与启动共用本次前台等待的 120 秒上限。服务报告明确的启动错误或恢复超时后，页面提供“重新连接”。后台期间暂停恢复计时。

服务重启后，管理页面通过新文档取得当次授权，回到原先的世界、会话、预设、模型或设置页。世界页签和列表筛选随路由恢复。Activity 被系统重建时从保存的实例状态读取位置。仅 WebView 渲染进程退出时复用现有服务；30 秒内第二次退出则显示手动恢复入口。需要重建文档时，会话从 Server 读取已提交的消息和执行结果，恢复过程不会再次提交用户输入；未保存的页面内输入可能丢失。

## 验证

```sh
pnpm typecheck
pnpm test:web
pnpm test:desktop
node --experimental-strip-types apps/android/scripts/verify-runtime.mjs
cd apps/android
./gradlew :app:lintInternal :app:assembleDebugAndroidTest
./gradlew :app:connectedDebugAndroidTest
```

宿主机检查需在根目录执行，并保持上述回环端口可用。它使用暂存的 Android 随包资源及临时数据库，启动真实 Server、读取内置世界和 Pi 目录、检查来源授权并执行 QuickJS/EJS Worker。设备测试需要已授权的 arm64 Android 设备，通过原生 Service 启动真正的 libnode 并调用设备上的 API。设备测试会使用应用工作区，请在测试设备或独立 Android 用户中运行。

发布前在真机记录 WebView 版本，验证输入模型 Key、真实流式请求与停止、系统文件选择与导出、自定义 TSX 世界和显示键盘、锁屏后返回、强停重开及同签名覆盖安装。首次启动时间、宿主与 WebView/Node 总内存、4/16 KB 页面设备结果须分别实测。

设备测试 RuntimeRecoveryTest 在 API 29 及以上进入世界角色页签，往返后台，并分别终止当前应用的 WebView 渲染进程和私有 runtime 进程，验证进程身份、原页面复用和页签恢复。请在独立测试工作区执行。真机另需验证锁屏较长时间后返回、生成中切换应用及自动恢复失败后的手动重试。

## 舞台语音输入

首次听写由 Activity 请求录音权限，通过系统 SpeechRecognizer 获取临时和最终文字。设备须安装支持所选语言的识别服务。切入后台、替换 WebView 或离开会话时释放识别器。SRSpeech 只处理当前可信管理主文档的请求。

WebView 子框架导航只接受组件来源的 /frame.html。静态正文外链在管理页显示目标，点击后由当前管理主文档请求 Android 打开 HTTP(S) 或 mailto 地址。普通 iframe 无原生外链或认证桥。
