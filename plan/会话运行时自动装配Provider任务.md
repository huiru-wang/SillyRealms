# 会话运行时自动装配 Provider 任务

配套[技术方案](会话运行时自动装配Provider方案.md)。实现及验证记录见文末。任务按依赖组织，定义、内置资源、服务端和 Web 在同一版本切换。

## 一、实施顺序

- [x] **T01 基线盘点**。记录现有标准叙事、空来源预设、仅变量来源和工具续调的输入与调用次数。核对初始清单、插件定义、个人预设及导入文件的影响，明确旧数据处理选择。只读盘点，禁止写入用户目录。
- [x] **T02 运行环境装配**。Context 定义 ContextProvider、ContextScope 与变量合并规则。app 装配会话来源，Runtime 按会话装配。按每次调用固定实例，保留取消、注销和重复检测，移除从 AgentDefinition 选择来源的依赖。依赖 T01。
- [x] **T03 世界卡适配**。去除 user.input 和 ContextScope.input，保留关键词匹配。World 实现 WorldProvider、资料规则及按需工具，共用本轮快照。由 Agent 绑定工具。Context 组织渲染，将模板引擎中的世界字段判断替换为通用延迟模板值，保留工具空目录语义。依赖 T02。
- [x] **T04 定义与目录切换**。删除字段和相关校验、更新内置标准叙事，变量目录只给出名称提示。校验旧文档问题，使用临时新目录验证。依赖 T01、T02。
- [x] **T05 编辑器与预览**。删除来源选择区和相关文案，变量弹窗使用目录提示，保留工具选择及预览共用的运行环境。同步测试新建、导入、导出和保存。依赖 T04 的契约。
- [x] **T06 调用链集成**。用正式 run、两种会话内 execute、无会话 execute、complete 和只读预览验证来源装配、零历史读取、正式 Run 凭证释放、临时调用无锁及一次加载。依赖 T03–T05。
- [x] **T07 回归与文档**。执行下表中的跨会话、插件模拟、长历史与持久化回归，运行仓库构建、类型及边界检查、Server 与 Web 测试、浏览器验收，更新契约文档。依赖 T06。

## 二、实施文件树

以项目根目录为基准。方括号内标记变更性质。

```text
apps/server/src/
  platform/register.ts                   [增] 共用唯一 ID 注册与注销
  app/
    turn.ts                             [增] 按调用装配会话来源、上下文与工具
    services.ts                         [改] 装配来源注册表和工具目录
    usecases.ts                         [改] 注入本轮依赖，汇总静态变量名，复用预览
  domains/
    agent/
      definitions.ts                    [改] 清理来源字段和注册职责，保留工具选择
      providers.ts                      [移] Provider 职责移到 context/providers.ts
      index.ts                          [改] 调整公开导出
      service.ts                        [改] 取消预设来源列表校验，保留工具校验
      definitions.test.ts               [改] 定义与工具契约
      execute.test.ts                   [改] 新定义样例
    context/
      index.ts                          [改] 提供来源装配和描述入口
      providers.ts                      [增] 承接绑定、注销、冲突校验与变量合并
      providers.test.ts                 [增] 作用域、生命周期、取消和重复检测
      prepare.ts                        [改] 统一准备步骤，去除世界与工具 ID 判断
      build-messages.ts                 [改] 仅消费工具声明和准备结果
      input-budget.ts                   [改] 按实际声明计量
      materials.ts                      [拆] 保留通用去重与渲染，世界目录读取移到 worlds
      stages/render/session-template.ts [拆] 留下通用模板环境类型，业务字段映射移到 worlds
      context.test.ts                   [改] 验证资料规则、指令与工具生命周期
      history-recovery.test.ts          [改] 验证恢复、去重和续调
    worlds/
      index.ts                          [改] 导出本轮世界资料及工具装配入口
      operations/context/world-provider.ts         [增] 实现 resolve(scope)，返回根变量 JSON
      operations/context/capture/       [移] 读取世界、玩家与状态
      operations/context/selection/     [移] 世界资料匹配、排序及测试
      operations/context/diagnostics.ts [移] 资料选择的诊断类型
      operations/context/materials.ts   [移] 资料目录及按需读取
      operations/tools/context.ts                  [移] 承接 context/tools/context.ts 的工具环境
      operations/tools/read-materials.ts           [移] 承接 context/tools/read-materials.ts 的工具实现
    threads/operations/
      runs.ts                           [改] 协调本轮装配与 Agent 工具绑定
      runtime.test.ts                   [改] 调用矩阵与预览副作用
      thread-routes.test.ts             [改] 接口边界和新定义样例
    threads/index.ts                    [改] 公开本轮准备所需的请求类型
    sessions/operations/*.test.ts       [改] 验证开局与统一准备结果
    initialize/index.test.ts            [改] 验证内置资料与按需读取
    agent/turn-log.test.ts              [改] 使用应用层装配
  infrastructure/template-runtime/
    index.ts                            [改] 通用延迟模板字段描述
    worker.mjs                          [改] 按受限路径延迟渲染，移除世界字段判断
    runtime.test.ts                     [改] 隔离、按需渲染和路径校验
  testing/
    fixtures.ts                         [改] 测试数据
    reader-contracts.ts                 [改] 验证只读范围不含来源注册
apps/web/
  src/features/presets/
    PromptEditorDialog.tsx              [改] 提示变量值依赖会话
    client.ts                           [改] 定义及变量目录类型
    PresetLibraryPage.tsx               [改] 删除配置区，向指令弹窗传变量名
  src/i18n/locales/presets.ts           [改] 同步三种语言的提示
  tests/fixtures/preset-editor.tsx       [改] 覆盖变量插入、预览、保存与导入导出
data/initial/agents/标准叙事.json         [改] 删除旧字段
docs/
  runtime/agent-definitions.md          [改] 新结构和使用示例
  runtime/server-narrative.md           [改] 装配、历史与工具边界
  reference/world-card.md               [改] 会话自动提供资料
```

保留 SDK、Agent 推理循环、Thread 存储与插件加载契约。服务端分层职责同步到 `apps/server/AGENTS.md`。不新增脚本，不改数据库。

## 三、验收矩阵

| 编号 | 验证方式及通过条件 |
| --- | --- |
| P01 | 预设 JSON、编辑器、详情、导出均无旧字段；旧字段提交被明确拒绝。新建预设无需选择世界即可保存。 |
| P02 | 同一预设在两个不同世界并发运行，各自得到对应玩家、状态和资料。切换预设不会切换世界，切换会话不复用旧变量。 |
| P03 | 同一会话不同 Thread 的变量来源相同但历史独立。仅绑定会话的 execute 能用世界变量，历史、摘要、最近两轮及资料引用读取次数均为零。 |
| P04 | 无会话 execute 只用纯指令时成功，引用缺失变量时按模板规则失败。complete 的来源解析、历史、模板与工具调用次数均为零。 |
| P05 | 未引用的普通变量不进入模型输入。分别覆盖 always、on_mention、on_demand、never，包含空指令和原空来源预设的关键词命中。 |
| P06 | 工具未选时不暴露，选中且有目录时可读取，空目录按现有行为省略。无绑定的未知工具明确报错。资料与输入保存顺序和历史恢复顺序一致。 |
| P07 | 统计绑定、快照读取、变量解析和指令渲染次数。每次准备只执行一次，摘要、重试、多次工具续调均不重复，下一次执行能取得新状态。 |
| P08 | 预览与同条件真实执行的首次消息在无需新摘要时一致；需摘要时提示限制。预览模型、工具执行和数据库写入次数为零。 |
| P09 | 模拟会话加载和卸载关系来源，调用方来自其他组件时仍按本会话装配。已开始的执行不变，下一次生效。新增来源无需改 Agent 核心。 |
| P10 | 重复来源、保留名、同名变量、来源异常、取消、超时均明确失败，不泄露变量值。受理前失败无 Run，无残留锁，后续执行正常。 |
| P11 | 标准叙事正常启动。用临时目录验证新格式与启动，验证旧字段被严格拒绝。既有 Run、Entry、用量、预设引用保持不变。 |
| P12 | 运行既有滚动摘要、工具配对、长历史分批读取和千轮持久化回归，检查点不保存变量快照、指令正文或历史副本。 |
| P13 | 测试 Provider 仅返回嵌套 JSON，EJS 可遍历数组、按键取值。未引用的延迟正文不渲染，非法路径被拒绝，用户输入不作为模板重新执行。 |
| P14 | WorldProvider 与按需工具共享一次快照读取。Context 只获取工具声明，工具实例由 Agent 持有。模板引擎不再识别世界字段。 |
| P15 | Provider 仅收到 sessionId、threadId 和 signal，模板中没有 input 和 user.input。当前输入保留字面值并可触发世界书匹配。 |
| P16 | 同一 Thread 并发 run 与 execute、多个 execute 分别装配，临时调用不获取或释放写入凭证，取消不影响其他调用。 |

## 四、实施与验收记录

- 服务端测试覆盖来源按会话启停、并发隔离、世界书读取顺序、模板只读和输入隔离、预览预算、正式受理前失败释放写入凭证、滚动摘要和千轮记录。模拟来源使用服务端注册接口，不代表插件清单已开放 Provider。
- World 工具仅依赖 Agent 的类型，工具声明和执行绑定由 Agent 提供。世界卡打包与发布命令不加载模型执行库。世界卡及舞台脚本测试 25 项通过。
- Web 与 Server 类型检查、Server 依赖检查、Web 构建、临时目录浏览器验收通过。预设页桌面和窄屏用例均通过。
- Web 全套测试运行时 228 项通过，图片生成与卸载用例超时。另在 HEAD 副本复跑同名用例也失败，表现为查询图片容器时未取得目标节点。未修改媒体逻辑、用例和超时阈值。未对真实存档执行升级或回退。
