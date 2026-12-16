# 09　World 核心业务与 Session

[总览](README.md) · [任务清单](09-tasks.md) · [下一阶段](10-stage.md)

**前置**　06 已通过独立验收，07–08 的 Web 可配置并运行通用 Agent。**交付**　启动同一应用的产品入口，用户从世界卡进入，创建 Session 和第一条 Thread，完成一次带人物与世界书查询的对话。World 是产品自带的领域模块，直接提供数据、命令及变量，无安装或插件启用步骤。

**Web 接入**　新增世界卡管理与创建会话页，复用 08 的 Agent 和模型选择。创建世界卡、角色、世界书、开局和资源后选择 User 建会话，用 07 的对话组件完成第一轮。Host 按 Session 合并快照与事件。暂不要求插件已实现，启用列表可为空。正式 Stage 在 10 接入。

**启动**　从 v2 执行 `pnpm dev` 启动 Web 与产品 Server。`pnpm dev:server` 保留通用入口，`pnpm build && pnpm start` 检查产品产物。共享通用实现，不为前端复制一套 Agent 逻辑。

## 一、谁保存什么

| 对象或表 | 内容与约束 |
| --- | --- |
| worlds、characters、lorebooks | 保存 World Definition 与版本、设定、角色和世界书。世界卡不配置预设、Agent、模型连接或生成参数 |
| openings、resources、world_components | 开局文本或模板、初始数据、图片、音频、卡内 UI 声明、资源引用和内容版本。展示资源与模型可见目录分离 |
| sessions | id、名称、worldId 与固定修订、User 配置、默认 agentId 和 modelConfigId、辅助任务配置、启用插件及配置、revision。无消息、当前生成状态、当前游戏状态或费用 |
| session_threads | sessionId、threadId、用途、名称、metadata、可选 agentId 与 modelConfigId。一个 Session 可关联多个 Thread，同一 Thread 最多关联一个 Session。独立 Thread 无此映射。主线唯一，私聊、VN 独立对话或普通助手按需建立 |
| run_bindings | runId、sessionId、threadId 可空、sourceRunId 可空、来源、配置与资源版本。只承担关联、复盘和 Session 流筛选，不复制 Run 状态机 |
| memories | 持久记忆按来源 Run、适用 Thread 和区间索引，检索时限定实际祖先。独立生命周期的资源不塞入 Run.data |

一个新库，World 管理自己的表，Agent 管理自己的表。应用层通过同一短事务协调两边的存储方法，不能越过模块直接写对方的表。产品入口在 Server 组装 Session 绑定与运行环境，Runtime 只接触通用的变量、工具和输入快照。独立入口继续不导入 World。

## 二、从建会话到提交

1. `POST /v1/sessions` 提交操作键、worldId、世界修订、openingId、User、Agent、Model Config 和插件选择。应用校验引用、固定资源版本、通过 `context.render` 渲染标明为模板的开局。开局只使用初始化视图，不能访问尚不存在的 Run。短事务创建 Session、主 Thread、映射、初始消息和初始数据。操作键幂等。失败不发布半个 Session，不产生推理或 Usage。
2. `POST /v1/sessions/{id}/threads` 可新建角色私聊等 Thread。Thread 可选择独立开局或空历史，角色引用写 metadata。切换 Thread 只切换当前视图。修改 Session 配置增加 revision，后续执行重新解析。
3. `POST /v1/runs` 增加应用层的 Session 请求形态 `{requestId, sessionId, threadId, input, expectedHead}`。有多个 Thread 时必须指明目标。Server 找到对应映射，按 Thread 覆盖、Session 默认顺序选定 Agent 与 Model Config。缺少必需配置时返回具体字段，不能从世界卡推断或临时调参。未关联 Session 的 Thread 继续使用 06 的通用请求，不创建占位 Session 或 World 绑定。通用请求与 Session 请求互斥。产品入口收到已映射 Thread 时强制按其实际映射解析，不允许通用形态绕过业务一致性检查。
4. 对于 Session 请求，应用按 requestId 先查重，读取 Session 修订、Thread head、目标 Definition、插件集合及模型配置，准备不可变视图。受理时重新核对版本与依赖状态，原子建立 Run 与 run_bindings，冲突时不出网。通过 Server 内绑定的 `agentRuntime.run()` 执行。产品装配时由应用的存储适配器将关联映射和通用受理写在同一数据库事务。独立模式只用通用受理实现，调用者不能传入事务回调。
5. 同一 Run 的 Provider、工具及资料模板使用相同 World 修订、User、资源索引和数据快照。无 Thread 的辅助 Run 根据来源 Run 绑定该环境。中途切换 Session、卸载插件或编辑配置均不改变已受理的输入。

世界卡版本固定规则同样适用于未来的预览。世界格式、校验与加载由 World 负责。若创作工具构建了新修订，优先用新 Session 试跑，原会话与独立对话各自保留。此阶段不引入构建流程或预览专用会话类型。

## 三、读数据与工具

- World Provider 贡献 `world`、`user`、`state`、`resources` 和必要的 `session` 公开配置。插件 Provider 另供 `plugins`。User 是唯一用户概念。`resources` 只列资料 ID、类型、名称和可选简述。角色或世界书正文不自动放入变量。UI 如需参与上下文，Host 显式提交可序列化的界面数据并固定为本次视图，不向运行时传组件对象。
- `read_materials({ids})` 按输入顺序读取精确版本，保留重复 ID，缺失项给 unavailable。仅模板字段调用一次同一 EJS 渲染器。每次真实调用均记录标准结果。禁止关键词激活、特殊资料消息、重复过滤。`query_state` 读固定视图，`search_memory` 查实际来源，`search_history` 复用 04。
- 已读资料可随完整历史工具链回放，不属于本轮自动读取。测试“无工具就没有正文”应使用新 Thread 或未包含此前结果的上下文。不要为了通过该测试破坏历史配对。

## 四、多 Thread 数据来源

```mermaid
flowchart TB
  S[Session 世界版本与 User] --> M[主线 Thread]
  S --> C[角色私聊 Thread]
  S --> T[助手 Thread]
  M --> H[成功 head 的 World 数据]
  C -.开始时固定只读快照.-> H
  C --> D[私聊本地历史与数据]
  T --> A[助手历史与数据]
```

主线首轮从 Thread.initialData 取世界初值，后续取选定前序的 `Run.data.world.state`。World 在受理时将该输入值写入本轮 data.world.state 作为起始副本，12 的状态任务只在成功后替换此值。原始输入另由 03 上下文快照固定。建议和其他插件输出不随同复制，具体插件仅按自身规则取前序数据。主线回退和重生成沿各自前序取值。私聊默认读受理时主线已确认状态，保存主线来源 ID 与输入值，不复制主线对话，不直接修改主线。助手按其用途选择需要的来源。其他 Thread 的数据不会因为 Session 相同而被自动合并。跨线改变世界状态暂不开放，若确认此需求需先确定冲突规则。

## 五、作品从编辑到进入会话

### 5.1 作品、用户选择和运行事实

| 归属 | 字段或操作 | 生命周期 |
| --- | --- | --- |
| World 修订 | 标识、名称、介绍、作者信息、角色和资料、资源目录、开局、初值规则、组件引用 | 草稿通过校验后产生新修订。已被引用的修订不可原地覆盖 |
| 用户的世界库 | 本地名称、标签、封面展示、当前可选修订、归档标记 | 由应用层管理。修改分类不能使旧会话切换版本 |
| 创建会话表单 | 选定开局、User 身份、Agent、模型、插件 | 开局限制候选身份时重新计算列表，失效选择须重选，不能把角色提示词当公开介绍 |
| Session | 固定世界修订、User、默认配置及各 Thread 关联 | 关闭 Stage 后保留。改名或切换配置不重建历史 |
| Thread 与 Run | 实际输入、输出、工具结果、费用及本轮业务 JSON | 来自平台，业务按关联查询，禁止再维护一套聊天记录 |

### 5.2 建卡和资料读取演练

以《小饭馆》为共同夹具。创建一个可选 User“掌柜”、一个普通角色“店员”、世界书条目 menu、一张封面、两个开局和可选状态 money。正文和指令分开，初值为 100，第二个开局覆盖为 60。

1. 保存草稿时校验标识唯一、引用可解析、资源存在、开局身份集合有效、状态初值类型和范围。错误定位到字段或资源 ID。校验失败不能将草稿发布为可开局版本。
2. 从同一修订创建 S1、S2。初始余额分别为 100 和 60。S1 开局模板只渲染一次，打开、刷新、切换私聊不重复创建消息。首次开局可在历史中展示，不伪造服务商响应或用量。
3. 发送含“牛肉面”的问题。没有工具调用且没有相关历史时，模型只收到节点显式选择的资料目录。连续主动查两次 menu 应有两组独立结果。隐藏角色正文和世界书正文不能因关键词自动进入请求。
4. 给同一个世界新增修订，菜单定价从 20 改为 25。旧 Session 仍返回 20，新 Session 返回 25。切换默认修订或归档世界不会悄悄改变已绑定内容。删除前必须检查引用，保留被引用版本。
5. 从 S1 新建私聊和独立助手 Thread，分别改变其可见历史。私聊只读主线已确认状态，保存关联来源后不随主线的后续改动自动重写。独立普通 Thread 不出现任何会话字段。

### 5.3 管理界面与请求边界

建议的公开操作如下，沿用 06 的错误和修订语义。数据形状由 V2 定义，示例只表达业务意图。

| 操作 | 输入与结果 | 冲突与失败 |
| --- | --- | --- |
| 世界库列表与详情 | 按名称、标签和分页查元数据。详情按修订取公开介绍、封面、可选身份与开局 | 缺资源展示原因，不能自动拿另一个版本的同名文件 |
| 保存草稿与生成修订 | 基础版本、内容和资源引用，成功得到固定 revision | 基础修订失效保留草稿，冲突后不得覆盖 |
| 创建会话 | 带操作键、世界修订、openingId、User、模型、Agent 和插件选择 | 用户确认前内容有变化时重新选择。提交失败不留下孤立 Thread |
| 打开与调整 | 列出会话、打开 view、修订标题和默认配置、建立私聊、归档 | 新配置只影响后续受理。归档与永久删除分开，活动中拒绝破坏性操作 |
| 提交消息 | requestId、sessionId、threadId、input、expectedHead | Session 和 Thread 不匹配时直接拒绝，不能从“当前界面”推断目标 |

### 5.4 产品范围需要明确的决策

- **作品交换。** 建议 V2 支持自身格式的内容导入导出。导入先在临时空间验证清单、相对路径、资源大小和引用闭合，再一次发布不可变修订。失败不影响现有修订。导出只含作品、允许分发的组件与资源，排除用户凭据、会话、历史和模型选择。与创作插件的工作区构建流程分开。是否提供 ZIP 分发、在线发行检查和升级需先确认，未确认项目纳入 13 的差异表。
- **跨会话状态。** 当前确定的是按来源 Run 写回的分支状态。若要提供全世界共享或持续到整个 Session 的可变值，应由 World 明确声明作用域、修订冲突和回退行为。不能把跨会话数据塞进最后一条 Run，也不能从 V1 字段自动推断继承规则。进入状态设计前明确需要保留的作用域，记录产品选择。
- **内容与代码。** 09 可以校验卡内组件声明和静态资源引用。作者代码的执行环境与生命周期由 11 明确。在此之前展示公开描述或缺失提示，不在 Server 任意加载组件代码。

## 六、产品接口、计划文件树与验收

World 的管理和查询接口覆盖 `/v1/worlds`、指定世界修订下的 characters、lorebooks、openings、resources、components，以及 `/v1/sessions/{id}` 的配置修订与 threads。`GET /v1/sessions/{id}/view?threadId=…` 在 06 的同一读事务中增加绑定、已启用贡献、数据与相关辅助 Run 进度。Session 级 SSE 通过映射纳入无 Thread 的子 Run 和主线数据更新，过滤后仍使用全局游标。

```text
新增  /apps/web/src/pages/{worlds,sessions}/、/packages/protocol/src/{world,session}/  管理、开局和公开契约
修改  /apps/web/src/host/、/package.json                      Session 快照、订阅与产品启动
新增  src/world/{definitions,characters,lorebooks,openings,resources,components}.ts  核心业务
新增  src/world/{session,bindings,context,tools,memory}.ts  多 Thread、快照、资料读取
新增  src/world/storage.ts、src/app/{server,world-http,resolve-session}.ts  业务库、产品装配及接口
新增  /tests/e2e/world.*、test/world/revisions.test.ts           修订、开局与管理页验收
新增  test/world/{creation,thread-scope,materials}.test.ts  创建、私聊和资料
新增  /docs/runtime/agent-server-world.md                    产品运行与数据语义
修改  src/app/{http,receipts,sse}.ts、package.json           产品入口和请求解析，保持独立入口可构建
修改  /docs/runtime/agent-server-http.md                      Session 请求形态与查询
删除  无
```

同卡建两个 Session，使用不同定义、User 和模型。在同一 Session 并发主线与两条私聊，验证无串线。开局模板只执行一次，开局中不支持的变量明确报错。用有关键词但无工具、重复同参工具、运行中改卡三组用例检查实际模型请求。回退时保留业务与平台表，修复后按绑定恢复，不能用删除会话或重跑推理修复映射。

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 涉及，业务表 | 涉及，核心 World | 涉及 | 不涉及新增框架 | 涉及，模板与资源处理 | 不涉及 |
