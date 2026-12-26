# SR 原生 OTA 实施与验收清单

配套[技术方案](design.md)。所有复选框均表示待实施。首轮交付目标是同一 Next 产品线、相同 v7 数据格式的两次签名构建之间安全升级。阶段 A 可以独立验收，阶段 B 才开放数据库和发行语义变化。阶段 C 单独决策。

## 阶段 A　核心 OTA

- [ ] **A1　清点可升级的安装基线**
  对比实际发出的桌面安装包和 APK，登记 appId、签名主体、版本、架构、渠道、数据根和库版。区分旧应用、Next 测试和 Next 正式。确认用户可访问的分发地址、两个未占用的连续版本和用于故障演练的更高修复版本。验收时能对每种样本说明可直接更新、需手动安装基线或需单独导入的原因。
- [ ] **A2　固定更新索引和版本来源**，依赖 A1
  从构建读取应用身份、协议、发行摘要及库版本。定义签名负载、目标校验、序号、过期、撤回和安装前复核。用同一批合法和非法测试向量验证桌面、Android 及发布端，覆盖错架构、错产品线、过期、重放、缓存替换和错误公钥。v7 之外的变更不能通过首轮发布检查。
- [ ] **A3　打通内部发布流水线**，依赖 A2
  补 Mac ZIP 与分架构 YAML，核验 NSIS、签名身份、Android versionCode 和 APK 签名。用隔离测试地址演练草稿、正式文件回读、索引最后可见和撤回。失败 job、缺包、重复版本或更新文件摘要不匹配均不得切换索引。禁止测试凭据进入正式通道。
- [ ] **A4　实现宿主状态和服务停写协议**，依赖 A2
  统一候选 ID、状态、进度、取消、忙碌原因、关闭完成及首启握手。服务拒绝新写入后等待生成、文件发布和后台回调结束。覆盖多次点击、过期事件、页面断开后任务仍执行、退出超时、安装取消及重新启动。普通退出行为保持可用。
- [ ] **A5　实现 v7 原地保护和恢复入口**，依赖 A4
  将升级判断放在 compose 和应用写入前。先处理未完成的日志，再校验身份、独占、结构和空间。实现关闭态恢复点、受限启动、提交后开放写入及失败重试。无升级时不复制历史。验证外部手动覆盖、无标记存量库、磁盘满、恢复中再次退出、凭据不可用和错误身份。确认既有用户的样例初始化策略，使用新根初始化完成标记防止恢复被删世界或漏装半途失败的新根。
- [ ] **A6　桌面端接入签名安装**，依赖 A3、A4、A5
  实测 electron-updater 与精简打包方式、受控元数据输入和签名校验。主进程持有状态与权限，下载后等待用户确认。只有完成关服才安装。对 macOS 两种架构和 Windows x64 分别验证已安装版本、更新、签名错误、只读位置、关服失败和重启。检查不误开旧数据目录。
- [ ] **A7　Android 直发版接入系统安装**，依赖 A3、A4、A5
  下载到私有目录，核验包名、签名、ABI、SDK、versionCode 和摘要。处理授权设置返回、确认、拒绝、取消、低空间、后台被杀及回调丢失。核验 :runtime 的关闭与重连，避免重复启动 libnode。校验资源缓存，成功后再回收。至少在 arm64 真机完成一次签名覆盖，另测支持范围的最低和目标 API。
- [ ] **A8　设置页和原生错误入口**，依赖 A4，与 A6、A7 联调
  显示版本、变化、空间、稍后、取消和恢复提示。防止草稿及未提交编辑丢失。验证管理主框架能操作，Frame、插件和普通浏览器没有安装能力。服务启动失败时无需进入 Web 页也能重试或获取修复。核验中英日、窄屏、键盘和浅深主题。
- [ ] **A9　完成两代升级和撤回演练**，依赖 A1 至 A8
  先在基线建立真实历史，再升级到仅含安全界面变化的下一版。分别验证用户主动安装与绕过旧客户端的手动覆盖。故障版撤回后未安装者不可继续安装，已安装者能用更高修复包恢复。按下表保留分平台证据和未通过项。缺少真实签名安装证据的平台不开放正式通道。

## 阶段 B　未来版本和数据演进

- [ ] **B1　建立逐版本迁移与结构对照**，依赖 A5、A9
  由业务模块提供迁移步骤，组合根排序，存储层执行。使用测试库演练 7→8、7→9、缺步、重复、未来库、错误应用、异常关机和事务中磁盘满。校验迁移后和新建库的结构及业务读取结果。实际有变更才升级生产库版。未确认前 v6 只作拒绝样本。
- [ ] **B2　固化插件兼容和内容归属**，依赖 A9
  从宿主 API 单一来源判断兼容性，声明引擎版本。用通用宿主夹具验证内置同步、预装首次资格、GitHub 换源、停用、卸载、同 ID 冲突、私有数据和预设例外。非核心失败能单独呈现。平台不测试第三方插件自身行为。
- [ ] **B3　验证存档、世界和用户内容演进**，依赖 B2，有结构变化时依赖 B1
  对照旧卡、已改名同名卡、有存档的更新、用户删除、另存、主题和预设编辑。回放角色、开局、主线、Thread、历史快照和状态边界。兼容替换保留用户字段，不兼容版本仅另装并新建档。若要记录跨版本来源或删除意图，先评审字段、迁移和缺失信息处理。
- [ ] **B4　纳入持续发布验证**，依赖 B1 至 B3
  为每个支持升级的已发版本保留脱敏结构和业务夹具，检查源版本到目标的完整路径和恢复结果。测试外部安装直接跨版、受限启动后写入新存档再崩溃、并发启动和大库空间成本。更新构建、故障、存储和架构文档。每个版本注明支持范围和恢复方式。

## 阶段 C　按需求独立立项

- [ ] **C1　旧身份或 v6 及更早的数据导入**。先获取经授权的匿名样本，设计旧端导出和新端副本导入。解决历史卸载记录缺失、插件来源、协议转换和凭据重填。无法恢复的信息逐项告知。
- [ ] **C2　Google Play 渠道**。隔离构建和安装能力，改接 Play 应用内更新。核查签名连续性、插件交付边界，在测试轨道实测。该构建不得包含外部 APK 自更新入口。
- [ ] **C3　独立运行包试点**。先记录整包及差分下载量、安装时长、解压峰值和启动耗时。确认收益后再做双目录切换、壳兼容、启动失败回退和旧下载包淘汰。单独评审 Node 代码信任边界。没有运行包时整包流程仍能单独完成。

## 计划文件树

以下是实施时预计变更的入口，当前只交付两份计划文件。加号表示新增，波浪号表示修改，不计划删除文件。大括号列出同目录文件，Android 的 android/ 指 app/src/main/java/com/sillyrealms/android/。

```text
SillyRealms/
  ~ .github/workflows/{desktop,android}.yml       产物、签名校验与草稿
  + .github/workflows/update-index.yml            授权发布、回读、撤回和灰度
  + tools/release/{update-index,compatibility}.mjs 构建索引与兼容报告
  ~ tools/release/{bundle-runtime,verify}.mjs      嵌入构建身份并核验
  ~ tools/architecture/modules.mjs                新模块和允许依赖按需登记
  ~ packages/contracts/src/native.ts              管理页与服务控制消息
  ~ apps/desktop/package.json                     声明桌面更新依赖
  ~ pnpm-lock.yaml                                 锁定实际依赖版本
  ~ apps/desktop/scripts/{build,package}.mjs       更新目标、元数据、资源
  ~ apps/desktop/src/main.ts                      单实例、停服、安装和错误入口
  + apps/desktop/src/{updates.ts,preload.cjs}      受控更新适配器和统一预加载入口
  ~ apps/desktop/src/service.ts                   转发停写、关闭和试启动结果
  ~ apps/android/app/build.gradle.kts              渠道、版本和签名校验
  + apps/android/app/src/direct/AndroidManifest.xml 直发变体专用权限
  ~ apps/android/app/src/main/AndroidManifest.xml   仅声明各构建共用的组件
  ~ android/{MainActivity,RuntimeConnection}.kt    管理桥、错误页与重连
  ~ android/{RuntimeBundle,RuntimeService}.kt      资源验证、进程控制和启动确认
  + apps/android/app/src/direct/java/com/sillyrealms/android/Updates.kt
                                                   直发下载、验证和安装会话
  ~ apps/android/runtime/service.ts                嵌入服务控制协议
  ~ apps/server/src/main/{index,bootstrap,compose,embedded,close}.ts
                                                   接线、受限启动、关服和就绪
  + apps/server/src/main/upgrade.ts                升级步骤协调，不持有业务 SQL
  ~ apps/server/src/infra/sqlite/application.ts     身份、独占、新建和迁移分流
  + apps/server/src/infra/sqlite/migrate.ts         B1 事务和步骤校验
  + apps/server/src/infra/files/recovery.ts         日志、保护点与恢复
  ~ apps/server/src/platform/plugins/{index,manifest}.ts
                                                   插件来源、宿主 API 和兼容
  ~ apps/server/src/world-provider/index.ts         引擎版本和公开能力
  ~ apps/server/src/world/library/install.ts        出厂世界候选与安装边界
  ~ apps/server/src/world/sessions/replacement.ts   有新规则时扩展存档检查
  ~ apps/web/src/host/pages/settings/SettingsPage.tsx 设置入口
  + apps/web/src/host/pages/settings/Updates.tsx     状态、说明和操作
  + tests/fixtures/updates/                          版本样本、索引与签名向量
  + tests/native/updates.test.mjs                    适配器与进程演练
  + tests/release/{upgrade,migrations}.test.ts       跨版本和失败恢复
  + apps/android/app/src/androidTest/java/com/sillyrealms/android/UpdateTest.kt
                                                     设备端安装流程验证
  ~ docs/{architecture,recovery}.md                  责任划分、恢复顺序
  ~ docs/release/{cutover,matrix,limitations}.md      发行流程和分平台证据
  ~ docs/runtime/{plugins,world}.md                  兼容规则和用户数据边界
  ~ AGENTS.md、apps/server/AGENTS.md、apps/web/AGENTS.md
                                                     仅同步实施后长期有效的职责原则
```

具体改表时另列所属模块迁移文件。新依赖边必须补正反例。现有 `speech-preload.cjs` 继续承载语音能力，统一入口组合它。若增加 Android direct 变体，同步调整 Gradle、CI、设备测试和文档中的任务名、产物路径及可用性，禁止共享入口在其他变体引用不存在的实现。

## 证据和放行条件

| 验证对象 | 必须保留的证据 |
|---|---|
| 签名和渠道 | 每个目标记录旧新构建、签名身份校验结果、索引序号、撤回与修复包结果。未签名开发包仅用于流程测试 |
| 核心玩家路径 | 旧版建档、对话、Thread 及状态写入，新版重新打开并继续一轮。保留记录 ID、数量、脱敏摘要和旧档读取结果。无重复推理、工具执行或历史覆盖 |
| 用户选择 | 对比默认模型和密钥可用状态、预设指向、标签、主题、已删除世界、停用和卸载插件、私有数据、用户原件及媒体摘要。仅用测试凭据 |
| 恢复边界 | 在下载、停写、快照、迁移、文件改名、试启动、提交、恢复等阶段逐一杀进程或注入磁盘满。重开只能得到完整旧状态、完整新状态或明确的恢复界面。已提交新消息不得因自动恢复丢失 |
| 成本 | 分别记录小库和大媒体库的下载量、临时空间峰值、备份与迁移耗时、首次和二次启动耗时。确认普通启动没有新增全库文件复制 |
| 平台覆盖 | macOS arm64、macOS x64、Windows x64、Android arm64 模拟器与真机分别记录。区分本地、CI、正式签名、真实安装来源和设备结果 |

实施后在仓库根目录串行运行 `pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm test`、`pnpm smoke`、`pnpm test:stage`、`pnpm test:product`、`pnpm test:release`。依次准备 `pnpm desktop:build`、`pnpm android:assets`，再运行 `pnpm test:native`。隔离安装和真实签名验证参照[构建交付](../../docs/release/cutover.md)扩充，不能用脚本结果替代设备升级证据。所有演练只使用独立临时数据根和专用测试设备，不操作玩家数据。
