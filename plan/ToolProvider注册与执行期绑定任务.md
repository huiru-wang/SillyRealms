# ToolProvider 注册与执行期绑定任务

配套[技术方案 v1.0](ToolProvider注册与执行期绑定方案.md)。以下均为待实施项。任务编号表示依赖顺序，验收编号用于追踪证据。当前交付仅含这两份文档。

## 1. 实施任务

- [ ] **T01 固定现有行为**。从 `d3dc9065` 的现有 Server 测试建立基线，覆盖标准叙事种子、空目录、无会话、工具续调、预览和跨加载模式去重。用临时数据库与假模型记录模型实际收到的工具声明、调用顺序、工具返回、预算与记录数量。先验证 A01、A05、A08、A11、A13 的既有部分。
- [ ] **T02 提取工具注册表**。依赖 T01。在 Agent 域实现 ToolRegistry、ToolProvider、ToolScope、ToolBinding 和 PreparedTools，迁入静态注册、按 ID 选择、惰性绑定和显示映射。实现冲突原子性、按登记对象释放、分组解析、稳定顺序和取消。完成 A02–A04、A09。
- [ ] **T03 将 World 工具改为按次解析**。依赖 T02。导出 World ToolProvider 和窄输入契约，接收已有快照和模板环境。复用资料目录和读取器，保持目录与读取器的引用一致性校验、空目录、顺序、内容校验和错误结果。完成 A05–A07、A13 的领域测试。
- [ ] **T04 统一目录与服务启动**。依赖 T02、T03。构造 AgentCatalog 前创建注册表并登记 World 来源，以只读工具目录替换 LocalExtensions 与旧工具表。移除 World 工具 ID 的独立传参。验证标准叙事首次初始化、已有数据库重启和预设草稿校验，完成 A01、A02、A14。
- [ ] **T05 接入正式、临时和预览入口**。依赖 T04。在应用层明确执行种类、同步固定选择、等待一次解析，再返回 PreparedTools。Thread 端改为依赖完成态类型，保持现有受理顺序和取消处理。清理 `prepareTools(local)`、`worldToolSource` 旧调用及过期公开导出，完成 A06–A12。
- [ ] **T06 验证生命周期与扩展成本**。依赖 T05。用可控 Promise 交错两次执行，验证同名目录隔离、取消后迟到结果、注销与重注册。加入纯内存静态工具及双工具来源，不增加生产业务分支。完成 A02–A04、A07、A10、A12、A15。
- [ ] **T07 回归、边界审查与文档**。依赖 T06。执行全部验收，核对 SQL、历史协议和 SDK 未变。同步更新工具注册、预览、执行与恢复文档。按第 4 节记录结果和未验证项，检查无额外兼容路径。

## 2. 计划文件树

下列是后续实施时的预计变更。`[删]` 标记需要删除的符号或职责，保留同文件其余能力。

```text
apps/server/
  AGENTS.md                                  [改] 工具注册与按次绑定的长期边界
  src/
    app/
      services.ts                            [改] 每个服务实例一个注册表，先注册再初始化预设
      turn.ts                                [改] 定义应用资源投影，固定选择并复用准备结果
                                              [删] 单独装配 worldToolSource 和 local 数组
      usecases.ts                            [改] 明确预览调用种类，目录与预览分离
      turn.test.ts                           [增] 资源捕获计数、不同调用路径与并发
    domains/
      agent/
        tool-registry.ts                     [增] 静态注册、来源注册、选择、解析与释放
        tool-registry.test.ts                [增] 冲突、顺序、注销、取消、组合来源
        tools.ts                             [改] 收纳工具声明投影与泛型绑定，保留 Pi 适配
        definitions.ts                       [改] 保留预设校验和注册
                                              [删] ToolSource、旧工具表和 prepareTools
        service.ts                           [改] 只依赖工具目录读取能力
                                              [删] LocalExtensions.tools 独立来源
        index.ts                             [改] 公开工具注册及完成态类型，移除旧导出
        definitions.test.ts                  [改] 迁移原工具测试，保留全部断言
        execute.test.ts                      [改] 用统一静态注册验证无数据库的推理和续调
      worlds/
        operations/tools/context.ts          [改] 导出 worldToolProvider，准备 reader 和私有上下文
        operations/tools/read-materials.ts   [改] 收拢稳定 ID 与声明构造，保持结果协议
        operations/tools/read-materials.test.ts
                                              [改] 同名 ID、目录一致性和读取结果
        index.ts                             [改] 公开 World 来源与窄输入类型，删除旧来源导出
      threads/
        operations/runs.ts                   [改] 声明调用种类，依赖 PreparedTools 完成态
        operations/runs.test.ts              [改] 真实受理、工具记录、迟到结果与并发隔离
        operations/runtime.test.ts           [改] 准备失败、取消、超时与清理
      context/
        context.test.ts                      [改] 更新 A29 注册示例，检查声明预算和预览
        history-recovery.test.ts             [改] 验证多次续调、摘要和重试不重建来源
      initialize/index.test.ts               [改] 服务启动与标准叙事种子验证
    testing/reader-contracts.ts              [改] 检查目录读取方无注册和执行能力
docs/runtime/
  agent-definitions.md                       [改] 静态工具、动态来源与预设选择示例
  server-narrative.md                        [改] 绑定、取消、预览及恢复边界
```

若新的调用种类成为 `TurnRequest` 必填项，同步调整 `domains/agent/turn-log.test.ts`、`domains/sessions/operations/opening-context.test.ts` 和其他直接构造请求的夹具。原有 `bindTool`、`raceAbort`、`platform/register.ts`、`createMaterialReader`、`ContextScope`、执行循环、数据库和公开协议应尽量复用。无需变更根 AGENTS.md、Web、SDK、初始 ZIP 或预设 JSON。

## 3. 验收矩阵

| 编号 | 操作 | 必须观察到的结果 |
| --- | --- | --- |
| A01 | 空库初始化、修改标准叙事可编辑字段、重启，读取 extensions、保存个人预设 | 工具 ID 只出现一次，标准叙事种子校验通过，重启保留已存版本。目录查询和保存期间 Provider.resolve、世界读取均为零 |
| A02 | 已有 b，再注册包含 a、b 的来源，重名、空 ID、重复释放，同名重新注册后调用旧释放函数 | 冲突不留下 a，原 b 可用，目录顺序不变。旧释放函数不能删除新记录。两个服务实例互不影响 |
| A03 | 静态无上下文工具、静态带解析器工具与动态来源混选，选择 A1、B1、A2 | A 只解析一次并仅收到 A1、A2。声明、Pi 工具与展示映射顺序吻合，未选来源零调用。空列表仍允许变量和关键词资料 |
| A04 | 模拟来源缺项、重名、错名、返回未选工具和空目录 | 非法结果整体拒绝，无部分绑定。只有明确 empty 可省略相应声明。未声明名称由模型调用时不会执行 |
| A05 | 有效会话无按需条目，或只含 always、on_mention、never，另测无会话显式选择 World | 前者不发工具声明、不占声明预算。后者在准备阶段拒绝。无会话静态工具仍能执行 |
| A06 | 固定输入、变量、目标与模型，分别预览和 run，抓取实际请求 | 同条件下名称、描述、参数和工具估算一致。每次准备只采集一次世界快照、合并一次变量、渲染一次指令集、建一个 reader。预览 bind、execute、模型请求和数据库写入均为零 |
| A07 | 两个 Session 使用同名 main 和同名 ledger，先准备 A、B，再按 B、A 顺序调用。另测同一会话并发两次 execute | A 只能看见餐馆目录与正文，B 只能看见学院目录与正文。两次临时执行有独立 reader 和 signal，取消其中一次不影响另一调用 |
| A08 | run、绑定 Thread 的 execute、仅 Session 的 execute、独立 execute 和 complete 分别调用 | 只有 run 取得正式写入许可并结算。仅 Session 的执行可用 World 工具且历史读取为零。临时执行不新增 Run、Entry、持久摘要与 Thread 用量。complete 不选择、不解析工具 |
| A09 | 在异步来源等待时依次测试注销、重注册及解除等待 | 已固定选择继续用原实现，下一次采用新实现。未重新注册时明确失败。旧释放句柄不影响在用对象 |
| A10 | 在受理前模拟 reject、超时、主动取消、忽略 signal 后迟到完成 | 不产生受理回执、Run、Entry、模型调用或迟到绑定。同 Thread 可继续提交。受理后失败仍按现有规则结算一次 |
| A11 | 首次推理、两批工具续调、上下文超限及重试 | 同次调用选中来源只解析一次，非摘要请求均携带同一组声明。摘要不执行工具。检查下一次准备取得新目录 |
| A12 | 工具抛错、返回错误结构、并发结果倒序、不同批次复用调用 ID 和中断恢复 | 保留现有配对与公开展示，错误不泄露私有环境，不重跑已提交工具。历史回放零 resolve 和零 execute |
| A13 | 先自动触发车站并主动读取 ledger、缺失项、ledger，再改为关键词加载，触发跨批次摘要 | 返回三项且仅两条成功引用。有效历史中只有缺失项补入，摘要覆盖后按既有边界恢复。持久化中无新增整份工具目录或世界快照 |
| A14 | 比较默认叙事、个人预设、插件任务的加载与预设导入导出，检查现有 HTTP 响应和公开字段 | `tools` 语义、已有预设与 API 保持一致。插件定义仍按调用绑定解析，工具目录不泄露会话正文或运行上下文 |
| A15 | 新增仅测试用的骰子工具和双工具笔记来源，再分别注销 | 仅需实现、登记、选用和测试。Agent 循环、Thread SQL、消息协议、预览 UI 均无新增业务分支 |

A06 和 A11 以模型适配层实际收到的工具声明为证据。A07、A09、A10 使用明确的暂停与释放点，避免依靠时间碰撞。A13 对比有效上下文与完整用户历史，避免把去重误判为删除原始记录。

## 4. 实施时的验证与交付

从仓库根目录运行。先保留基线结果，完成整合后重复执行。测试使用临时数据目录和假模型，避免访问生产存档或产生真实模型费用。

```sh
pnpm --filter @sillyrealms/server test src/domains/agent src/domains/context src/domains/worlds/operations/tools src/domains/threads/operations src/domains/initialize src/app
pnpm --filter @sillyrealms/server typecheck
pnpm --filter @sillyrealms/server lint
pnpm --filter @sillyrealms/server test
pnpm --filter @sillyrealms/web typecheck
pnpm --filter @sillyrealms/web test
git diff --check
```

- 记录每个验收编号对应的测试文件、测试名、观测值与剩余风险，区分基线问题和新增回归。
- 检查 `app/turn.ts` 不再引用具体 World 工具工厂，Agent 和 Context 不引入针对 `read_materials` 的执行分支，旧注册路径已移除。既有 Thread 引用 SQL 和 transcript 的业务判断按方案第 8 节保留。
- 对比工作区和提交范围，确认无存档修改、依赖变化或公开协议漂移。回退验证复用同一临时数据库，核对既有预设和历史能由基线版本读取。
