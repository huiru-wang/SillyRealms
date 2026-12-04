# SR 全局可编程插件系统实施任务

配套[技术方案、插件生命周期与 SDK 契约](SR全局可编程插件系统技术方案.md)。以下均为待实施工作。第一批验收以真正的叙事 submit、regenerate、stop 入口和小饭馆样本为准。

| 任务 | 依赖 | 实施内容 | 完成条件 |
| --- | --- | --- | --- |
| T1 契约与基线 | 无 | 定义清单的 main、presetNodes、ui 及后端入口默认导出的 context:afterRender 和 run:afterGenerate。handle 可同步返回或返回 Promise。定义输出匹配规则，以及只读 ctx、文本 edits、扁平标签、Run 草稿及事件。基线为 v5 预设、v26 数据库和世界卡 0.5 | 从真实发送、重做和停止入口固定相同 runId、不同执行身份及旧档读取样本 |
| T2 节点与管理页面 | T1、T9 | 新增 kind=plugin 和默认位置，按 plugin:<publisher>/<name>/<nodeId> 保存和引用节点，保留作者排序、角色及 prompt。插件详情展示安装记录中的 Hook 名；详情按需从 ui/setting/ 解析 ui.setting 并挂载隔离 iframe，通过 usePluginState 返回的 [value, setValue] 绑定插件 KV | 纯 UI 包的详情可正常打开。停用时仍可配置；验证缺省入口、关闭详情、换版和卸载时的端口回收 |
| T3 隔离桥 | T1 | 实现分阶段隔离调用、执行身份、文件、插件 KV 单键 get/set 与后端 runner 禁网，隔离安装检查不需要会话 | 按完整 pluginId 隔离 KV 和文件，同 publisher 下两包也分别隔离，凭据不进入桥；注册与 Hook 均不可直接联网或借桥转发。停止和超时能回收 runner |
| T4 上下文文本编辑 | T2、T3、T9 | 宿主按预设顺序交付本次渲染的只读节点；只有 edits 中指定消息的 content 可变 | 未参与渲染的节点不投递；无输入时 run.input 为 null，存在时保留 input.text。返回整 ctx、增删重排、越界、重复目标、改角色或 runId 时整批丢弃。允许空文本且本候选下标不漂移 |
| T5 块间正文流 | T1、T3 | 在 usecases/narrative/ 新建分流器和分片测试，经 model-call.ts 接入；支持块外 → 块内 → 块外循环，闭合即投递异步任务，同一 chunk 恢复 SSE；最终快照复核 | 逐字符、所有二段切分、多块、未知标签、错闭合、中断及迟到结果均有断言，快照修订后草稿只结算一次 |
| T6 官方插件纵向验收 | T4、T5、T10 | 先实现行动建议，贯通按 runId 查询和提交后事件，状态提议接口定案后再实现状态更新 | 插件结果和 runs.state 同事务。重做立即失效旧建议，同一 runId 上新尝试无建议时显示空。Agent 工具草稿和模型标签产物用同一读桥 |
| T7 官方 VN 与组件 | T6 | 接入 VN 插件、官方组件包和插件预设节点 | 覆盖作者指定的 VN XML 播放和公开组件导入。官方与第三方均按 ui.components 路径末段去掉 .tsx 后的公开名称加载 |
| T8 发行、运营与性能 | T4–T7、T9–T12 | 各端部署验证；发布 SDK、运行文档和 AGENTS.md；演练备份回退 | 独立报告 Linux、桌面实包和 Android 真机，记录闭合到开始匹配延迟、首段可见时间、候选读写量、峰值内存及故障回收 |
| T9 安装检查与生命周期 | T1、T3 | 每个 publisher/name 一个注册行、一个固定安装目录及一份当前安装记录。安装或覆盖时隔离加载 main，校验导出的 Hook、输出匹配规则、包内 JS 依赖及两个 UI 目录的入口与静态依赖图、包来源与摘要 | 每个候选包注册一次，未知 Hook、缺少 handle 或重复标签均拒绝安装；启用、Run 或重启不新增注册。并发更新串行；覆盖失败及重启可恢复，成功后移除暂存和旧包。卸载保留附加数据及来源绑定 |
| T10 两类业务数据与结算 | T3、T9 | 建 plugin_kv、plugin_run_data；宿主在 Run 重置事务内按 run_id 清除所有插件结果，提交后沿用新执行事件使组件缓存失效；Run 删除走外键级联 | 验证四张表中仅 plugins 存软件版本，Run 结果按 data_version 解码、详情与 Hook 读写同一插件 KV、JSON 值类型往返、Run 级联、会话删除清理、卸载保留 KV 与历史轮次数据、同一 Run 重做失败/取消、迟到旧回包、显式 JSON null、跨会话拒读，事务失败无提交事件 |
| T11 逐插件执行审计 | T2、T4、T5、T10 | 在 `plugins.settings_json` 中按键更新 `hookAuditEnabled`，开启写 true，关闭移除该键，保留其他宿主设置，新增 plugin_hook_audit。接入两个 Hook 的派发、完成、启动恢复与宿主管理页的查看、筛选、清除 | 默认关闭且无正文复制或落库；每个受审监听器恰有一行。按 Run 查看最近一次已受理执行的节点修改，执行指标存入 metrics_json。将审计清理接入 T10 的同一重置事务；迟到回包只按 invocation_id 更新 pending 行，尾删 Run 级联清理 |
| T12 GitHub 安装与 OTA | T9 | 接受公开仓库与 Release 链接，获取稳定 Release 附件，与本地 ZIP 复用安装校验。宿主启动后后台检查一次，用户可在管理页应用可用更新 | 覆盖仓库重复引用、tag 与清单不符、附件缺失或摘要不符、仓库来源变化、同版、旧版、离线、限流及检查后目标变更。安装失败继续提供旧包，停用项更新后仍停用；本地未绑定源的包跳过 |
| 后续：清理插件数据 | T9–T11 | 为已安装和已卸载插件提供独立清理入口，展示 KV、私有文件、Run 结果和审计的影响范围 | 相同 publisher 的两个插件使用相同键名也可独立清除。覆盖清理时在途写入、会话缓存失效、部分失败后重试；用户正文和世界状态保留 |

## 小饭馆验收样本

- **渲染。** 宿主候选有六个节点，行动建议选择 context。历史 m3 属于 r1，用户 m4 属于本轮 r2。Hook 收到本次渲染的六个节点，仍可通过 run.input.text 读到 m4 原文；通过 runData.get("r1") 取历史建议，仅回传下标 2 的新文本。第二个插件看到新值，指定未交付节点的 edits 整批丢弃。强制触发多轮滑窗试算或滚动摘要，断言每次构建只执行一次该监听器，编辑随所属历史保留或裁掉。
- **流式。** 投喂 `店主把面端上桌。<sr_ext_actions>["尝一口"]</sr_ext_actions>窗外的雨停了。<sr_ext_state_update>{"path":"coins","value":12}</sr_ext_state_update>客人起身。`。公开文本严格等于「店主把面端上桌。窗外的雨停了。客人起身。」。暂停第一个宿主匹配任务，仍须收到中间正文并开始处理第二块。替换成未知合法块、错闭标签、未闭块、半前缀停机及供应商改写最终快照，分别核对 UI、入参与存档。
- **重做。** 首次提交 r2 建议后，重做保持 r2、预留新助手 ID。宿主在同一重置事务中清除 r2 的全部旧插件结果与审计，包括已卸载插件的行。事务提交后通知 UI 失效；回滚时两表均保留原行。无需插件清理回调，其他 Run、配置 KV 和私有文件保留。新尝试停止、提交失败或未返回 data 时不复活旧行。按相同 runId 重查，忽略旧请求返回的 UI 数据和已撤销的插件草稿。
- **单次回调。** 同一插件只注册一份定义。每个导出的 Hook 绑定一个 handle。把多个标签折入一次输出调用，验证只订阅一种 Hook、同时订阅两种、压缩、停止、同一 Run 重新生成及审计关闭时的计数。
- **安装与展示。** 安装或升级时从 main 默认导出读取 Hook 名和匹配规则，随摘要保存。安装检查不调用业务 handle。详情和运行调度使用同一份注册信息，再启用时重新绑定处理函数。纯 UI 或预设包可省略 main。
- **管理页面。** 从桌面侧栏和手机抽屉打开「插件」，导入本地包后默认停用并定位到详情。覆盖窄屏返回保留列表位置、启用失败重试、setting 失败时宿主操作仍可用、升级显示版本变化、卸载提示数据保留，以及调整执行顺序只影响新 Run。
- **预设与会话。** 从预设节点的来源跳转到插件详情，分别操作「启用此提示词」和「启用插件」，验证对 prompt 与 Hook 的影响。两包各声明 actions 时可以分别添加，同包重名时拒绝安装；同一预设重复添加同一完整 ID 时拒绝。升级保留同 ID 的作者配置，节点改 ID 或卸载后，原记录保留并显示来源缺失。用小饭馆会话验证行动建议出现在回复下方。
- **详情配置。** 已安装的行动建议插件保持停用。详情入口 ui/setting/Setting.tsx 相对导入私有 SettingsForm.tsx，表单通过同一详情配置桥读写。打开详情，缺失键显示默认值 3，数据库无新增行；选择 5，同页绑定该键的控件同时更新。保存成功后重新打开及启用插件，详情与服务端 Hook 都读到 5。初读或保存期间均可连续编辑；旧响应不得覆盖新输入。读写失败由宿主右下角通知提示。保存失败时保留更新的待保存值，否则回到最近确认值或默认值。显式恢复默认值后重新打开仍读到该值。对 false、0、空字符串和 JSON null 验证原值往返。
- **开关和归属。** 默认关闭两个插件，运行一轮验证审计表零行且未构造差异。只打开行动建议，验证仅该插件的监听器有记录。派发后关闭仍可结清该行，后续调用零新增。同 publisher 的另一插件、setting、世界组件均不能读写审计记录或开关。升级保留选择，卸载后可查看和清除旧记录，重装默认关闭。
- **上下文审计。** 让两个受审插件依次改写 m3，验证第二个 before 等于第一个 after，实际交付但未修改的节点仅出现 ID。测试无改动、空文本替换、整批非法编辑、压缩裁掉 m3；逐项对照详情里的原文、终态和修改列表。详情明确显示记录属于压缩前渲染阶段。
- **输出与恢复。** 覆盖全文监听、零命中、多次命中、宿主匹配重算和草稿被接纳后 Run 回滚。确认仅最终监听器各写一行，数据库摘要无模型原文或草稿值。覆盖抛错、超时、取消、重复回包、崩溃遗留 pending、审计起始行写入失败、记录清除时回包及同一 Run 重做。检查终态、错误码和 metrics_json.durationMs，恢复后耗时未知时指标为 SQL NULL。若重做只派发了上下文 Hook 就停止，审计页仅有此次受审调用；旧调用的迟到回包不能补回已清行。尾删 Run 或删除会话后，两表对应行均被清除。
- **后端禁网。** 在安装注册和两个 Hook 的实际 runner 中验证无网络桥，插件直连公网、私网、回环、DNS 与直接套接字均被隔离。验证受信宿主模型请求和既有本地 RPC 仍可用。Linux、桌面、Android 各自记录验证结果。
- **详情端口。** 绕过 React Hook 向端口发送请求，合法单键写入只落在绑定的 pluginId。验证伪造 pluginId 无法跨域、未注册操作被拒、直接请求管理 HTTP 无管理身份、直接联网受限，关闭详情、换版本或卸载后旧端口写入无效。未声明 setting 的包仍可打开宿主详情。
- **世界卡导入。** 从舞台和作者预览分别导入 `sillyrealms/action-suggestions/ActionList`，验证使用各自的 SDK。导入同包未导出的 Setting 或直接引用 TSX 路径均失败。当管理页与公开组件相对导入同一个子组件时，世界卡调用 usePluginState 报缺少详情页环境，拿不到 KV 端口。切换到移除该导出的新版本或停用插件后，再次导入不能命中旧缓存。安装阶段覆盖根目录及嵌套路径、缺失默认导出、不同子目录的同名公开组件和越界依赖。从 ui/components/ 加载 ActionList 时递归加载 items/ActionItem.tsx 及其依赖；世界卡直接导入未声明的 ActionItem 或 SettingsForm 时报告未导出。缺失私有依赖时指出导入链。

## 计划变更文件树

```text
packages/
├── sr-plugin-sdk/src/{manifest,hooks,bridge}.ts                   [新增] 包和 RPC 公共协议
├── sr-plugin-sdk/src/react/usePluginState.ts                     [新增] 详情配置 Hook、挂载内共享状态与异步读写
├── sr-sdk/src/{preset-nodes,stage-contract}.ts                   [修改] 插件节点与组件 Run 数据
└── sr-ui-compiler/src/                                           [修改] 按插件 ID、版本摘要与公开名解析模块
apps/server/src/
├── infrastructure/plugin-runtime/                                [新增] runner、资源桥和隔离匹配器
├── infrastructure/{database,initial-data}/                       [修改] 四张插件表、精确 schema 校验、迁移和预置包
├── modules/plugins/{manifest,registry,storage,audit}.ts                 [新增] 元数据、注册描述、业务存储、逐插件审计开关和审计行
├── usecases/plugins/{install,activation,uninstall,updates}.ts             [新增] 安装、启停、GitHub 启动检查与覆盖更新、卸载与恢复
├── usecases/plugins/clear-data.ts                                [后续新增] 分范围清理数据与回收私有文件
├── modules/{presets,plugins,sessions,state}/                     [修改/新增] 预设转换、KV、Run 记录和状态裁决
├── usecases/context/{prepare,diagnostics}.ts、stages/{capture,history,render}/    [修改] 恢复、单次渲染、预算收据
├── usecases/context/stages/{render,assemble}/ [修改] 渲染后 Hook 与最终组装
├── usecases/narrative/{model-call,execute,start,events,regenerate}.ts        [修改] 流式分流、输出冻结、停止、结算与重做时的事务清理
├── usecases/narrative/output-hooks.ts                            [新增] 精确路由、闭合块队列、异步匹配与终态核对
├── usecases/narrative/stream-splitter{,.test}.ts                 [新增] 增量和快照分流、标签边界与分片测试
└── routes/                                                       [修改] 插件数据与管理接口、审计设置、读取及清除
data/initial/{manifest.json,plugins/,presets/}                     [修改/新增] 官方包、节点及默认预设
apps/web/src/app/{App,AppShell}.tsx                               [修改] 插件页路由与导航
apps/web/src/features/plugins/                                    [新增] 已安装列表、详情、排序、GitHub 安装与更新提示、审计开关与记录详情、隔离配置区
apps/web/src/{features/presets,stage-host}/                       [修改] 预设编辑、组件及状态反馈
apps/{desktop,android}/、scripts/、deploy/                         [修改] 可信宿主打包、启动和升级
docs/{sdk,reference,runtime}/、AGENTS.md                           [修改] 实施后交付的开发与维护文档
```

验证优先复用现有函数测试、typecheck 和 lint；迁移测试使用临时数据根。发行验证以各平台实际安装包为准。文档示例验证、运行时代码验证与实机验收分别记录。
