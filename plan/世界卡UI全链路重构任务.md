# 世界卡 UI 全链路重构任务

2026-12-15 · [方案与计划文件树](世界卡UI全链路重构方案.md) · 尚未实施。以下编号用于跟踪依赖，所有破坏性改动同版交付，任何中间步骤均不发布双格式服务。

## A. 契约、数据库与领域

- [ ] **T01 固定世界 UI 契约与测试样本。** 在 SDK 现有 `stage-ui` 导出 `WorldUI`，用类型和精确键测试对齐 Server `worldUI`。复用现有卡片、ZIP 和服务夹具，生成四字段齐全的包。加入无 UI、空对象、空数组、纯规则、仅预览样本。验证世界拒绝 `settings`，插件拒绝 `stage_main`，当前 0.8 合法包仍通过。
- [ ] **T02 切换 SQLite 定义与版本。** 依赖 T01。修改 `schema.ts` 和 `workspace.ts`，按方案新建 SRV2/v47。用 `PRAGMA table_xinfo(worlds)` 精确比对 19 列、四旧列不存在及 `ui_json` 类型与可空性。测试 SQL NULL、合法对象、坏 JSON、文本 null、数组与各标量。建库重开后检查 `integrity_check` 和 `foreign_key_check`。在临时目录用旧版本、错误标识、错误结构和占用目录分别验证拒绝阶段。文件头拒绝时断言字节未变、未新建 WAL/SHM。
- [ ] **T03 收口领域模型与卡片转换。** 依赖 T01。替换 `WorldContent`、派生创建和补丁类型、字段白名单、初始值、可空文本处理及 parser 两个方向。精确断言缺省、空对象、空数组、局部和完整 UI 往返。覆盖卡根误放 `ui`、旧顶层声明、`stage_extensions`、旧消息包装、混写、null 成员、内联源码、未知字段和错误卡版本。内部创建与更新同时拒绝旧键。
- [ ] **T04 统一落库、回读和错误。** 依赖 T02、T03。替换行类型、列绑定、序列化、读取和服务映射。创建、内部更新、覆盖均写最终校验值。以带首尾空格的有效规则 ID 验证入库与导出一致。测试全量替换、清除、补丁省略和悬空展示引用整体失败。删除 `storedCharacters` 的旧排序转换，测试旧键读写均拒绝、`load.order` 正常。替换上下文和会话测试夹具。
- [ ] **T05 验证损坏记录与轻量读。** 依赖 T04。测试库注入坏文本、插件字段、错误引用、重复 ID 和非法规则。完整读、详情、舞台、源码声明读取和导出报错，包含对应字段路径，不静默清空。摘要列表不选取或解码 UI，原件与独立资产仍可下载。管理更新、标签和状态写入前后对比 `ui_json` 原值。记录接近上限样本的重复读取耗时与查询次数，检查完整读未执行作者模板编译或文件 I/O。

## B. 安装、替换与公开接口

- [ ] **T06 验证所有安装入口。** 依赖 T04。覆盖内置初始化与重启、JSON 文本规则、ZIP 组件、首次手工导入、重复提示、过期令牌和复制。核对目标 ID、来源、默认预设、标签及初始状态。JSON 引用包内文件、非法路径、缺文件、错误编码、超限、非法正则、三处展示引用错误均需拒绝，验证失败不留记录或已发布目录。
- [ ] **T07 保证覆盖与内容标识一致。** 依赖 T06。覆盖手工同 ID 同版、同名异 ID、远程升降级、删除同 ID 重装、内部 UI 更新。依次测试完整 UI → 纯规则 → 缺省 → 空对象。验证旧声明全部退出、现场状态和本地管理值保留，远程同版仍拒绝。注入来源变化、哈希变化、会话角色不匹配、修订冲突、文件失败、数据库失败，核对旧文件、旧行、标识和事件。成功覆盖才向各关联会话发一次 `world.updated`。
- [ ] **T08 统一详情、会话与源码读取。** 依赖 T04。四个详情出口及 `include=stage` 使用必有可空 `ui`。精确断言没有四个旧同级键。普通会话与摘要不含 UI，舞台不泄露私有字段，管理 PATCH 拒绝 UI。源码从 `ui.components` 定位，接口仍返回 `items/errors/contentKey`，前后用轻量文件身份和读代次复核。测试单组件文件损坏不阻塞其他组件、跨覆盖读取失败。
- [ ] **T09 闭合导出与离线工具。** 依赖 T06 至 T08。比对校验结果、数据库、重启读取、HTTP、解压的导出卡和二次导入。所有声明深相等，包括同一组件不同插槽、规则顺序和可选键。验证原件字节与导出分流、复制品来源链接处理、管理修改不污染原件、临时文件清理。通过目录检查、打包、发行测试和内置 ZIP 检查，不向外发布。

## C. Web、渲染与交付

- [ ] **T10 改造 Web 读取。** 依赖 T01、T08。详情和舞台 DTO 共用 `WorldUI`，在方案文件树列出的所有结果入口执行同一形状检查。测试合法 null、空对象、缺键、四个旧键、混写、非法嵌套及过期响应。错误不得进入已保存状态、预览缓存或舞台编译。更新版本应用和 Session 客户端夹具。
- [ ] **T11 改造预览、舞台与插件组合。** 依赖 T07、T10。按 `ui` 派生编译入口、错误路径、预览标识和挂载。测试仅预览时会话不取世界源码、纯规则仍渲染、主舞台缺省与显式失败、同组件多次挂载、规则深拷贝、插件顺序及合计 100 条上限、救援进入和退出。验证同版只改规则、只改 TSX、清空 UI、旧请求晚到、管理改名和同 ID 重装的缓存行为。
- [ ] **T12 更新契约文档并清查残留。** 依赖 T05、T09、T11。按方案第 6 节更新设计、卡片参考、HTTP、源码、桌面和 Android 文档。修正源码接口遗漏的 `contentKey` 及暗示可内联的表述，写明旧工作区拒绝与恢复方法。执行下方检索并检查全部命中，正向用例不能沿用旧字段。历史方案不作为有效接口依据。
- [ ] **T13 完成集成验证与交付记录。** 依赖 T12。在隔离目录执行下方检查。用两个内置包和完整测试包走预览、建会话、舞台显示、覆盖后刷新、导出与重新导入。记录源码、桌面及 Android 各端的新建、重开、拒旧和恢复演练结果，标明构建、模拟器、真机的实际覆盖情况。同步核对部署的主站与隔离舞台产物版本。

## 检查命令与判定

在仓库根目录运行。只在临时库和独立测试工作区演练，禁止指向现有 `data/database.sqlite`。下面的 `world:check` 只读取随仓库提供的发行包。浏览器测试前，先启动隔离的 Web 与 Server，准备带组件预览的世界、预设、测试模型配置和会话，显式设置 `WEB_URL` 指向测试站点。Android 宿主机检查前释放对应回环端口。

```sh
rg -n 'message_render_json|stage_extensions_json|stage_component|stageComponent|stageExtensions|messageRender|storedCharacters' apps packages scripts docs
rg -n 'components|message_render|stage_extensions|stage_main|stage_slots|message_rules' apps/server/src/domains/worlds apps/web/src/features/worlds apps/web/src/features/sessions scripts
pnpm typecheck
pnpm lint
pnpm test
pnpm world:check 'data/initial/worlds/小饭馆-SR-1.0.21.zip'
pnpm world:check 'data/initial/worlds/教妹妹开车-1.0.3.zip'
pnpm build
pnpm test:browser
pnpm desktop:build
pnpm --filter @sillyrealms/desktop probe
pnpm android:assets
node --experimental-strip-types apps/android/scripts/verify-runtime.mjs
```

- `pnpm test` 已包含脚本、Server、Web、世界卡与桌面测试。定位问题时可单跑 `pnpm --filter @sillyrealms/server test`、`pnpm test:web` 和 `pnpm test:world-cards`。浏览器另检实际预览、插槽、消息替换、救援和缓存行为。
- 检索允许负例和明确拒绝旧字段的检查。人工区分 `ui.components`、`/components`、物理目录、插件和编译结果，确认无旧世界声明读取或写入。不同版本的包名以实施时初始清单为准。
- 交付记录包含基准提交、DDL 差异、各响应样本、往返对照、失败注入结果、缓存与性能观察、命令及结果、未验证环境和恢复条件。任何旧字段仍被接受、声明丢失或旧库被改写均阻止发布。

**授权边界**  本清单止于代码实施后的隔离验收。真实环境备份切换、清库、部署、外部发布均需独立授权。无需对历史库执行任何迁移脚本。
