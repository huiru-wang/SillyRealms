# 世界卡 UI 全链路重构方案

2026-12-15 · 调研基线 `e25a09b` · 实施基线 `60d7c3a` · 已实施，未部署 · [实施任务与验收](世界卡UI全链路重构任务.md)

## 1. 目标与结论

世界卡 0.8 已定义唯一入口 `data.ui`。让同一个经过校验的对象从导入贯穿领域、SQLite、详情、会话舞台和导出。**数据库四列收为一列 `worlds.ui_json`，领域与两种 HTTP 投影只提供 `ui`。** 到 Web 真正编译、挂载时才派生入口列表、执行模块和匹配规则。旧卡字段、旧库、旧响应均直接拒绝，包括新旧字段混用。一次合并、同版发布，不设过渡期。

这里的根指世界数据对象。卡文件仍是 `{spec_version, data: {…, ui}}`，不会在 `spec_version` 旁新增 `ui`。保持卡版本 0.8 和 HTTP 路径 `/api/v1`，明确本次响应结构有破坏性变更。沿用 SRV2，数据库从源码 v46 升至 v47，使用新工作区，旧目录留给匹配版本的程序。

| 维度 | 判定 | 决策及影响 |
| --- | --- | --- |
| 数据库 | 涉及 | 修改新建表定义和准入版本，四列删除，一列新增，不迁移历史行。 |
| 架构 | 涉及 | SDK 描述声明形状，Server 负责语义校验，worlds 仓储负责存储，Web 负责编译与挂载。远程更新归属 worlds，保留执行隔离。 |
| 接口 | 涉及 | 世界详情、导入成功、管理保存成功、应用版本成功和会话舞台同时改用新响应。自建客户端也须同步更新。 |
| 依赖 | 不涉及 | 复用 SDK 现有子路径、Server Zod、Node SQLite、现有编译器与测试工具。 |
| 安全 | 涉及 | 保持声明与可执行源码分离、文件校验、会话鉴权、frame 隔离和最小投影。禁止从损坏记录恢复执行旧声明。 |
| 兼容策略 | 涉及 | 无双读、双写、别名、旧格式转译、按版本分支、自动迁移或静默重置。 |

## 2. 实施前的基线（e25a09b）

| 位置 | 原有行为及影响 |
| --- | --- |
| [SDK](../packages/sr-sdk/src/stage-ui.ts)、[共享校验](../apps/server/src/shared/stage-ui.ts)、[卡片校验](../apps/server/src/domains/worlds/validation.ts) | `PackageUI` 有三个公共成员。Server 世界 schema 另允许 `stage_main`，插件另允许 `settings`。世界、角色、开局展示引用在整卡层检查。 |
| [parser.ts](../apps/server/src/domains/worlds/parser.ts) | `cardToWorld` 拆为四个领域字段，为消息规则另包一层 `{rules}`。`worldToCard` 逐项重建，空对象因此丢失。 |
| [types.ts](../apps/server/src/domains/worlds/types.ts)、[service.ts](../apps/server/src/domains/worlds/service.ts)、[repository.ts](../apps/server/src/domains/worlds/repository.ts) | 字段白名单、默认值、双向映射、SQL 绑定、解码和源码加载都沿用拆分结构。创建、内部更新和覆盖会校验卡片，但没有一致地取用校验后的 UI。 |
| [routes.ts](../apps/server/src/domains/worlds/routes.ts)、[projection.ts](../apps/server/src/domains/worlds/projection.ts)、[会话组合查询](../apps/server/src/module/session-detail/index.ts) | 四个世界详情出口共用 `detail()`。会话另经 `projectStage`，只改详情会让同一世界出现两套模型。 |
| [Web 舞台](../apps/web/src/features/worlds/stage-world.ts)、[会话读取](../apps/web/src/features/sessions/client.ts)、[预览](../apps/web/src/features/worlds/preview-cache.ts) | 会话检查旧键，舞台两次读取规则并做类型断言，预览标识和编译报错路径读取旧组件字段。沿用旧读取会拒绝新响应，或漏挂组件和规则。 |
| [设计说明](../docs/design/world-components.md)、[HTTP 文档](../docs/runtime/server-http.md)、[作者规范](../docs/reference/world-card.md) | 设计和 HTTP 文档仍描述扁平结构。作者规范已经是 0.8，无需让作者重写合规卡。 |

**只读核验与内存复现**

- 使用 `docs/world-card.json` 构造样例，实际调用当前 parser 和内存库服务。输入 `ui: {}` 导出后字段消失。内部更新传入规则 ID `"  x  "`，回读仍带空格，导出为 `"x"`，且本次更新未改变 `contentKey`。正常包导入已经先过 schema，后两项特指内部定义更新，管理 PATCH 不开放该能力。
- 读取两个内置 ZIP 的清单，均为 0.8。小饭馆 1.0.21 使用 3 个组件和插槽，教妹妹开车 1.0.3 使用 11 个组件和主舞台。两者均未覆盖消息规则，需另造四项齐全的测试包。
- [源码](../apps/server/src/infrastructure/database/workspace.ts) 要求 SRV2/v46。本机 `data/database.sqlite` 以只读方式检查为 v45，含 3 个世界、1 个会话。它已不符合当前源码准入条件。没有用服务启动该目录。另有[待确认的旧基线提案](数据库新基线与重建方案.md)基于 v43，提议 SRV3/v1 并保留四列，与当前源码及本目标均有差异。本方案不采纳其整库重排或清库步骤。若另行推进该提案，必须先按最新 DDL 重新盘点并替换其中的世界表定义。

## 3. 唯一数据契约

| 卡文件及导出 | 领域、详情、舞台 | `ui_json` 内部 | 删除的领域字段和物理列 |
| --- | --- | --- | --- |
| `data.ui.components` | `ui.components` | `components`，有序的 `{id,path}[]` | `components` / `components` |
| `data.ui.stage_main` | `ui.stage_main` | `stage_main`，本卡组件 ID | `stageComponent` / `stage_component` |
| `data.ui.stage_slots` | `ui.stage_slots` | `stage_slots`，有序的 `{id,slot,component}[]` | `stageExtensions` / `stage_extensions_json` |
| `data.ui.message_rules` | `ui.message_rules` | `message_rules`，有序的 `MessageRule[]` | `messageRender.rules` / `message_render_json` |

在现有 `@sillyrealms/sdk/stage-ui` 导出 `type WorldUI = PackageUI & { stage_main?: string }`。Server 保留 `worldUI` 为唯一运行时声明校验器，增加 schema 输出与 SDK 的双向类型检查和键集合测试，防止可选字段悄然分叉。插件保持 `PackageUI & { settings?: string }`。从 `WorldContent.ui: WorldUI | null` 派生创建、变更和详情，仓储行用 `WorldContent['ui']`，Web 详情与舞台共用 SDK 类型。外部输入可先按 `unknown` 接收，校验后使用确定类型，删除 UI 的宽泛 JSON 类型和强制断言。

| 输入情形 | 存储、响应与导出要求 |
| --- | --- |
| 卡片省略 `data.ui` | 存 SQL NULL，完整领域对象、详情及舞台都显式给出 `ui: null`，导出省略 `data.ui`。 |
| `{}`、空数组、局部声明 | 保持键存在性、空数组和顺序，未声明的成员不补齐。以 schema 输出深相等为准，不承诺原始 JSON 排版或对象键序。 |
| 内部 `WorldPatch` | 省略或 `undefined` 保持原值，显式 `null` 清除，对象整块替换。用合并后的完整世界校验，清除后仍被展示引用则拒绝整次写入。 |
| 安装新包或覆盖 | 包是完整定义，省略 UI 即清空旧 UI。不得将旧组件、插槽、规则按 ID 或下标合入新包。 |
| 卡片显式 `ui:null`、数组、成员为 null、额外键、旧键或混写 | 拒绝。领域/API 的显式空值仅用于表达卡片缺省。响应缺 `ui` 也视为错误，防止把旧响应当作官方舞台。 |

保留 `presentation` 的三个归属位置，世界在 `presentation_json`，角色和开局在各自数组。它们只引用组件 ID。`resources`、`extensions`、封面马赛克、状态定义和状态值独立。禁止把 TSX、npm bundle、插件实例、编译产物、运行错误或平台补出的默认舞台写入 `ui_json`。将整张世界卡塞入一个 JSON 会牵连摘要筛选、外键、版本源和本机管理字段，超出本次改造范围。

## 4. 数据库与读写约束

在 [WORLDS_SQL](../apps/server/src/infrastructure/database/schema.ts) 原 `message_render_json` 位置加入下列定义，直接删除四个旧列的声明。保留其他列的相对顺序、外键、索引、默认值与现有事务。无 UI 查询条件，不增生成列、视图或 JSON 索引。

```sql
ui_json TEXT CHECK (
  ui_json IS NULL OR (json_valid(ui_json) AND json_type(ui_json) = 'object')
)
```

用当前完整 `SCHEMA_SQL` 在两个内存库对照试建，候选结构使 `worlds` 从 22 列变为 19 列，完整性检查为 `ok`，无外键违规。SQL NULL、空对象与含空数组的对象可写，文本 `null`、数组、标量和坏 JSON 被拒绝。含 `settings` 的对象仍能过 SQL，说明语义检查必须留在世界域。以上为实施前的建表实验，实施后的验证见任务清单。

1. **收口写入。** `cardToWorld` 直接取 `data.ui ?? null`，`worldToCard` 仅当 `world.ui !== null` 时传回整体。保留整卡校验。删除四项白名单、默认值、文本处理和规则包装。在 `create/update/applyPreparedReplacement` 共用现有整卡校验路径，明确用返回的 `data.ui ?? null` 覆盖待写 UI。不要将整张卡回灌到领域而重置本机字段或运行状态。
2. **仓储只编解码一次。** 统一改 `WorldContentRow/contentColumns/contentValues/get` 和 `toContentRow/toWorld`。非空用 `encodeJson(value, 'object')`，空用 SQL NULL。新增、更新、带修订号的替换共享列绑定。完整读取时先区分 SQL NULL，再解析非空文本并复用 `worldUI`，拒绝 JSON 字面量 null、坏结构和非规范化旧值。坏记录报 `INVALID_WORLD_CARD` 并带 `$.data.ui` 路径，不记录源码或整段 JSON，不回写修复，不回读原件。
3. **引用校验分层。** 复用现有组件 ID、路径、唯一性、数量上限、插槽枚举、角色范围、正则和 replacement 校验。抽取并复用世界、角色、开局的展示引用检查，写入、完整读取和导出均检查悬空引用，错误保留原展示路径。完整读取避免重跑整卡 EJS 编译、文件扫描及全量资源下载。原仓储会把旧角色顶层 `order` 改为 `load.order`。一并移除 `storedCharacters` 的此项转换，旧键明确报错，当前 `load.order` 原样保留。同步替换现有正向兼容测试和作者文档。其他领域的历史行为不在范围内。
4. **保护轻量读取。** `listPage/listSummaries`、名称与冲突候选、发行来源清单、文件身份、独立状态访问继续走窄查询。完整 `get/require/list` 及依赖完整世界的会话、状态、上下文读取严格失败。对损坏 UI 仍能取摘要、下载原件或读取独立资产，不能因损坏而误装官方舞台。对接近上限的规则集测量重复读取开销，尤其是 `getComponents` 路由的多次完整读取。前后修订号检查改用已有 `requireFileIdentity`，保留读代次保护，避免反复解析同一 UI。

## 5. 全链路实施边界

```mermaid
flowchart TD
  A["目录检查、打包与发行"] --> B["0.8 整卡与资产校验"]
  C["内置安装、JSON 或 ZIP 导入、远程更新"] --> B
  B --> D["cardToWorld 保留 data.ui"]
  D --> E["新建、复制、覆盖"]
  F["内部定义更新"] --> G["校验最终定义并取规范化 ui"]
  E --> G
  G --> H[("worlds.ui_json")]
  H --> I["完整读取与校验 World.ui"]
  I --> J["详情 item.ui"]
  I --> K["会话 stage.world.ui"]
  I --> L["按 ui.components 读取包内 TSX"]
  I --> M["worldToCard 与资产检查"]
  M --> N["导出 ZIP 的 data.ui"]
  J --> O["展示预览"]
  K --> P["舞台、插槽与消息渲染"]
  L --> O
  L --> P
  Q["插件目录"] --> P
```

### 5.1 作者工具、安装与覆盖

远程更新移入 `domains/worlds/updates/`，由 `worlds/index.ts` 对外公开，删除原独立领域。版本目录、下载与来源复核留在更新子模块。手工覆盖与远程应用共用 `operations/replace-world.ts`，统一写锁、锁内复核、会话检查、替换、暂存释放和提交后通知。服务及仓储不依赖更新流程。

| 链路 | 实施与不变量 |
| --- | --- |
| `world:check / world:pack / world:release` | `authoring.ts`、`archive.ts` 和 `assets.ts` 已读取新卡。目录、JSON、ZIP 和发行前校验共用 schema。保留 `inspection.components` 作为已解析源码集合。打包后再读清单验证 UI，无需重发两个合规内置包。 |
| 初始化、首次导入、复制 | `createInstallInitialWorld` 与手工导入均经 `prepareImport → readImportPackage → cardToWorld → publishNewWorld → create`。保留清单 ID、默认预设、初始全局状态、标签、重复安装跳过、冲突令牌、复制新 ID 和来源追踪。无组件的纯文本规则可由 JSON 导入，包内路径要求 ZIP。 |
| 手动同 ID、同名异 ID、同版本覆盖 | `manual-world-import.ts` 保留候选和令牌复查。调用 `applyPreparedReplacement` 整块替换 UI，保留目标 ID、本机名称、标签、默认预设、马赛克设置、状态与会话。来源变动继续按现有规则处理索引和在途请求。 |
| 远程升级与降级 | `worlds/updates/apply.ts` 保持下载、版本、来源、摘要与锁内复核，拒绝原版本，复用相同替换入口。更新目录查询、刷新和版本摘要不新增 UI。保留 `assertWorldReplacementCompatible` 检查存活角色和状态根，这是保护已有会话的数据约束。 |
| 失败、删除及重装 | 继续在事务外暂存和检查文件，在文件写锁内完成复核与短同步事务。修订号不匹配、文件切换或 SQL 失败按既有补偿恢复旧文件和记录，补偿失败保留恢复材料。失败不换标识、不发事件。删除后同 ID 重装必须使用新标识。 |
| 普通导出与原件 | `buildExport → worldToCard → buildWorldPackage` 从当前定义生成 `world.json`，复核资产、读代次与修订，复制品按原规则移除错误来源链接。导出不带状态快照、本机预设、修订号或编译结果。`/original` 始终返回当前安装版保存的原始字节，管理修改不重写原件。 |

保留 ZIP 路径、重名、大小、CRC、符号链接、UTF-8 和静态资源引用检查。组件只通过 `sr-asset://components/…tsx` 定位，单文件 1 MiB、总计 2 MiB。导入时缺文件拒绝整包。安装后个别文件损坏仍按组件报告，不读内联源码。导入和创建会话不执行作者代码，不要求插件提前安装。

### 5.2 HTTP 与消费方

以下路径省略 `/api/v1`。详情和舞台复用同一份已校验声明，独立限制各自外层字段。对声明键集合做精确断言，将来新增可见字段时同时审查投影。

| 请求 | 成功响应和限制 |
| --- | --- |
| `GET /worlds/:id`、`POST /worlds/import`、`PATCH /worlds/:id`、`POST /worlds/:id/apply-version` | 都从 `data.item.ui` 读取。保留 `contentKey`、版本摘要和修订保护，不暴露运行状态。管理 PATCH 输入仍仅限名称、标签、马赛克、默认预设和必需的 `expectedRevision`，拒绝写 UI。导入冲突 409 仍返回候选。 |
| `GET /sessions/:id?include=stage` | `data.stage.world` 只允许 `id,contentKey,version,specVersion,ui,info`。保持会话访问校验、部署信息和 `no-store`。角色与资源仅摘要，不透传整卡、prompt、状态、源码或本机配置。 |
| 普通会话、世界分页、标签、候选、版本视图 | 不新增 UI 或源码。旧 `/worlds/:id/stage` 保持不可用。上下文和状态只消费本来需要的字段，校验 UI 后不把规则与源码拼入模型输入或会话历史。 |
| `GET /worlds/:id/ui/component-sources` | 读取 `world.ui?.components ?? []`，维持 `data: {contentKey,items:[{id,component}],errors}`。这里的 `component` 是源码字符串。无声明返回空集合。保留独立错误、读代次和修订检查，不把源码并入详情。原 `GET /worlds/:id/components` 返回 404，不设别名。 |

### 5.3 Web、插件和缓存

- **响应入口。** 在 `features/worlds/api/worlds.ts` 集中处理世界 UI 响应检查。首屏、二次刷新、管理保存和重载、导入、应用版本、预览冲突重取、会话加载共用。检查自有键 `ui`、可空对象、四项成员和所消费的嵌套结构，拒绝旧顶层字段、混写、非法包装和错误类型。无效响应进入现有 `INVALID_RESPONSE` 错误路径，不写入详情状态、不复用旧编译结果。前端只做传输形状检查，正则合法性、路径及作者规则由 Server 负责。保留取消和过期响应保护。
- **展示预览。** 世界、角色、开局依据各自 `presentation` 选择预览入口。预览身份沿用世界 ID、内容标识、发行版本及 `ui.components`，编译错误映射按该数组找路径。保留页面内源码请求共享、预览池释放、失败重试和编译器按源码与入口复用。只修改管理字段不重新加载源码。
- **舞台编译。** 从 `ui.stage_main`、`ui.stage_slots[].component`、组件型 `ui.message_rules[].replacement.component` 一次派生入口。可按首次出现顺序去重入口，禁止对挂载或规则去重。没有入口不请求世界源码，纯 Markdown/HTML 规则照常生效。只有未声明主舞台时才自然选官方舞台，显式主舞台失败走现有错误处置。救援模式使用官方舞台并停用自定义组件、插槽、规则与插件。
- **消费边界。** 规则按原顺序深拷贝，世界插槽先于插件，插件按现有包 ID 顺序和命名空间装配，消息规则总计上限 100，保留插件目录失效、npm 与隔离逻辑。继续使用编译结果的 `main/rules/modules/extensions` 和 SDK 的运行时组件表，它们有模块或挂载语义。不得再定义可接收扁平声明的第二套世界类型。保留 `WorldInfo` 的最小公开结构。
- **内容标识。** 原先 `contentKey` 首装可共用进程初始值，覆盖成功才分配新值，删除会清除映射。在成功新建、覆盖及内部 UI 定义变更后统一分配新值，解决同 ID 重装和同版本规则变化。内部更新至少覆盖显式修改或清除 UI 的写入。管理更新、标签变更、状态写入及失败操作不变。保留 `revision` 管并发、读代次管跨替换读取、`contentKey` 管渲染缓存的分工。
- **并发验收。** 旧源码响应与新标识不符时拒收；同 ID、同版本、仅规则改变也必须使舞台上次的 `main/rules` 失效。手工覆盖和远程应用继续在提交后向关联会话发送 `world.updated`，由 `SessionPage` 重新获取舞台。内部 `update` 当前没有对外编辑入口，不新增公开写接口或事件通道。已打开详情页沿用现有刷新时机，标识只保证取得新响应后失效，不承诺跨客户端实时推送。

## 6. 计划文件树

以下记录实施改动和需要核验的关联文件。

```text
packages/sr-sdk/src/
  stage-ui.ts                                      修改  WorldUI 类型
apps/server/
  AGENTS.md, eslint.config.mjs                     修改  领域入口与流程子模块约束
apps/server/src/
  app/usecases.ts, testing/architecture.test.ts    修改  组合根和边界检查
  domains/world-updates/                           删除  原实现和测试迁入 worlds/updates/
  infrastructure/database/
    schema.ts, workspace.ts                        修改  直接建新表和版本准入
    connection.test.ts                             修改  列集合、约束、重开、拒旧
    connection.ts                                  核验  文件标识与结构比对
  shared/{stage-ui,message-render}.ts              核验  声明与规则校验来源
  domains/worlds/
    index.ts                                      修改  统一对外公开
    updates/                                      迁入  版本源、下载、检查、应用与测试
    operations/replace-world.ts                    新增  统一覆盖入口与事件发布
    operations/manual-world-import.ts              修改  手工复核后复用覆盖入口
    types.ts, parser.ts                            修改  领域键、白名单、卡片双向转换
    validation.ts                                  修改  存储解析、复用引用检查及类型核对
    repository.ts, service.ts                      修改  单列、去旧读转换、写入规范值、内容标识
    routes.ts, projection.ts                       修改  详情、源码读保护、会话投影
    assets.ts, archive.ts, authoring.ts, files.ts   核验  文件、资产、原件与离线工具
    operations/{import-world,export-world,delete-world}.ts
                                                   核验  安装、复制、覆盖、导出和删除
    update-validation.ts                           核验  已有角色与状态保护
    {parser,service,management,routes}.test.ts      修改  往返、拒旧、摘要和接口
    update-routes.test.ts                          修改  版本响应
    updates.test.ts                                核验  手工替换与失败补偿
    operations/{import-world,export-world}.test.ts  修改  真实包导入导出
  domains/initialize/index.test.ts                 修改  内置卡安装及重启
  domains/context/stages/activation/index.test.ts   修改  World 夹具
  domains/sessions/operations/create.test.ts        修改  创建会话无需读取组件
  domains/sessions/state-routes.test.ts             修改  普通会话与舞台精确投影
  module/session-detail/index.ts                    核验  鉴权后的组合查询
apps/web/src/data.ts                               修改  资源读取支持统一详情校验
apps/web/src/features/
  worlds/api/worlds.ts                             修改  DTO 与统一响应检查
  worlds/{WorldDetailPage,WorldLibraryPage,WorldForms,WorldComponentCache}.tsx
                                                   修改  首读、重读、导入与保存校验
  worlds/versions.ts                               修改  应用版本结果校验
  worlds/{stage-world,compile-world-components,preview-cache}.ts
                                                   修改  入口、挂载、路径和预览缓存
  worlds/{stage-package,preview-compilation-cache}.ts
                                                   核验  插件合并和源码复用
  sessions/client.ts                               修改  会话入口
  sessions/SessionPage.tsx                         核验  更新事件与救援切换
apps/web/tests/
  ui/browser.mjs                                   修改  现行配置控件与上下文条目交互断言
  {stage-world,session-events,preview-cache,world-versions,worlds}.test.mjs
                                                   修改  新响应、错误、缓存与渲染
  {stage-package,plugin-message-rules}.test.mjs     核验  插件边界与顺序
scripts/
  session-stage.test.mts, world-card.test.mts      修改  内置卡联调与离线全字段回归
  release-world.ts                                修改  使用 worlds 公共入口
  release-world.test.mts                           核验  发行包校验
docs/
  design/world-components.md, reference/world-card.md
                                                   修改  存储、空值与旧角色读取说明
  runtime/{server-http,local-development,desktop,android}.md
                                                   修改  接口、版本与工作区切换
plan/
  世界卡UI全链路重构方案.md, 世界卡UI全链路重构任务.md   修改  同步已确认的方案调整与验收记录
```

领域边界原则见 `apps/server/AGENTS.md`。无需引入新的兼容目录、迁移工具或依赖。测试可在所属套件内增补夹具和辅助断言，函数命名、局部拆分和测试组织由实施者决定。

## 7. 切换、风险与恢复

**采用新工作区的成本是旧工作区的全部内容不会自动带入。** 这包括会话、历史、插件数据、设置、本机模型配置和世界状态。旧版程序可以继续打开与它匹配的原目录。若要选择性带入作品，仅按正常入口重新导入符合 0.8 的卡包。导出卡包不包含历史和本地进度。要求保留这些进度会改变数据处置范围，需单独确定一次性离线迁移方案，本次不提供转换程序。

1. **建库和拒旧。** 空工作区沿用现有准入规则，允许保留 `initial/`、`backups/` 和允许的系统元数据。保留文件头检查、`application_id=0x53525632`、全结构比对和建库事务。v45、v46、未知版本、其他标识在打开前拒绝，返回 `SERVER_DATABASE_INCOMPATIBLE`。伪造新版本号但结构仍旧则 `SERVER_DATABASE_SCHEMA_MISMATCH`。不改文件头冒充新库，不在原目录只删 SQLite。
2. **成套交付。** Server、Web 主站、隔离舞台、桌面和 Android 内嵌资源同步构建。远程 Web 需让旧页面刷新到同一构建，避免缓存的前端继续请求新后端。第三方调用者须按新响应更新。旧程序读新库、新 Web 读旧服务均不支持。保持原卡版本的理由是文件格式本身没有新增字段。
3. **环境隔离。** 源码版用独立 `SERVER_DATA_ROOT` 并配置初始资源。桌面使用独立测试用户或隔离的数据目录，Android 使用全新测试设备或独立模拟器。覆盖安装通常保留旧目录，会触发拒旧。尤其 Android 的 `files/sr/data` 在应用私有区，清数据或卸载可能永久丢失存档和凭据，不作为默认升级步骤。没有原目录可恢复条件的环境不得就地切换。
4. **恢复。** 实际切换须独立授权。先停写、确认旧程序可用，离线封存整个工作区和对应凭据恢复条件，检查备份副本能被匹配版本打开。新目录初始化、安装、重启或舞台验收失败时停用新版本，隔离新目录，恢复匹配的程序、旧目录与凭据环境，核对世界和会话数及原件可读性。新库产生的数据单独保留，不承诺反向合并。
5. **剩余风险。** 完整读取新增 UI 校验，损坏定义会阻断依赖该完整世界的请求。通过摘要、原件与资产的独立读取保留诊断和取回能力。缓存标识与读锁须随真实提交变化，不能在暂存或失败时发布。沿用现有文件补偿机制，不扩大为跨文件系统和 SQLite 的崩溃原子性承诺。

**授权范围。** 已确认实施新工作区、v47、统一 UI 声明、独立源码接口和更新模块合并。现有工作区切换、迁移、部署及生产数据写入均未授权。

## 8. 验收标准

以一份含主舞台、同一组件多次挂载、三类消息替换和三处展示引用的 ZIP 为主样本，另准备无 UI、空 UI、空数组、纯规则、仅预览和非法样本。做到以下三点才具备交付条件，详细任务、命令和证据要求见[任务清单](世界卡UI全链路重构任务.md)。

1. **同值。** 对有 UI 的合法包，校验后的 `card.data.ui`、解码后 `ui_json`、重开库的 `World.ui`、四种详情响应、会话舞台及导出再导入结果深相等。无 UI 按第 3 节区分缺省与空值。顺序、可选成员、路径、规则 ID 及替换内容均参与断言。
2. **无旧路径。** 物理表、运行时声明、线上响应和现行文档无旧表示。负例明确拒绝，禁用静默丢字段、降级和重建旧数据。检索结果人工区分反例、源码容器、编译结果、插件契约与历史提案。
3. **功能和隔离保持。** 新建、替换、失败恢复、导出、缓存失效、官方与自定义舞台、救援、预览、插件和消息显示全部通过。无额外列表解码、无源码泄露、无旧响应覆盖新视图。记录实际执行环境及未验证端，构建成功不等于设备验收。
