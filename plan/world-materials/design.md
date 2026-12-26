# 会话内的激活资料

设计基线 `5347d77b`。本文是待实施方案，与[任务清单](tasks.md)配套。

## 1. 玩家看到什么

在会话顶栏「主线用量」左侧恢复「激活资料」浮层。玩家可以看清本轮加载了哪些世界书和角色资料，以及之前加载的哪些条目仍保留在有效历史里。无需开启观测，不增加模型调用。

建议默认打开「本轮加载」。以下用《小饭馆》举例，假设模板读取了三份常驻正文，关键词命中「江湖路远」，随后模型成功读取李鸟儿的资料。

```text
激活资料                                  生成中
本轮加载    历史沿用

⌄ 世界书  3
  江湖                                    常驻
  三十年纵横终归淘米，五十载无敌到头买菜     常驻
  江湖路远                                关键词

⌄ 角色  3
  掌柜的                                  常驻
  李鱼儿                                  常驻
  李鸟儿                                  按需
```

- **本轮加载**展示当前主线最末一轮已确认的加载记录，含生成中的轮次。受理后即可看常驻和关键词资料，按需读取成功后追加。停止时保留已提交记录并标明「已停止」。若只剩开局，显示「开始第一轮叙事后可查看激活资料」。
- **历史沿用**仅展示更早轮次中仍在有效历史里的关键词与按需资料，已经列在本轮的条目不重复列出。例如下一轮再次提到「江湖路远」，如果历史去重生效，它会出现在「历史沿用」，不会被当成本轮新加载。摘要覆盖原文后，移出此页。常驻资料每轮独立计算。
- 两页都按「世界书」「角色」分组，默认展开，可分别收起，数字按组内去重条目计算。角色用头像、姓名，世界书用标题。长名称允许换行，展开行可见 ID、加载方式和说明。重复工具读取只显示一条。一个条目有多种本轮来源时并列标记。
- 「常驻」的说明为「本轮系统指令模板读取了非空正文」，「关键词」为「匹配关键词，资料已加入本轮历史」，「按需」为「本轮工具成功读取了资料」。只说明可验证的加载行为。角色资料被读取不能证明角色出场，模板可能读取后舍弃内容，模型也可能没有使用这些资料。
- 桌面沿用[主线用量浮层](../../apps/web/src/host/stage/SessionToolbarPopover.tsx)的悬停预览、点击固定、Esc 关闭和焦点恢复。窄屏入口缩为带可访问名称的书本图标，点击打开，面板限制在可见区域内，长列表独立滚动。复用主题、字号和中英日文案。顶栏不放动态计数，避免挤压会话标题。
- 未加载、读取失败可重试、确认无条目、旧轮记录不全分别展示。没有已确认结果且证据不全时显示「本轮仅保留部分资料记录」，不能显示「未激活任何资料」。

## 2. 现在有哪些记录

旧版 `8d39c4c9^` 的 `SessionContextActivation.tsx` 从会话快照 `sessions.context_activation_json` 获取最近结果，保存的是世界书与角色 ID。现版已有更细的逐轮证据，缺少统一的展示查询和常驻读取事实。

| 来源 | 当前可用依据 | 边界 |
| --- | --- | --- |
| 关键词加载 | [mention.ts](../../apps/server/src/world-provider/mention.ts) 产生保留型 context，[受理事务](../../apps/server/src/platform/threads/record.ts) 写入 entries。role 为 world，ext_data 带 source、type 和 ref_id | 按实际提交判断。命中后被排除、重复、空正文、贡献被拒绝都不算。受理后即使模型失败，加载记录仍可存在 |
| 按需读取 | [read-materials.ts](../../apps/server/src/world-provider/read-materials.ts) 返回成功条目的 references。[工具结果提交](../../apps/server/src/platform/threads/record.ts) 保留 toolRef、status 与 payload.references | 工具的候选目录、调用参数和不可用条目均不算。只选工具也可能有结果 |
| 常驻资料 | [materials.ts](../../apps/server/src/world-provider/materials.ts) 提供候选项，[模板执行器](../../apps/server/src/infra/templates/worker.mjs) 按访问求值。[标准叙事预设](../../distribution/sources/agents/narrative.json) 会读取正文 | 目前没有持久化的逐条读取清单。角色身份、目录、模板可访问、实际读取、最终发给模型是不同事实 |
| 观测 | [prepare.ts](../../apps/server/src/platform/agent/context/prepare.ts) 记录 context.selection 决策，[execute.ts](../../apps/server/src/platform/agent/execute.ts) 在接纳后写观测 | 可辅助排查漏选和去重。观测可关闭，[启动时清理](../../apps/server/src/platform/trace/lifecycle.ts)，不能用于恢复存档 |

[公开轮次视图](../../apps/server/src/platform/threads/history/presentation.ts)只返回可见消息、工具展示等信息，没有资料引用。前端无法凭 tool 摘要、文本标签或当前卡片可靠还原。当前调查仅依据仓库代码，未读取玩家私人存档。

## 3. 推荐实现

保留原有加载与去重行为。直接查询已提交的关键词和工具引用，只补齐现有记录缺失的事实。面板读取时不重跑关键词、模板或模型，不解析已生成的自然语言。

```mermaid
flowchart LR
  A[系统指令模板] -->|非空正文读取| B[正式受理事务]
  C[已接纳的持久贡献] --> B
  B --> D[本轮 RunData 记录]
  B --> E[历史 entries]
  F[已提交的工具结果] --> E
  D --> G[Threads 按范围提取引用]
  E --> G
  G --> H[World 会话查询]
  I[World Provider 识别与去重] --> H
  J[当前世界卡展示元数据] --> H
  H --> K[Host 激活资料浮层]
```

### 3.1 最小补记

在现有 `run_data` 中为每个新受理的正式 Run 保存一份宿主私有记录。建议保留 `namespace=platform`、`key=context-receipt`，由 Threads 的 accept 事务一次插入。记录格式示意如下。

```json
{
  "schema": 1,
  "instructionReads": [{"provider":"world","key":"character:li-yuer"}],
  "contextOwners": [{"entryId":"e42","provider":"world"}]
}
```

1. 模板执行器只在请求采集的系统指令渲染任务里，记录成功求值且去空白后非空的正文槽位。仅取指令模板直接访问的槽位，嵌套正文求值期间的依赖不单独计入。缓存命中也能首次被直接读取，按槽位去重。整体渲染失败不提交。独立正文渲染、摘要、临时 execute、后台分析均不记入正式轮次。
2. Agent 使用本次绑定的 Body 表将槽位转换为 `provider + key`。键由宿主映射，不从模型、模板输出或脚本上报获取。仅访问姓名、ID 或扮演身份不产生正文记录。读取后被自定义模板舍弃仍属于「模板读取」，不承诺模型收到原文。
3. [准备阶段](../../apps/server/src/platform/agent/context/prepare.ts)已有贡献所属的 provider，但 accept 目前只接收 entry。保留接纳后且 keep 的贡献与宿主来源的对应关系。Threads 生成 entryId 时记录对应来源。这样即使其他来源的显示名为 world 且自填了相同 ext_data，也不能获得 World 身份。工具已有宿主 toolRef，无需再存一遍。
4. 始终写一份记录，空数组代表已采集且没有对应项。受理失败全部回滚，停止后保留，删轮随 Run 级联删除。宿主命名空间不得分配给扩展，读取只走内部受限投影。不保存正文、触发文本、工具参数、私有状态或整份目录。额外空间与本轮不同正文槽位及持久贡献数成正比。

选择这个时机是为了覆盖已受理后停止、模型失败、离线、没有轮次状态的世界以及只选择工具的预设。无需新增完成 Hook、会话级缓存或后台写入。若只做动态资料，可以只读现有 entries，但会遗漏《小饭馆》中的常驻角色，故建议完整交付。

### 3.2 查询与归属

- **Threads** 新增服务端内部的引用查询，固定会话和主线，在同一读取快照内定位末轮及尾部边界。仅有开场助手消息时识别为开局。默认按 run_id 和 entries_by_run 查询该轮，读取对应的宿主记录。仅「历史沿用」才用 [effectiveRanges](../../apps/server/src/platform/threads/history/boundary.ts) 限制历史，保留摘要边界明确保留的输入范围，排除本轮，再扣除本轮已加载键。本轮中途摘要不抹掉本轮曾经加载的事实。
- SQL 仅投影已限定范围的 context 元数据、成功工具的 toolRef 与 references、必要的来源映射。按会话、主线和 Run 关联，禁止逐条查 RunData。沿用现有边界校验，避免把完整消息、思考和正文送入应用层做扫描。SQLite 提取 JSON 仍有解析开销，未发生摘要时有效范围可能很长，验收要量测。首版不再建独立索引表。
- **World Provider** 提供纯函数识别自己的条目。新轮关键词要求宿主 owner 为 world、role 与 source 为 world、type 合法且 ref_id 非空。按需要求宿主 toolRef 为 world/read_materials、成功且无错误、引用来源为 world。常驻用宿主记录中的 world 键。复用资料键规则，按首个冒号区分 character 和 lorebook，保留余下 ID。以 kind 和 id 去重，同类按首次证据顺序展示。已有历史去重逻辑的语义保持不变。
- **world/sessions** 校验存档关联，组合 Threads 的窄查询和由 main 注入的 World Provider 纯函数。通过 world/store 按命中 ID 批量取当前标题、姓名、头像。不同版本都明确采用当前卡片名称，行详情提示「名称与头像来自当前世界卡」。已删除条目只保留 ID 和「当前卡片中已移除」。不回读旧卡正文，不因名称变化改写证据。
- **旧轮次** 没有宿主记录，常驻显示「旧轮次未记录常驻资料」。历史关键词仅凭 role 和 ext_data 无法完整证明来源，作为「旧记录 · 来源未核验」单列 ID，不计入已确认数量，不据此查卡片资料。工具来源可核验的正常展示。无法识别的记录版本标明数据不完整。不回填、不重算、不恢复旧表。
- 通用 Agent、Threads 不识别 World 业务键或工具名。HTTP 不直接依赖具体 Provider，组合根只接线。World Provider 与 world/sessions 通过已有模块公开入口及注入的窄函数协作。

### 3.3 只读接口与刷新

新增 Host 专用 `GET /api/v1/sessions/:id/world/materials?view=turn|retained`，默认 turn。首版固定主线末轮，暂不加历史轮次选择器。复用 access.check、存档关联校验及统一响应。示例为 data 部分。

```json
{
  "threadId": "main",
  "runId": "r17",
  "status": "completed",
  "view": "turn",
  "coverage": "complete",
  "items": [
    {"kind":"lorebook","id":"martial-world","name":"江湖路远","via":["mention"]},
    {"kind":"character","id":"li-yuer","name":"李鱼儿","via":["template"]},
    {"kind":"character","id":"li-niaoer","name":"李鸟儿","via":["tool"]}
  ],
  "unverified": []
}
```

- 无正式轮次时 runId 和 status 为 null，数组为空。其余 status 沿用 Run 状态。coverage 描述返回范围内记录的完整度，取 complete、legacy 或 partial。retained 不查询早期常驻数据。头像只返回卡内合法资源标识。接口不开放任意来源、命名空间、私有数据或正文查询。
- Host 首次展开或切页时加载。只处理当前会话主线的 platform 事件。run.created 切到新轮，run.tool 成功提交、run.summarized、run.completed、run.stopped、run.deleted 及重连、配置刷新时失效并按需重查。忽略流式片段、工具开始和扩展同名事件。
- 关闭面板停止请求，每次再打开重新取数。打开时合并连续失效，进行中的请求若被更新事件覆盖，丢弃结果并补读一次。切档、删尾、换轮和卸载同步清除旧展示并取消过期请求，按会话、视图和请求序号校验响应。发生删尾后重新定位剩余末轮。重连不依赖事件重放。
- 无需修改会话 SSE、RunView、Frame、插件 SDK 或作者插槽。查阅资料不改变会话活动时间、叙事状态、预算和用量。

## 4. 影响与恢复

| 维度 | 判断 | 范围 |
| --- | --- | --- |
| 数据库 | 涉及 | 复用 run_data 与 entries，无表结构迁移，每个新受理轮次多一行 |
| 架构 | 涉及 | 渲染读取采集、正式受理、受限投影和 Host 展示，World 负责资料语义 |
| 接口 | 涉及 | 新增只读会话查询和内部受理字段，既有前端事件不变 |
| 依赖 | 不涉及 | 无新包，沿用公开入口与组合根 |
| 安全 | 涉及 | 会话访问、来源核验、宿主私有命名空间和展示字段白名单 |
| 兼容策略 | 涉及 | 旧轮仅展示可验证记录，显式提示缺失，禁止从当前卡推算历史 |

不改模型输入、加载条件、摘要规则及计费。首版不提供正文预览、触发原句、未命中条目、人物在场判断或逐轮时间轴。若未来要确认某段文字实际出现在具体模型请求中，需要独立的请求级证据，不能由此面板推断。

实施前保留匹配的程序与隔离存档副本。在副本验证新旧轮共存、切换程序读取和删尾。回退时前后端一起恢复，旧程序忽略新增私有行，保留既有会话和历史。若验证发现旧程序不能安全忽略，停止发布，先核对兼容方案。禁止为回退清空玩家数据。
