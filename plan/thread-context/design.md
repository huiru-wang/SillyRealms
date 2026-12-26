# Thread 有效上下文注入

待评审方案，基于 `6dd06433` 所在工作区。配套[实施任务](tasks.md)。本文限定平台的通用上下文能力，既有 [激活资料提案](../world-materials/design.md) 中的常驻模板、工具取材和按轮查询不属于本次范围。

## 1. 玩家看到什么

在会话顶部「主线用量」旁增加「上下文」入口。打开后回答一个问题——当前 Thread 的有效历史里，还保留着哪些 Provider 注入的原文？

| 来源 | 条目 | 注入次数 |
| --- | --- | --- |
| sillyrealms/world | character:lin | 1 |
| studio/story | scene | 2 |

例中共有 3 条有效注入，涉及 2 个来源。按来源分组，可将同一 key 的多次注入收在一行，展开后按注入顺序逐条查看时间和正文。每条以 `entryId` 标识，保留同键不同内容。首版以 key 为条目名称，来源可用现成的显示名，身份始终以 ID 为准。没有可用名称时直接显示 ID。界面不解析正文或 key 来识别资料类型。

唯一范围是当前会话、目标 Thread、指定读取上界对应的有效区间，且 `type === 'context'`。不提供全部历史、已压缩或本轮临时注入页。压缩摘要、工具及其引用、模板变量、系统指令、普通消息均不计入。既有历史 API 的其他用途不变。这里的“有效”指原文还在有效历史中，不承诺模型已收到或下一次请求一定携带它。

## 2. Provider 返回值和平台身份

建议统一服务端与插件 SDK 的贡献契约。

```ts
type ContextContribution = Readonly<{
  key: string
  content: string
  retention: 'history' | 'temporary'
  dedup?: boolean
}>
```

- `key` 由来源选定，要求非空、无首尾空白，在同一来源内按完整字符串区分，大小写敏感。复用同一个 key 表示同一逻辑条目。正文沿用非空校验。平台不解析分隔符，不计算正文指纹。
- `dedup` 只有两种行为。省略或为 `false` 时直接注入，为 `true` 时去重注入。保留显式 `retention`，避免把临时状态意外写入历史。它只决定正式受理后是否保存，和是否去重相互独立。
- 使用严格校验。返回项不允许含 `role`、`provider`、`providerId`、`ext_data` 或其他未声明字段。整批校验失败沿用现有来源失败隔离、诊断和草稿处理。插件仍可读取宿主传入的 `scope.providerId`。
- 移除 `contextRole` 覆盖路径。平台从经过绑定校验的 `p.id` 构造身份。Context Entry 的外层 `role` 存实际 Provider ID，`ext_data` 由平台独占，存 `{provider: p.id, key}`。模型只读取 `payload.message`，内层角色仍为 `user`。

```json
{
  "type": "context",
  "role": "sillyrealms/world",
  "ext_data": { "provider": "sillyrealms/world", "key": "character:lin" },
  "payload": { "message": { "role": "user", "content": "角色设定正文", "timestamp": 1800000000000 } }
}
```

这里按要求在两处呈现来源。只构造一次，`role` 为来源依据，`ext_data.provider` 是同值副本。Threads 在写入前校验一致性，读到新格式的冲突记录时报告数据异常，禁止任选一侧覆盖另一侧。如果允许精简存储，可只落 `role + ext_data.key`，在读接口派生 provider。该精简选项不计入本版任务。

不建议将 `providerId_key` 放进 role。合法的 `studio/a_b` 配 `c` 和 `studio/a` 配 `b_c` 同为 `studio/a_b_c`。拼接还会让按来源分组依赖拆串规则。按类型先筛选 Context 再读取身份，其他 Entry 的 role、扩展信息和工具协议保持原义。

## 3. 读取和去重

当前 [window.ts](../../apps/server/src/platform/threads/history/window.ts) 固定上界，按 [effectiveRanges](../../apps/server/src/platform/threads/history/boundary.ts) 生成区间，正文按 32 条一页惰性读取。[execute.ts](../../apps/server/src/platform/agent/execute.ts) 先准备贡献和正式受理，之后 [budget.ts](../../apps/server/src/platform/agent/inference/budget.ts) 才消费历史消息。提前展开 pages 会耗尽迭代器，还会把整段正文载入内存。

```mermaid
flowchart TD
    A[Provider 返回候选] --> B[平台校验并绑定来源]
    B --> C{有去重候选吗}
    C -->|有| D[按受理前上界批量读取有效 Context 身份]
    C -->|无| E[沿用直接注入]
    D --> F[按原顺序判重和接纳]
    E --> G[正式受理时保存 history 条目]
    F --> G
    G --> H[Threads 的 Context Entry]
    H --> I[按当前有效区间查询]
    I --> J[会话顶部按来源展示]
    H --> D
```

1. 在内部 `HistoryWindow` 增加独立的有效 Context 身份读取能力，与正文迭代器共享同一上界、有效区间及失效检查。无需向插件增加历史接口。Threads 在已有区间中只选 `type='context'` 的 `role, ext_data`，包含压缩保护的输入区间，不按最后一个摘要位置自行推算。
2. 过滤已撤销的来源。没有去重候选时不查询。有候选时按区间批量读取，查询次数与有效区间数相关，不逐来源或逐条查询。仅保留候选涉及的身份，使用一次执行内的 `Map<string, Set<string>>`，外层按 providerId，内层按 key。没有历史的临时执行从空集合开始。无需全局缓存、独立表、唯一约束或新增索引。先以现有 Thread 序号索引验证查询成本。
3. 按 Provider 既定顺序及返回数组原下标处理。直接注入绕过去重检查。去重注入若已存在则跳过，正文变化也不覆盖旧记录。每一条实际接纳的候选都将身份加入集合，包括直接注入和临时项。校验失败、撤销、预算拒绝均不占位。保留传给 `acceptContext` 的原始 index。
4. 判重在计入候选预算之前完成。沿用当前先为必选项预留预算、再判断可选项的顺序。现有 `acceptContext` 是来源级能力，同一来源的候选都属于同一类，跨来源互不判重。可选项只在通过接纳回调后占位。跳过项可记原因和身份，不记录正文。
5. 去重只抑制重复消息。普通来源成功返回但全部重复时，按成功返回空数组处理，维持现有来源级 RunData 提交语义。可选来源仍需满足原接纳条件。正式 run 仅把已接纳的 history 项交给 [record.accept](../../apps/server/src/platform/threads/record.ts)，temporary 仅用于本次推理。execute 可以读取所绑定历史并判重，绝不追加记录。

| 本轮受理前及候选情况 | 预期新增 |
| --- | --- |
| A/x 已有效，本次直接提交 A/x 两次 | 两条，旧条目也保留 |
| A/x 已有效，本次去重提交 A/x 和 B/x | 仅 B/x |
| 空窗口，同一身份先直接再去重 | 第一条 |
| 空窗口，同一身份先去重再直接 | 两条 |
| 空窗口，同一身份两次去重，首次被预算拒绝 | 第二条仍可被接纳 |
| 只有工具引用、摘要文字或此前的 temporary 同名 | 不阻止注入 |
| 已压缩移出有效区间，或所属轮次已删除 | 再次命中可注入 |

**时间边界**。本轮去重以准备时固定的有效窗口为准。若后续预算压缩恰好移除了当时命中的旧条目，本轮不会再调用 Provider 或补写消息，下一次命中才可重新注入。顶部按已提交的最新有效窗口重新读取，旧条目随即移出。要保证同轮压缩后仍携带原文，需要另行调整预算与受理时序，本版不作此保证。

## 4. 来源迁移和职责

- 世界来源继续负责关键词、排除条件、同轮候选生成、渲染和正文。复用 `materials.key` 生成 `character:<id>` 或 `lorebook:<id>`，使用 history 与去重注入。本轮叙事状态用独立固定键、temporary 和直接注入。
- 目前 [mention.ts](../../apps/server/src/world-provider/mention.ts) 同时扫描世界 Context 和成功工具引用。本版建议移除这段历史扫描。工具读过一份资料后，后续关键词首次命中仍允许注入，这是一项明确的行为变化。若世界另有避开已读资料的业务需求，只能由该来源自己选择候选，平台的名单和去重始终不读取工具结果。工具记录、引用及配对校验不改。
- 显式技能主文今天是 `sr.skills` 的 Context，按同一通用规则展示。建议用来源插件 ID、技能名、修订和主文路径的 JSON 数组编码作为该来源自己的 key，直接注入以保留显式调用语义。原有 Context 扩展字段不再由技能返回，必要诊断从技能加载阶段取得。技能工具返回值仍走工具协议。
- 插件 SDK 和宿主同步切换，移除按插件名称写 role 的逻辑。旧版自带扩展字段或缺 key 的脚本需更新。插件私有状态继续由已有 PluginData、RunData 承担，平台不解释其中的数据。

## 5. 会话顶部和只读查询

复用 [Threads 路由](../../apps/server/src/api/routes/threads.ts) 和 [会话顶部](../../apps/web/src/host/stage/StageHost.tsx)。建议提供以下 Host 只读接口，不扩展 Frame 桥或插件 SDK 权限。

| 接口 | 结果 |
| --- | --- |
| `GET /sessions/:id/threads/:threadId/contexts` | `{threadId, throughEntryId, items}`，按 seq 返回有效条目的 `entryId, runId, providerId, key, timestamp`，不取正文 |
| `GET /sessions/:id/threads/:threadId/contexts/:entryId` | 仅在当前有效范围内按身份取单条 `{entryId, content}`，失效或跨范围返回不可用 |

两条路由均使用现有会话访问校验和 Host 限制。查询上界由服务端确定，客户端不能指定旧轮次或 full。列表和详情各自在短读事务中核对 Thread 和有效区间，详情同时校验类型和归属。详情按纯文本展示，不执行 HTML、模板或组件，禁止将正文放入通知和日志。

在 main 顶栏复用 `SessionToolbarPopover`。关闭时无查询，打开时拉取身份列表，展开时取正文。仅对匹配当前目标的 platform 事件 `run.created`、`run.summarized`、`run.completed`、`run.stopped`、`run.deleted` 使结果过期，打开时合并刷新。切换目标、收起、删除、压缩时取消过期请求并丢弃失效详情。来源停用或卸载不擦除有效原文。考虑加载、空列表、请求失败可重试、长 key、窄屏和键盘关闭。

## 6. 影响、兼容与恢复

| 项目 | 判断 | 处理 |
| --- | --- | --- |
| 数据库 | 涉及 | 改变 Context 的 role 和 JSON 语义，已有列可承载，不新增上下文状态表 |
| 架构 | 涉及 | Threads 提供有效区间投影，Agent 判重，来源负责候选，Host 展示 |
| 接口 | 涉及 | Provider 返回值、SDK、历史身份和 Host 查询有变化 |
| 依赖 | 不涉及 | 复用 SQLite、既有校验、弹层及国际化 |
| 安全 | 涉及 | 身份由宿主绑定，严格拒绝自行提交扩展字段，控制会话与正文读取范围 |
| 兼容策略 | 涉及，发布方式待确认 | 旧脚本需改契约，旧记录没有可信的统一身份，不能按展示名、正文或旧扩展字段猜测 |

当前 v6 允许来源自由写入 ext_data，旧记录即便字段同名也无法证明身份。建议保持已有存档原文可回放，用明确的格式边界区分旧记录。一个无需新表的做法是在新 Context 的宿主专属 payload 增加 `contextVersion: 1`，旧写入路径严格只允许 `{message}`。此时同步调整上方示例、写入校验和内部投影，身份查询只加版本过滤，模型仍只收到 message。旧条目不参与具名去重，可能出现一次重新注入。顶部应对有效的旧条目标注“来源未记录”，不得错误归入某个插件或静默少算。

该兼容选项需要确认，代价是读取身份时 SQLite 还要检查 payload。若仅面向全新数据版本交付，可免去该标记，沿用上方最简格式，但应有明确的库版本隔离及旧库拒开提示。两种方式只实施所选的一种。未确认前不升级数据根、不写迁移、不假定可丢弃旧存档。旧插件不可静默丢弃字段冒充成功，需在升级说明列明脚本变更与失败表现。

验证使用独立临时数据根，重点覆盖身份冲突、同轮接纳、压缩保留区间、删尾、跨会话、旧数据边界、RunData 以及真实页面。上线前完整备份匹配的程序、插件和数据根，回退时停服成套恢复。不要用旧程序继续写已切换格式的数据。字段名称、弹层布局、查询批次大小可在上述行为内调整。
