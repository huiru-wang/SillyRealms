# Thread 有效上下文实施任务

对应[设计方案](design.md)。当前只交付方案，以下任务均未实施。按序完成契约、有效范围和接纳验证，再接入会话页面。实施时保留工作区中与本任务无关的改动。

## 任务与验收

### 1. 明确新旧数据边界并收紧契约

- [ ] 确认旧存档采用设计稿中的版本标记选项，还是单独切换数据版本。未决定前用独立临时新库验证主体逻辑，不改用户存档。
- [ ] 统一插件与原生 Provider 的 key、content、retention、dedup 定义。移除 contextRole 配置和透传，宿主从绑定 ID 构造 Context Entry。
- [ ] 验证同名插件、不同 ID、带下划线的二元组、冒号和中文 key。伪造来源、扩展字段、空 key 和非法策略应使来源本次 context 失败，其他来源正常。

### 2. 建立 Threads 有效上下文查询

- [ ] 在正式受理前校验 Context 结构和来源一致性，保留外层 role 与模型消息 role 的区别。按选定版本方案验证旧记录。
- [ ] 复用 effectiveRanges 和固定上界，实现身份、列表和单条正文查询。复用有效范围和归属校验，去重和顶栏返回相同的具名条目范围。
- [ ] 测试无摘要、多轮压缩、保留输入形成的两个区间、锚点失效、同会话不同 Thread、不同会话同名 Thread、删尾恢复及重启重读。确认不读取范围之外的内容。

### 3. 在 Agent 接纳阶段执行两种策略

- [ ] 按需批量加载身份，使用本次调用私有的 Map 和 Set。保留来源顺序、原下标和必选预算优先级，在接纳后标记已见。跳过的项不消耗预算、不进入模型、不写 Entry。
- [ ] 用设计稿判定表验证相同 key 不同来源、直接注入重复、同轮混用、同键不同正文、临时项、无历史 execute、压缩和预算拒绝。单独覆盖本轮判重后才发生压缩的情况。
- [ ] 对照现有空返回、抛错、全部重复、部分接纳、撤销和取消场景验证 RunData 提交。查明跳过原因时不向日志复制原文。

### 4. 迁移实际来源和测试夹具

- [ ] World 关键词资料采用稳定 key 和去重注入，轮次状态采用临时直接注入。移除历史扫描，保留词条选择和批量渲染。验证工具先读取同一 ID 后首次关键词注入仍成功，第二次关键词命中才被去重。
- [ ] 显式技能主文以稳定 key 直接注入，验证原有顺序、预算、来源撤销和同名不同来源隔离。工具返回及引用协议维持现状。
- [ ] 更新示例和测试插件。通过公开 SDK 验证正式与临时路径，旧脚本返回扩展信息时可定位失败来源。独立插件如需升级，在所属仓库单独处理。

### 5. 提供 Host 只读接口

- [ ] 在 Threads 路由实现目标 Thread 的有效列表和单条详情。鉴权遵循现有会话访问与 Host 管理限制。列表不含正文，详情不接受指定历史上界或绕过范围的参数。
- [ ] HTTP 回归覆盖无记录、跨会话、跨 Thread、非 Context、已压缩、列表返回后删尾、未授权绑定和失效条目。验证请求无需启动 Provider、模型或观测。

### 6. 会话顶部展示

- [ ] 使用现有弹层、国际化和视觉令牌。按来源分组并展示实际注入条数，可展开重复 key，逐条查看时间与纯文本正文。
- [ ] 校验进入、关闭、切换会话、生成中、压缩、停止、删尾和重新生成。关闭时无列表请求，展开前无正文请求，过期响应不能覆盖新结果。
- [ ] 真实页面检查桌面与窄屏、浅色与深色、键盘打开关闭和焦点恢复。验证长文本、不可信 HTML、加载失败重试以及空列表表现。

### 7. 运行成本、文档与交付验证

- [ ] 使用现有成本测试方式比较 1,000 和 10,000 轮但相同有效区间的场景，检查查询计划和返回数据量。全直接注入时新增身份查询为零，有去重候选时每个有效区间至多一次批量查询，次数不随 Provider 数增长。验证正文迭代器仍可完整消费。
- [ ] 更新服务端职责、插件契约、存储兼容说明、会话运行时、世界来源、顶部交互与作者示例。注明同轮压缩的时间边界和工具引用行为变化。
- [ ] 在仓库根目录执行 `pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm test`、`pnpm smoke`、`pnpm test:stage`、`pnpm test:product`、`pnpm test:release`，使用隔离数据根并记录实际覆盖范围。用备份副本验证回退，真实数据迁移另行授权。

## 计划文件树

以下为预计触点，花括号合并同目录文件。无计划删除的文件。旧库发布路径确认后再明确对应版本文件。

```text
SillyRealms/
├── packages/
│   ├── sr-plugin-sdk/src/runtime.ts                    修改  插件返回值
│   └── contracts/src/session-events.ts                 修改  Thread 查询结果类型
├── apps/server/
│   ├── AGENTS.md                                      修改  平台与来源的职责边界
│   └── src/
│       ├── api/routes/threads.ts                       修改  列表和详情路由
│       ├── world-provider/
│       │   └── {index,mention,provider.test}.ts        修改  关键词、临时状态及测试
│       └── platform/
│           ├── agent/
│           │   ├── {provider,history,execute}.ts       修改  契约、身份读取与接纳接线
│           │   ├── context/prepare.ts                  修改  严格校验、宿主构造身份
│           │   ├── context/dedup.test.ts              新增  判定表与调用顺序回归
│           │   ├── inference/budget.ts                 修改  判重和预算接纳
│           │   ├── execute.test.ts                     修改  受理和推理验证
│           │   └── testing/fixture.ts                  修改  只读历史夹具
│           ├── plugin-runtime/provider.ts              修改  去除插件名覆盖
│           ├── session-runtime/bind.ts                 修改  来源绑定契约
│           ├── skills/tools.ts                         修改  显式技能主文身份
│           └── threads/
│               ├── {index,record,record.test}.ts       修改  公共读取入口、写入与校验
│               ├── store/entries.ts                    修改  区间内按需选择字段
│               ├── history/{window,transcript}.ts      修改  共用有效区间及历史投影
│               ├── history/cost.test.ts                修改  读取成本回归
│               ├── history/contexts.test.ts            新增  受保护区间与失效测试
│               └── testing/database.ts                 修改  新格式数据夹具
├── apps/web/src/
│   ├── host/stage/StageHost.tsx                        修改  入口与事件刷新
│   ├── host/stage/SessionContexts.tsx                  新增  列表、详情和请求状态
│   ├── host/stage/SessionContexts.module.css           新增  分组、正文与窄屏
│   └── ui/i18n/locales/sessions.ts                     修改  三语文案
├── tests/
│   ├── thread-context.test.ts                          新增  Host 路由与权限
│   ├── product/thread-context.spec.ts                  新增  浏览器验收
│   ├── fixtures/{extensions/index,plugins/index,session-sources}.ts
│   │                                                   修改  示例贡献
│   ├── {agent-threads,model-agent,plugin-runtime,preset-plugins}.test.ts
│   │                                                   修改  平台与插件集成
│   ├── {provider-run-data,skills,world-provider}.test.ts 修改  接纳、来源和工具边界
│   └── release/{extensions,restore,world-provider}.test.ts
│                                                       修改  发行与恢复断言
├── docs/
│   ├── {architecture,authoring,web-ui}.md              修改  职责、作者契约和界面
│   ├── runtime/{plugins,server,session-runtime,world-provider}.md
│   │                                                   修改  接口、时序及各来源边界
│   └── release/cutover.md                              修改  旧脚本和旧存档处理
└── skills/sr-plugin-builder/references/inference.md     修改  作者示例
```
