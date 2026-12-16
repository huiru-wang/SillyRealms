# Windows 与 macOS 桌面客户端

本机服务端使用「设置 → 网络」中的模型代理地址，例如本机代理的 `http://127.0.0.1:7897`。

当前工作区仅支持 SQLite v48，拒绝打开其他版本，不执行自动迁移。首次启动使用空目录。旧版工作区须用对应版本的程序打开；原有世界、会话和配置不会自动转入新工作区。可将符合 0.8 的世界卡包重新导入新目录，卡包不含会话进度。切换前完整保留旧目录及其凭据环境，恢复时使用匹配版本的程序和原目录。

桌面版随安装包交付 SR 的 Web 主站、隔离舞台、Node 服务端、Pi 模型目录和清单中的内置世界。玩家安装后打开 SillyRealms，在模型页面配置自己的供应商和密钥，再进入世界创建会话。世界 ZIP 使用世界库的导入和导出按钮。

| 平台 | 安装文件 | 桌面存档 |
|---|---|---|
| Windows x64 | SillyRealms 安装器 EXE | `%LOCALAPPDATA%\SillyRealms\data\` |
| macOS Apple Silicon | arm64 DMG，拖到“应用程序” | `~/Library/Application Support/SillyRealms/data/` |
| macOS Intel | x64 DMG，拖到“应用程序” | 同上 |

“文件 → 打开数据目录”可定位 SQLite 与世界资源。完全退出程序后备份整个目录。Windows 密钥密文受当前用户 DPAPI 保护，macOS 密钥存于钥匙串。换机器或账户后需重新配置凭据。桌面与源码版分别保存世界、设置、模型和会话，源码开发的 `SERVER_DATA_ROOT` 只影响源码入口。

桌面端在插件页导入本地 ZIP，安装到上述数据目录的 `plugins/<publisher>/<name>/`。安装完成即可配置和启用。

Windows 关最后一个窗口即退出。macOS 可通过 Dock 重开窗口，使用 ⌘Q 完全退出。退出会等待 Server 结算运行中的会话。手动覆盖安装新版保留桌面工作区，升级前可以备份；已有数据库须符合该版本的 Server 格式。启动报错时对照提示中的实际目录核对存档和权限。桌面监听本机 45760、45761，端口冲突时先退出占用程序再重试。

桌面侧栏在 macOS 使用系统 Sidebar 材质，在 Windows 11 22H2 及以上使用 Acrylic。材质随侧栏宽度展开或收起，右侧正文和标题栏内容区使用实色画布。较早版本的 Windows 和启用了减少透明度的系统使用实色侧栏。

## 从仓库构建

在仓库根目录使用项目指定的 Node 与 pnpm 安装依赖。桌面构建和运行命令如下。

```sh
pnpm install --frozen-lockfile
pnpm desktop:dev
```

| 命令 | 产物或作用 |
|---|---|
| `pnpm desktop:build` | 调用现有 Web build 并编译桌面入口，从锁文件安装独立的 Server 生产依赖，按清单装入世界和组件，写入 apps/desktop/build |
| `pnpm desktop:dev` | 重新构建后以桌面模式启动，使用真实桌面工作区 |
| `pnpm test:desktop` | 验证路径、窗口文档、请求授权与凭据处理 |
| `pnpm --filter @sillyrealms/desktop probe` | 构建后用实际 Electron UtilityProcess 验证 Server 模块加载、SQLite、Pi 模型和资源，不监听端口；可传入安装包解开后的 sr 目录 |
| `pnpm desktop:package win32 x64` | 生成用户级 NSIS 安装器 |
| `pnpm desktop:package darwin arm64` 或 `pnpm desktop:package darwin x64` | 生成对应架构的 DMG |

安装包位于 `apps/desktop/dist/`。默认是内部构建，macOS 使用 ad-hoc 签名。公开发行使用 Developer ID 签名和公证，Windows 使用 Authenticode 签名。内部包没有公开发行者身份。

## 发布与维护

桌面版本取自 `apps/desktop/package.json`。Desktop 工作流在 PR 上验证 Windows x64、macOS arm64 和 macOS x64。进入 Actions → Desktop → Run workflow 可生成内测安装包，在该次运行的 Artifacts 下载。

正式发行前，在仓库的 Actions Secrets 中配置 macOS 的 MAC_CSC_LINK、MAC_CSC_PASSWORD、APPLE_ID、APPLE_TEAM_ID、APPLE_APP_SPECIFIC_PASSWORD，以及 Windows 的 WIN_CSC_LINK、WIN_CSC_PASSWORD。当前配置适用于构建机能够使用的签名证书；采用 Windows 云签名时需要接入相应服务。

在已验收的提交上推送与桌面版本完全匹配的标签，例如 `v0.1.0`。三个目标均完成签名及校验后，工作流汇集本次运行中的两个 DMG 和一个 EXE，在 Releases 中创建 `SillyRealms 0.1.0` 草稿。重跑同一提交的失败任务可补齐草稿附件；已公开版本保留原附件。核对更新说明、安装包和使用体验后，由维护者公开草稿。

发布前在各目标架构的普通用户账户安装，验证配置真实模型、世界预览、正式舞台、流式叙事与停止、ZIP 导入导出以及覆盖安装后重开同一会话。运行时探针验证模块和资源加载，真实模型调用需单独记录。门槛和度量见[实施任务](../../plan/Electron桌面端实施任务.md)。

Web 管理页和舞台继续通过同一套 HTTP/SSE、SDK 与 React 源码迭代。桌面持有独立回环来源、窗口身份、系统凭据与进程生命周期。新的业务路由交给 Server；舞台静态入口和 CSP 规则由 Web 与桌面的静态服务共同使用。

## 舞台语音输入

macOS 通过系统 Speech 和 AVFoundation 识别，首次使用需要麦克风与语音识别许可。Windows 使用 .NET Framework 的 System.Speech 和已安装的相应语言识别器。桌面构建分别使用 Xcode 命令行工具或 .NET Framework 4.8 targeting pack 编译随包的识别程序。主进程把每次听写绑定到当前管理主文档，舞台和作者预览继续沿用原有媒体权限限制。

管理主文档可携带运行凭据访问 SR API。子框架导航仅接受隔离来源的 /frame.html。静态文档外链先由管理页展示，HTTP(S) 目标仍由 Electron 的系统浏览器确认流程处理。
