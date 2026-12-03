# SR 全局可编程插件系统实施任务

配套[技术方案](SR全局可编程插件系统技术方案.md)。以下是待实施工作，当前交付为评估与设计。文件树中的新文件名是建议落点，已有路径以当前工作树为准。

## 交付顺序与验收

| 任务 | 依赖 | 可独立交付的改动 | 合并或开放条件 |
| --- | --- | --- | --- |
| T1　锁定现状与基线 | 无 | 在既有函数测试加入兼容样本。记录空插件、四能力、长历史、多会话、取消场景的延迟和资源基线。形成旧 v4 预设、v23 数据、v22 VN 升级输入与第三方示例 fixture | 基线可从临时数据根重复执行；列清每个旧入口的正文、run、状态、旁注及 SSE 顺序。保留 Android 当前开发工作树 |
| T2　拆开准备与提交 | T1 | 从 execute 的事务体提取「冻结输入 → 准备结果 → 校验/提交 → 收据」。保留现有原生处理器，对状态变更留宿主同步终裁。先使用零外部插件运行 | 插件计算位置可替换为异步函数。事务体内无 await、RPC 或用户代码。tip 冲突、保留部分输出、取消、再生接续、写锁、metrics 和提交后通知逐项等价 |
| T3　清单与预设节点 | T1 | 发布无 Node/React 依赖的清单和类型，接入 plugin:check。定义 main.js 注册 Hook 与选择器的接口，清单声明权限上限；实现 v5 的 kind=plugin、presetType、默认锚点、保存顺序、模型协议与 tool 双绑定；制作独立示例包 | 校验预设类别、锚点有效性、同锚排序、重复节点、缺包往返与非活动模式；用户调整顺序和 prompt 后不受升级影响。v4 旧节点和同名 custom 行为分别验证 |
| T4　执行器原型及跨端探针 | T3 | 实现隔离 guest 的加载、注册、invoke、cancel，校验注册节点归属、权限上限和选择器，独立的 RPC 分帧/长度检查、快照投影、截止时间和回收。比较原生/QuickJS Worker/进程 IPC，各端记录可用后端 | 在临时凭据、数据根和两个 session 下验证白名单、内存上限、超时回收、队列公平、旧回包丢弃，产出冷/热延迟、峰值 RSS、平台差异。原型达标后再确定最终限额 |
| T5　安装、授权和消息数据 | T3，可与 T4 并行 | 增加安装/授权记录与 plugin_message_data 的迁移；实现本地安装、验证、启停、回退和卸载；给定确切消息 ID 按节点读数据，复用官方旧键 | 验证断点恢复、幂等安装、同名异会话隔离、精确消息所有权、空数据和坏数据、删除级联、撤权与升级扩权。卸载后历史可读。通用 KV 不进入本期 API |
| T6　两种提交入口与一次结算 | T2–T5 | 通过真实叙事 submit 接入 sr-jsonl-v1 流分离、节点具名 handler、暂存、事务及提交收据。为未来 Agent 建立函数级 tools 编译与调度契约样本（实际 Agent 执行器单独交付） | 同一节点可独立用尾部记录或具名 tool call 产生相同数据；回传匹配 call ID 的回执。Agent 样本多次修订只提交最终草稿；误发文本、重复调用、取消、再生和迟到回执不得双写。模型不支持 tools 时可定位错误 |
| T7　候选上下文与首个官方插件 | T2–T6 | 捕获时批读自有消息数据；在每个候选渲染预设后、组装前执行 `context.afterPresetRender`。按 main.js 的选择器构造 ctx 并验证 messageAppends。先迁行动建议，再用 example/scene-note 验证通用性 | 四条历史加新输入跑通预设、模型输出、提交、重开和下轮附文。两个候选分别覆盖渲染文本变化和输入相同可复用。裁掉消息不补选、无重复附文；按提交事件的消息 ID 查询，重连或再生后清理旧按钮 |
| T8　验证状态边界并迁移其余官方包 | T7 | 先接入官方叙事状态更新插件，由宿主逐行裁决、整体结算；再迁立绘、VN，保留旧标签与 v5 插件节点的互斥兼容映射 | 普通插件不能提交状态提议。验证开局初始化、已有状态继承、越权行被拒、有效行与正文同事务、失败或取消无状态副作用。验证旧节点关闭时仍能识别旧标签、坏标签局部失败、旧 VN 播放和立绘原素材；验收后清理重复处理器 |
| T9　组件、世界依赖和管理入口 | T3、T5，和 T7/T8 可分开推进 | 迁移官方组件源到版本化包，保持六个限定导出、救援根和原入口。实现世界依赖校验、只读服务、固定 Host 插槽和独立插件文档/桥，添加设置页状态与授权详情。Desktop/Android 用本机受信文件选择管理安装 | 无代码包也能安装、预览和使用。老卡旧导入、主题、详情 FIFO、素材引用正确；拒绝跨 frame、过期端口和未声明字段，私有内容无法出现在预览及公开事件。缺包时能定位与救援，安装后重试无需重导世界 |
| T10　打包、恢复和开放第三方 | T4–T9 | 接入 Linux 部署、桌面安装包及 Android 隔离后端，清单驱动复制 runner/引擎/官方包。加入平台能力探测、恢复模式、性能和泄漏检查，更新维护文档、作者 SDK 和 AGENTS.md | 每个平台单独记录「官方包可用、外部 JS 隔离通过、组件视图可用」三项结果。按技术方案门槛判定开放范围，演练暂停、坏包启动、回退兼容版本、迁移失败恢复备份 |

**依赖决策。** T2 与 T3 可并行。T4 如发现 Android 进程/IPC 或打包限制，先完成同规范官方包与静态组件验证，同时为该端维护 `externalRunnerUnavailable` 状态；不能以开发机上的 Worker 成绩替代真机验证。若 T7 必须依赖插件名称特判、全量上下文或直接写库，先修正宿主接口再开展其余迁移。针对 hook 与节点协议的公开承诺以 T7 的端到端结果和 T8 的兼容样本为准。

## 计划变更文件树

标记「新」「改」「迁」「删」描述计划范围。大括号列同目录文件；测试与业务实现优先邻近放置。删除均发生在对应替代路径通过兼容测试之后。

```text
SillyRealms/
├── AGENTS.md、README.md                              [改] 发布时记录平台边界、运行/恢复入口
├── package.json、pnpm-lock.yaml                      [改] plugin:check/管理命令与新工作区包引用
├── packages/
│   ├── sr-plugin-sdk/                                [新] manifest 与可编程 SDK，不导出宿主内部对象
│   │   ├── package.json
│   │   └── src/{manifest,protocol,index}.ts          [新] schema、受限注册/返回类型、版本协商
│   ├── sr-sdk/src/{preset-nodes,stage-contract}.ts    [改] 保留官方节点、增加公开组件引用/事件类型
│   ├── sr-sdk/src/stage/{context,runtime}.ts*        [改] 消费权威正文与受控组件插槽
│   ├── sr-sdk/src/world-document/                    [改] 校验可选的世界插件依赖及往返
│   └── sr-ui-compiler/src/{stage-package,modules,loader}.ts
│                                                     [改] 从可信清单派生官方导出，独立包限制模块图
├── data/
│   ├── initial/manifest.json                         [改] 五个发行包及其不可变文件/摘要索引
│   ├── initial/plugins/sillyrealms/                  [新] 受信发行源，版本目录与本地安装规范相同
│   │   ├── action-suggestions/1.0.0/{plugin.json,main.js}
│   │   ├── character-sprite/1.0.0/{plugin.json,main.js}
│   │   ├── vn/1.0.0/{plugin.json,main.js}
│   │   ├── state-update/1.0.0/{plugin.json,main.js}
│   │   └── stage-components/1.0.0/{plugin.json,components/*.tsx}
│   ├── components/sillyrealms/stage-components/*.tsx [迁] 六个源文件迁到官方包；保留旧导入/HTTP 别名
│   └── plugins/<owner>/<name>/<version>/             [新，运行时] 安装后的只读包；不提交本机安装内容
├── examples/plugins/scene-note/{plugin.json,main.js} [新] 可通过 CLI 验证的最小第三方示例
├── scripts/
│   ├── plugin.mts                                    [新] 本地包检查/管理 CLI，复用安装逻辑
│   ├── bundle-runtime.mjs、runtime-surfaces.ts         [改] 随包资源、隔离文档与固定 runner 入口
│   └── world-card.mts                                [改] 区分依赖声明校验与本机可用性
├── apps/server/
│   ├── package.json                                  [改] 使用共享插件协议
│   └── src/
│       ├── app.ts、services.ts、usecases.ts、server.ts [改] 组装注册表、读接口、生命周期与关闭顺序
│       ├── infrastructure/
│       │   ├── database/{connection.ts,schema-v24.ts} [改/新] 精确旧版校验、插件表、事务迁移
│       │   ├── initial-data/catalog.ts                [改] 校验受信包清单
│       │   └── plugin-runtime/{runner.mjs,client.ts,limits.ts}
│       │                                             [新] 固定执行入口、IPC、限额和调用撤销
│       ├── modules/
│       │   ├── plugins/{catalog,grants,storage}.ts    [新] 包索引、安装授权记录和消息附属数据
│       │   ├── sessions/{output,run,repository,service,types}.ts
│       │   │                                         [改] 逐键保存读取、公开过滤、再生及确切条目回放
│       │   ├── components/service.ts                  [改] 兼容现有官方读法，新增按公开导出取资源
│       │   ├── presets/{postprocess,schema,types}.ts  [改] v4 兼容、插件引用与声明式节点
│       │   └── worlds/service.ts                      [改] 世界依赖投影及更新前检查
│       ├── usecases/
│       │   ├── plugins/{install,dispatch,events}.ts   [新] 原子安装、节点处理调用、提交后通知
│       │   ├── initialize.ts、world-updates/          [改] 初始化与更新前解析依赖，保留原版本
│       │   ├── narrative/{index,start,execute,model-call,types,events,regenerate}.ts
│       │   │                                         [改] 保持现有准入、冻结版本、停止、收据与保留兼容
│       │   ├── narrative/settlement.ts                [新] 同步校验、提交与结果收据
│       │   ├── narrative/postprocess/{processor,stream-splitter,parser}.ts
│       │   │                                         [改] 固定新协议尾部、旧标签兼容、按节点分派
│       │   ├── narrative/postprocess/{action-suggestions,character-sprite,vn}.ts
│       │   │                                         [迁/删] 业务规则迁至对应包，移除重复入口
│       │   ├── narrative/postprocess/state-update.ts [改] 迁出提取规则，保留受信领域意图裁决
│       │   ├── narrative/plugin-tools.ts            [新，契约适配] 生成 tool 定义，校验调用身份、参数和回执
│       │   └── context/{capture,candidate,prepare,types,capabilities,stages/assemble/index,stages/model-notes/index}.ts
│       │                                             [改] 快照批读、候选渲染后按授权选择数据、附文合并与预算
│       └── routes/{narrative,plugins}.ts              [改/新] 保留原受理契约、只读索引/按授权读消息数据
├── apps/web/
│   ├── entry-policy.ts、vite.config.ts、plugin-frame.html
│   │                                                 [改/新] 隔离文档、构建清单与独立策略
│   └── src/
│       ├── plugin-frame.tsx、stage-host/PluginSlot.tsx [新] 固定插槽、组件实例通道与卸载
│       ├── stage-host/StageHost.tsx、transport/session-events.ts
│       │                                             [改] 接入可信宿主、区分公共事件与管理状态
│       └── features/{settings,presets,worlds}/        [改] 授权详情、能力选择、依赖诊断和缓存键
├── apps/desktop/{scripts/build.mjs,src/main.ts,src/service.ts}
│                                                     [改] helper 打包/监管与管理窗口授权
├── apps/android/
│   ├── scripts/{build,verify-runtime}.mjs             [改] 嵌入资源与宿主检查
│   └── app/src/main/{AndroidManifest.xml,java/com/sillyrealms/android/}
│                                                     [改/新] 隔离 Service、受限 IPC 与本机包选择
├── deploy/{static.mjs,nginx.conf.template,README.md}  [改] 插件文档路由、受限 runner 与恢复入口
├── docs/
│   ├── reference/plugins.md、sdk/plugins.md          [新] 作者规范、SDK、完整示例与错误
│   └── runtime/{server-narrative,server-events,server-http,web-runtime,desktop,android}.md
│                                                     [改] 已实现的数据/生命周期契约与各端支持表
└── apps/{server,web,desktop,android}/…               [改/新] 以下验收场景纳入各自现有测试入口
```

## 验收场景与执行方法

1. **老档与发行物。** 用临时数据根从空库、精确 v23 和带旧 VN 值的精确 v22 分别打开。校验数据库完整性、五个官方包、v4 自定义同名节点、世界 0.4、六个官方导出和恢复模式。迁移过程中出错后复开，核对版本、授权、旧档和重新安装行为。涉及新 schema 时禁止用日常工作区充当测试样本。
2. **真实入口的等价性。** 用已有 usecase、路由函数与仓库自带的可控制模型输入发起 submit/regenerate/stop。对比 HTTP 202、run.created、存储正文、模型请求、终态 SSE 和重读。逐个覆盖正常、仅部分输出、错误标签、超时、tip 变化、取消发生在最终快照与提交之间、损坏单项存档、二次生成迟到回包。开局、手改和帮答应有独立断言。
3. **官方能力与第三方。** 对四项能力做合法/缺失/坏标签、预设关闭仍输出、空与部分成功样本。立绘保留当时素材，VN 保留精确原文，状态只提交已授权行。另装示例包，从无代码改动的宿主完成「新协议分离 → 持久化 → 查询 → 下一轮旁注」。卸载后打开历史，再安装才恢复相应投影。撤权并发、压缩多候选、同一条目被裁掉都要有断言。

   **候选 Hook 样本。** 小饭馆 m1–m4 后提交 m5。逐字段断言三种选择器的组合、未选择字段省略、无输入为 null、未启用节点缺键、空渲染保留空字符串、无自有记录为 null。拒绝读取未授权节点、选择 context 标记、写入未交付的消息 ID、替换消息或删除节点。候选激活改变 worldState 渲染文本时，处理器须收到新文本；候选裁掉 m4 时不补选，附文退出模型预算。检查超时只影响该插件，摘要、激活、存档和公开 UI 均不含模型附文。

另验两种模式：示例节点的编辑后 prompt 均出现在保存位置，只有裸模型收到尾部协议，只有 Agent 收到 tools；工具参数经同一业务函数，终审后一次提交。将 Agent 函数级契约验证与未来真正的多轮模型调用分列报告。覆盖跨 chunk 保留标记、尾部坏行混入正常行、新 JSON 字符串中包含旧标签、带旧标签的 Agent 文本与真实 tool call 同时出现。

4. **权限和负载。** 测试 runner 崩溃、死循环、内存/IPC 上限、队列满、停用期间迟到响应、两个会话、两个插件及带伪造 scope 的桥调用。用测试用的凭据标记断言该值从未进入 IPC、组件数据、公开事件或诊断。私有插件事件禁止广播到原 SSE。记录候选数、有效输入变化次数、缓存命中、实际 RPC 次数和整轮耗时。记录无插件、1/5/压力插件冷/热与并发下的耗时分布及内存上限，报告设备、构建与样本数。
5. **组件、运维与平台。** 在现有编译器和 Web 函数测试里验证限定导出、缓存、旧导入及端口撤销。分别在 Linux 单服、打包后的 Windows/macOS 和 arm64 Android 真机检验数据根访问限制、runner 终止、资源载入、导航及管理通道权限；Android 宿主脚本检查与设备测试分列。演练单包回退和安全恢复模式，记录哪些平台具备第三方 JS 执行条件。

日常合并先运行既有函数测试、`pnpm typecheck`、`pnpm lint`，再运行 `pnpm test` 和相关包的构建测试。开发阶段无需启动整套服务或搭建 mock E2E；面向用户发布时另以实际发行产物完成隔离及设备验证。此任务清单中的验收项尚待实施。
