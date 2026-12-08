# SR Server 业务域重组实施任务

配套 [技术方案与计划文件树](SR-Server业务域重组技术方案.md)。下表保留实施顺序和验收条件。

| 顺序 | 实施内容 | 完成条件 |
| --- | --- | --- |
| 1 | **建立基线。** 以实施时的工作树记录 Server typecheck、lint、函数测试结果。用现有 createApp 测试夹具取得有序的 method/path 清单，保留关键鉴权、状态码、响应形状和流式行为用例。列出旧入口的运行时、类型、动态加载、JSDoc、命令字符串和相对资源路径消费者 | 有可复查的迁移前结果。已区分原有失败和迁移回归。worlds、plugins 等正在开发的内容随实际基线迁移 |
| 2 | **先让架构检查认识新布局。** 在现有 eslint.config.mjs 中把路径解析成域属主和文件角色。迁移期识别旧路径与新路径，跨布局按同一属主、同一权限检查。每合并一个域就移除其旧入口。扩展 architecture.test.ts 和 reader-contracts.ts | 允许 mount → routes、同域 service → repository、普通 service → 别域 Reader、编排 → 明确注入的写能力。拒绝业务 index 导出 routes、跨域 deep import、完整 service 注入普通 service、repository 别名导出、跨表 SQL、反向依赖和越界 SDK 引用。补 world_tag_order 反例。覆盖 import、re-export、dynamic import、import type 查询和 require |
| 3 | **迁装配与技术叶子。** 拆分 create-app/mount，移动 server/services/usecases 及通用错误、传输工具、纯共享契约和测试。抽出 session-access 绑定与 admission，域路由暂按实际迁移进度接入 mount。同步修正源码 dataRoot、CLI 的 import.meta 判定/相对引用、desktop/android/deploy 的入口和 stop 进程识别 | 全部宿主与工具入口可解析。默认 dataRoot 指向仓库 data/。挂载清单逐项相同。请求访问检查保留异步复核。构造出的 Cache、EventHub、worldUpdates 和模型目录仍按应用共享 |
| 4 | **迁配置和文件资源域。** 迁 credentials、models（含 providers）、presets、settings、themes、markdown-styles、capabilities。随迁 model-config、模型探测、删除预设、主题导入和 TTS 装配。闭合同批涉及的工具/类型调用方 | 两个模型 URL 前缀、目录来源、模型探测、凭据绑定、预设导入导出、主题补偿、两种 TTS 请求均与基线一致。服务间继续使用只读契约 |
| 5 | **迁 worlds、world-updates 和 plugins。** 保留 world detail 投影、更新单实例和文件操作生命周期，迁插件安装、Run 查询、保留块解析及原有测试。release/world-card 工具走新公开入口。把外部测试需要的 fixture 通过 testing 提供，portrait 集成测试改经应用的 `/api/v1/plugins/install` | 手动导入确认、独立副本、覆盖保留 ID、版本申领/应用和文件回滚通过。world-card 校验、打包与发布工具的入口可加载。插件重装、KV、Run 记录和工作树已有的 stage 投影仍通过对应契约测试 |
| 6 | **迁 sessions、state 和 initialize。** 先迁 schemas、Reader、持久化与 service，再迁创建会话、逐项更新及启动播种。迁同名类型时区分底层创建输入与带 openingId 的命令。源码恢复/监听归 app，initialize 接收绑定后的事务及资源安装能力 | 两域之间不存在运行时入口循环。StateService 只能读，更新经 owning service。按技术方案验证会话创建、逐项事务、global 广播、历史 Run、初始化幂等和失败恢复 |
| 7 | **迁 context、narrative 和 reply-assist。** 迁 context 阶段和唯一入口、叙事执行及重生成、帮答受理、叙事分页参数解析。将停止原因 schema/模型原因类型及结果映射按方案一起提取，对照原映射输入与输出，收窄实际操作依赖 | context 可以保存合法摘要和 checkpoint，不能依赖 narrative、其他编排入口、EventHub 或 SSE。验证受理/结算、取消、重生成、过期 execution、摘要成功与失败、插件回调时序、帮答锁和草稿。消费方不通过 index 间接加载 Hono 路由 |
| 8 | **移除旧路径并归档现行约束。** 删除旧根和过渡识别分支；更新两份 AGENTS.md、runtime 及 reference 的实际路径，修正与当前代码冲突的事务说明。复扫仓库的源码、工具、脚本、测试、运行文档；历史 plan 保留当时描述 | 五个生产根及测试根成立。无旧路径的运行时消费者、临时兼容出口或漏迁挂载。附基线比较、通过/失败与未执行项，各项可以追溯到具体测试或命令 |

## 执行和验收细节

- 每批从仓库根运行 `pnpm --filter @sillyrealms/server typecheck` 和 `pnpm --filter @sillyrealms/server lint`。用 `pnpm --filter @sillyrealms/server exec vitest run <本批测试文件>` 运行已选函数测试。架构规则和 Reader 编译断言应在第一次迁文件之前生效，过渡期不对整个目录禁用规则。
- 对域入口的检查区分**调用者角色和所导入的符号**。仅校验路径为 index 无法拦住 `state/service.ts` 对完整 SessionService 的依赖。普通服务可引的跨域值限具名、已公开纯功能；流程之间允许明确的正向调用。针对跨域 barrel 的运行时依赖图检查循环，区分纯 type-only 边和运行时重导出。测试允许检查所属域的内部实现；跨域集成测试从业务入口或 createApp 进入。
- 对照路由清单时用进程内 `app.request` 验证分流，对静态与动态易冲突路径、HEAD、SSE 订阅、两个 TTS 路径做行为断言。路由表相同仍可能挂错依赖。启动文件和 `server.test.ts` 相对路径需要静态核对，涉及真实监听的用例单列，遵循仓库的函数级验证约束。
- 跨包收尾运行 `pnpm typecheck`、`pnpm test:scripts`、`pnpm test:world-cards`，并用 `pnpm --filter @sillyrealms/server exec tsx --test ../../plugins/tests/portrait.test.mts` 检查外部插件消费者。发布工具只验证本地加载和既有测试。保留打包 Worker 的基础设施路径，核对宿主构建入口及 Linux 动态导入。设备、安装包或实际监听未验证时在实施报告中单列。
- 某批出现旧数据读取、锁、事件时序、授权或文件回滚差异时，回退该批代码并以基线用例定位。整个迁移以代码与导入调整为单位，毋须回滚用户数据库。

## 实施验证

基线为 `b65ddbb`。迁移前通过 Server 的 912 项函数测试、仓库类型检查、lint 和 25 项跨包测试。目录、公开入口、挂载和调用方在同一份变更中切换，可整体回退；SQLite schema 版本维持 v33。

| 迁移后检查 | 结果 |
| --- | --- |
| Hono 挂载 | 80 条注册项的方法、路径、顺序与基线逐项相同 |
| Server 函数测试 | 66 个文件、912 项通过，覆盖架构反例和实际业务入口的运行时依赖图 |
| 类型、静态规则、跨包调用 | Server、Web、Desktop、Android 类型检查和 Server lint 通过；启动与停止脚本 18 项、世界工具与会话舞台及插件集成 25 项通过 |
| 嵌入式入口 | 使用发行构建的 external 依赖集合，分别在内存打包 Desktop、Android 的服务入口和两个 Worker 成功 |
| Web 全套 | 189/193 通过。其余四项在基线的独立副本中以相同原因失败：行动建议插件和小饭馆测试读取的源码夹具缺失 |

验证范围包括进程内请求和临时数据库。真实端口监听、发行包安装和设备运行未执行。
