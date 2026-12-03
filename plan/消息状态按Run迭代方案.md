# Run 状态快照与全局作用域切换

基线 b9a3df8。目标版本采用 SQLite v24、世界卡 spec_version 0.5、预设 config.schemaVersion 5。新版本面向新工作区，公开状态域统一为 global、session、run。按[实施任务](消息状态按Run迭代实施任务.md)同步发布 Server、SDK、Web、桌面和移动端资源。

## 核心规则

每个 Run 持有一份完整快照。继承只发生在**创建或重做时**，通过复制同一会话紧邻前一轮的 state 完成。按 page_key 确定轮次顺序。读取时只读目标行；写历史轮只改目标行。两轮即使数值完全相同，也各自拥有快照。

删除 entries.state。runs 增加可空的 state TEXT 列，约束为 SQL NULL 或合法 JSON 数组。沿用 [{id,value}]、业务键、嵌套结构和根值校验。读到 SQL NULL 或 [] 都返回空快照，新写入统一用 [] 表达空。某个已声明根的值为 JSON null 时仍保留该记录。查询不存在的 Run 返回 RUN_NOT_FOUND，与存在但状态为空的 Run 区分。

| 操作 | 写入规则 |
| --- | --- |
| 开场 R0 | 用世界卡 data.state.run 的全部声明根及默认值初始化，再应用 opening.state 的整根覆盖。只有声明覆盖的根改值。无 run 根时写 [] |
| 创建 R1 | 在创建 Run 的同一事务中读同会话最新 Run 的 state，将完整值写入 R1。前一轮为 NULL 或 [] 就写 []。有声明根的正常会话从 R0 开始一路复制，零输出也有完整初值 |
| 读取 R1 | 只读 R1.state。省略 runId 时按当前会话最大 page_key 选一行。历史写入不会令已有后续 Run 的读数变化 |
| 模型成功结束 | 从本轮快照开始，按原顺序应用合法状态更新。有实际变化才覆盖整份快照，和回复、能力处理记录、计量及终态一起提交 |
| 无状态更新、失败、停止 | 保留本轮受理时已保存的快照。摘要和流式输出不推进状态。部分回复沿用既有保存规则 |
| 手动更新 | 拿现有会话写许可校验，更新当前轮或指定历史轮。后续新建轮复制其直接前驱的当时值。外部 API 批量更新仍按行提交 |
| 重做最新生成轮 | 保留 runId 和原输入，在重置事务中重新复制直接前一轮**此刻**的完整快照，清理本轮旧产物，再重新执行。重置回滚恢复旧快照；受理后失败保留重新复制的初值。作者开场不参与重做 |

例：R0 金币 10 → R1 复制 10、结算为 7 → R2 复制 7。手改 R1 为 5 后，R2 仍是 7；此时新建 R3 会复制 R2 的 7。若 R2 还是最新轮且点击重做，则 R2 的起点变成 5。若直接前一轮为空，即使更早一轮为 10，也复制空值。

## 服务端与状态接口

- **持久化。** SessionRepository 将开场初始快照写入 runs；普通受理与重做仅查同会话的直接前驱一次。在持锁的事务内完成复制，禁止按 state IS NOT NULL 向前扫描。增加按 sessionId、runId 读取/更新 Run 快照的方法，移除 Entry 类型、插入参数和仓储中的 state 字段。父条目及 tip 继续用于消息排序。[会话仓储](../apps/server/src/modules/sessions/repository.ts)
- **上下文与结算。** 叙事在受理后捕获本轮状态，帮答捕获最新轮状态。后处理传 runId 及获准的根，沿用已有字段校验。状态计算不再传 parentId；助手消息的 parentId 保持消息链语义。落库失败回滚本次候选状态。capabilities.stateUpdate 记录模型处理结果，用于回放或提示，读取有效值直接访问 runs.state。[叙事执行](../apps/server/src/usecases/narrative/execute.ts)
- **接口。** 保留 POST /api/v1/state/query 与 /update。第三域使用 {scope:'run',sessionId,runId?}，省略 runId 由 Server 取最新轮。指定其他会话的 runId 或空会话无目标返回 RUN_NOT_FOUND；对已有空快照按现有 paths 约定返回空集合或缺值行。旧 scope、旧 entryId 按严格请求结构拒绝。global/session 的读写和校验照常。
- **事件。** 重做先比较重置前后最新轮状态，发生差异才按现有顺序发布。成功结算、手动更新也是提交后发布已有 state.changed，scope 改为 run，保留 path、value、整域替换及当前状态变更语义。改历史轮只改该轮，当前轮无变化时不广播成当前状态变化。读取历史轮的组件可在自己的写回执后刷新。
- **SDK。** 默认 useSRState('coins') 操作当前轮，历史视图用 useSRState('coins',{scope:'run',runId:run.id})。Host 仅绑定 sessionId，SDK 不用 tip/entryId 拼状态请求。空闲切换到新轮、刷新和连接恢复时读取当前快照，本地写入和 state.changed 更新视图；指定历史轮可显式 refresh。预览仍只暴露既有只读全局状态。

查询当前金币用 `{"scope":"run","sessionId":"s","paths":["coins"]}`。修改 R1 用 `{"scope":"run","sessionId":"s","runId":"r1","updates":[{"path":"coins","value":7}]}`。

## 世界、模型与端侧契约

| 表面 | 新契约 |
| --- | --- |
| 世界定义 | data.state.run。opening.state 仍为 [{id,value}]，校验目标改为 run 根。开场配置里的空覆盖数组表示采用声明默认值 |
| 模型提示词 | 叙事、帮答、角色及世界书 EJS 使用 state.run；保持声明顺序和 id/type/value/description/rules。load.when 的受限语法同步改为 state.run['coins'].value |
| 授权与诊断 | 按当轮捕获的 run 快照与启用的能力决定可写根。SDK StateScope、stateScope 诊断、状态清单和 world.stateRoots.run 使用 run。模型协议保留 <state_update> 与 path/value/reason |
| 管理与舞台 | 状态浏览器、开场预览、预设编辑器提示、三语文案与作者示例统一称“轮次状态”。messageId、Run.messages、message.deleted、角色 user/assistant 和消息附属数据保留原义 |
| 内置发行 | 两个内置预设与两个世界 ZIP 全部按新协议修改、打包、实际导入；检查小饭馆 InnStage.tsx、黎安 world.json 和 CharacterOpening.tsx、Handbook.tsx。manifest 保留稳定安装 ID，更新对应发行文件。世界查询与远程更新只接受新卡版本 |

## 新格式发布边界

新版从发行入口移除只通往旧格式的 db:upgrade-context、db:upgrade-world-resources、db:upgrade-world-prompts 和 world:convert-04；对应工具与测试在旧版本仓库仍可取得。新启动只创建空工作区或打开格式匹配的 v24 工作区。旧库、旧卡 0.4、旧预设 v4 直接返回不兼容错误。旧数据保留在原位置，新版不自动删除或覆盖。部署和移动/桌面发行文档说明如何选择或初始化新的数据目录。本次移除旧状态域、运行时回退、自动数据迁移、旧格式转换与兼容层任务。内置制品属于项目发布物，直接更新其作者源/包内文件。自定义作品需由作者准备符合新契约的版本；新版不会解析旧源码并替换它。

## 实施文件范围

下列新增、修改、删除为计划范围。仅做状态模块及其直接调用方的变更，运行控制接口和助手消息 ID 独立处理。

```text
.
├── apps/server/src/
│   ├── infrastructure/database/schema-v24.ts                       新增 · 独立的新库基准，runs.state 与新卡版本
│   ├── infrastructure/database/schema-v{19,20,21,22}.ts             删除 · 退役旧 DDL 链
│   ├── infrastructure/database/{connection,connection.test}.ts      修改 · 新库创建、精确打开、旧库拒绝
│   ├── modules/sessions/{repository,service,types,run}.ts           修改 · 建轮复制、当轮结算、重做恢复；删除 Entry 状态读写
│   ├── modules/state/{initial,service,snapshot,patch,when,types}.ts 修改 · 三域、完整快照和校验
│   ├── modules/state/message-updates.ts → run-updates.ts            重命名 · 模型轮次状态更新
│   ├── modules/worlds/{validation,parser,service,update-validation}.ts 修改 · 0.5 与开场覆盖
│   ├── modules/presets/{schema,repository,service,default}.ts       修改 · v5 与新变量
│   ├── usecases/{create-session,state}.ts、routes/state.ts          修改 · 初始化、查询、更新
│   ├── usecases/context/{capture,prepare-reply-assist,capabilities}.ts 与 stages/materials/state-material.ts
│   │                                                              修改 · 捕获快照及授权根
│   ├── usecases/narrative/{execute,regenerate}.ts、postprocess/{processor,state-update}.ts
│   │                                                              修改 · 按轮结算、重置与事件
│   ├── usecases/world-updates/{apply,read}.ts                      修改 · 发布兼容版本
│   └── testing/{fixtures,run-fixtures,reader-contracts}.ts、相关 *.test.ts 修改 · 新库与正式链路回归
├── packages/sr-sdk/src/{state-validation,state-reference,when-expression,stage-contract}.ts
│   packages/sr-sdk/src/stage/{runtime.ts,context.tsx}              修改 · 三域、条件、默认/历史状态目标
├── apps/web/src/{stage-host,features/state,features/worlds,features/presets,i18n/locales}/
│   apps/web/tests/                                                 修改 · 舞台桥、管理界面与契约验证
├── data/initial/{presets,worlds}/、data/initial/manifest.json      修改/替换 · 两个预设、两个新世界 ZIP，删除对应旧制品
├── scripts/{upgrade-*-db,convert-world-prompts,upgrade-world-prompts.test}.mts 删除 · 旧格式工具和用例
├── package.json                                                    修改 · 移除旧命令及退役测试入口
├── scripts/{world-card*,session-stage.test.mts}、docs/world-card.json 修改 · 校验、打包、示例和联验
├── docs/{creator,reference,runtime,sdk}/、deploy/README.md         修改 · 新格式、状态语义、全新工作区启用
├── AGENTS.md、apps/{server,web}/AGENTS.md                          修改 · 核心模块契约
└── plan/消息状态按Run迭代{方案,实施任务}.md                         方案与验收
```
