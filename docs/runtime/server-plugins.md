# 服务端插件与行动建议

在插件页选择「导入安装」上传本地 ZIP，包根目录须含 `manifest.json`。宿主校验包和入口，登记插件并将文件发布到工作区 `plugins/<publisher>/<name>/`，等待安装回调成功、提交 KV 后返回。首次导入的普通插件在安装成功后默认启用，可立即参与下一轮叙事。用户可以在插件页停用，重启保留已保存的启停状态。同 ID 普通插件再次导入时，管理页展示当前版本与导入版本，由用户取消或确认覆盖。同版替换、升级和降级都需要确认。如果只有同 ID 的旧目录而没有安装记录，管理页会提示覆盖旧文件。取消会保留整个目录；确认后按首次安装执行新包的安装回调。初始化或数据库提交失败时保留旧目录。包大小上限 16 MiB，解压总量上限 32 MiB，最多 1024 个条目。

覆盖已就绪插件时保留启停状态、KV、审计设置和历史 Run 数据。已有 Run 正在使用该插件时，需等本轮结束后再覆盖。已就绪的插件使用新代码时沿用原有配置。未完成安装的插件在确认覆盖后执行安装回调。

日常启动只加载数据库已登记的第三方插件。待完成安装在管理页提供显式重试；文件缺失或需更换失败的包时，可以重新导入修正版。其他已安装包的启停及 KV 保留。源码版默认数据根为 `data/`，设置 `SERVER_DATA_ROOT` 后安装包与数据库一起使用新的数据根。

服务端启动时读取 `data/initial/manifest.json` 的 `plugins` 列表。每项声明 `id`、`file`、`version` 和可选的 `official`（默认 false）。文件来自 `data/initial/plugins/`，桌面与 Android 随发行包携带同一批 ZIP。行动建议和角色立绘均作为普通插件首次安装并启用，可在插件页停用或手动更新。

首次初始化按清单核对包内 ID 和版本，将插件安装到可写工作区的 `plugins/<publisher>/<name>/`。同一插件以完整 ID 为准。已安装同版或更高版本时直接加载工作区副本；若同版只剩数据库记录，可从该版本的 ZIP 恢复目录。初始化包版本更高时，按数字版本段及预发布标识比较后覆盖，构建元数据不参与排序。升级沿用已就绪插件的 KV、Run 记录、审计设置及普通插件的启停选择。文件发布和安装记录一同提交，失败时恢复原安装。由发行包安装的官方插件始终启用。

插件目录为 `plugins/<publisher>/<name>/`。包清单的 `main` 指向 ES 模块，入口可以静态相对导入包内 JS 模块，也可以默认导入包内 JSON 文件。入口默认导出的对象登记 Hook。每次 Run 尝试冻结监听器，按完整插件 ID 的 UTF-8 字节升序调用。注册检查和每次 Hook 各使用独立 Node Worker 和 QuickJS 环境。宿主最多同时执行四个插件任务，每个调用包括排队在内的期限为五秒，QuickJS 堆上限为 32 MiB。取消或停用会撤销对应调用。

| Hook | 交付内容 | 返回值 |
| --- | --- | --- |
| `plugin:installed` | 首次注册后调用 handle(SRApi)，仅提供本插件的 kv.get/set | 返回 Promise<void>。Promise 成功后宿主一次提交初始化 KV 并发布插件 |
| `context:afterRender` | 做预算前已渲染的节点及消息，包含当前执行身份与原始玩家输入 | 可返回 `{edits:[{nodeId,messageIndex,content}]}`。宿主整批检查目标。接下来的插件看到已接受的修改，历史原文保留 |
| `output.afterGenerate` | 成功结算并解锁后投递 `{text}`。text 是助手原始 content，含全部保留块 | 通知型 Hook。可返回 Promise<void>，宿主独立等待插件完成；叙事继续运行 |

运行期签名为 `handle(payload, execution, api)`。payload 和 execution 在 Worker 中深度冻结。execution 包含 kind（narrative）、sessionId、executionId、latestRunId、mode（model）和原始 input（消息 ID 与文本，或 null）。latestRunId 在受理时固定。重生成沿用逻辑轮次并更换 executionId。输出 Hook 可声明非空且无重复的 sources，省略时仅订阅 narrative。plugin 为预留来源，当前没有此类投递。

输出 Hook 自行解析全文。滚动摘要、帮答、取消、截断、失败及结算回滚均不会投递。成功尝试在进程内最多投递一次，进程退出可能丢失未完成通知。插件超时或失败可记录审计。流式正文 SSE、最终快照和存档继续隐藏所有保留块。单独的插件输出块无法创建空助手条目。旧 run:afterGenerate 和 match 声明在安装及加载时报告错误。

## 名称和简介的翻译

清单的 `name` 必填，`description` 可选。两者都是默认语言的纯文本。可选的 `locales` 将语言代码映射到包内 JSON 文件，例如 `"locales": {"en": "locales/en.json", "ja": "locales/ja.json"}`。语言文件示例：

```json
{"name": "Action Suggestions", "description": "Shows possible actions beneath the current story turn."}
```

Server 登记插件时保留路径。首次读取插件目录时才读取当前支持的 `zh-CN`、`en`、`ja` 文件，结果按已加载的插件实例缓存，重新装载插件后再按需读取。文件缺失、路径无效或 JSON 损坏时记录该插件和语言的警告，其余语言和插件功能可继续使用。

列表接口 `GET /api/v1/plugins` 的 `data.items[].translations` 提供可用译文。每个字段独立回退到清单原文；缺失、空白或错误类型的翻译字段视为缺译。没有原文也没有译文的简介不占用显示行。设置 iframe 的文案由插件自行维护。

## 插件可以调用的 API

SDK 声明位于 `@sillyrealms/plugin-sdk`。叙事 Hook 从 handle 的第三个参数取得会话绑定的 SRApi。安装 Hook 的唯一参数只包含绑定插件身份的 kv。

| 调用 | 结果 |
| --- | --- |
| `SRApi.kv.get(key)` | 当前插件的 JSON 值。缺失键返回 undefined |
| `SRApi.kv.set(key,value)` | 保存插件配置，成功后完成 Promise |
| `SRApi.runData.get(runId)` | 当前会话该轮的本插件数据。缺失记录返回 null |
| `SRApi.runData.getRecord(runId)` | 返回含 runId、dataVersion、data 的记录。可区分缺失记录与显式 JSON null |
| `SRApi.runData.save(data)` | 仅输出 Hook 可以写入本插件、本次来源 Run 的 JSON，包括 null。写事务校验来源执行与插件实例。成功后发出 plugin.runData.committed |
| `SRApi.events.emit(name,payload)` | 向绑定的会话实时投递。外层 event 为 `plugin:<publisher>/<name>`，业务名位于 data.name。信封含 pluginId、sessionId、runId、assistantEntryId、timestamp 和 payload |

预设独立保存系统提示词、自定义提示词与上下文标记。插件清单使用严格字段校验，含旧字段 `presetNodes` 的包须移除该声明并重新打包。v28 会将已有预设中的旧插件节点转换为停用的自定义节点，保留位置、角色和原文。导入含旧节点类型的预设文件前，需将节点转换为普通自定义节点。

## 首期行动建议

普通插件 `sillyrealms/action-suggestions` 对每个 `sr_ext_actions` 块分别解析字符串 JSON 数组。过滤后存在建议时先保存结果，再发送 `actions.ready`。下轮上下文可读取已经提交的结果。重新生成沿用 runId，宿主在重置事务中清除该 Run 的全部旧插件结果。新尝试使用新的助手条目 ID。删除 Run 时结果随外键级联清理。

行动建议在安装期间通过 `plugin:installed` 读取包内 `defaults.json` 并初始化 `maxItems`（3）和四组格式示例。通过插件页首次安装时，宿主先登记插件，随后执行其初始化回调。KV 和就绪标记在同一事务内提交。插件页首次安装失败时，插件出现在加载错误列表，可修复后显式重试。发行 ZIP 初始化失败会报告对应包名，修复后可在下次启动时重试。以后启动、启用或升级已就绪插件都不会重跑安装回调。设置页和叙事生成均读取当前 KV。每档显示与上限相同数量的独立输入框，按顺序保存非空项，至少一条。恢复本组默认会把该档完整的出厂数组写回 KV。

四档出厂示例按故事推进节奏编排。单条建议跟随本轮的自然节奏，多条建议从慢到快排列。新生成结果最多四条，旧配置中的上限 5 按 4 处理。

每次叙事请求中，插件在已渲染的 `userInput` 消息末尾换行追加指令，要求模型在正文后用 `sr_ext_actions` 标签输出行动建议字符串数组，上限取当前设置。存档保留玩家原文。

最近一条历史助手消息（含作者开局）缺少行动建议块时，插件优先补回该轮已提交的建议；该轮没有建议时，使用当前上限对应的有效 KV 示例，按保存顺序补入同一标签。已有完整标签时保留原文。补入的内容仅用于本次模型请求，按钮和 Run 数据仍来自实际生成的建议。

行动建议 2.0.0 在清单中将 ActionList 登记到 story.after。使用 WorldStory 的世界自动显示该扩展。会话空闲且存在最新 Run 时，组件通过 useSRPlugin().runData.getRecord(latestRunId) 读取已提交的 v1 建议。收到本插件当前轮的 plugin.runData.committed 时重新读取。返回空记录或空列表时隐藏按钮。重进会话、刷新及重连后可以恢复原顺序的建议。生成、重做或断线期间隐藏，点击建议填写输入草稿。Hook 仍向实时订阅者发送 actions.ready。已导入的世界卡继续使用其已有版本和舞台。

角色立绘插件 `sillyrealms/character-sprite` 使用 `composer.button` 注册显示开关，通过 `floating` 展示立绘。Hook 从本轮标准角色和资源节点取得可用立绘，在 `<sr_ext_character_sprite>` 块内读取一个 JSON 字符串数组。每个字符串都是资源目录中的完整立绘 ID，例如 `keeper:cooking`。按数组顺序为每个角色保留首个已登记的立绘，同样支持旧卡已登记的连字符 ID。自定义预设须保留这两个节点的相应输出格式。开关用主题主色表示显示，用中性底色表示隐藏。舞台浮层默认位于输入框上方；按住立绘可用鼠标在舞台内拖动，触屏上单指在立绘上左滑切换下一位、右滑切换上一位，首尾循环；双指缩放。触屏默认隐藏两侧切换按钮。同一次舞台中，切换角色和隐藏后重新显示沿用拖动位置。插件标识变更后，旧插件的 Run 记录归原插件所有。

管理页「插件」列出已安装插件、Hook、启用状态和加载错误。包的 `ui.setting` 从 `ui/setting/` 加载，组件通过 `useSRPlugin().kv.use(key, defaultValue)` 订阅并读写自己的 KV。v2 使用根级 `components: [{id,path}]` 声明公开 TSX，`ui.stage_extensions: [{id,slot,component}]` 独立贡献舞台 UI。设置文件名继续相对于 `ui/setting/`。v1 的 `ui.components` 从 `ui/components/` 导出供世界卡使用的组件。将 ActionList.tsx 列入清单后可从 `sillyrealms/action-suggestions/ActionList` 导入。未导出的私有依赖只供本包组件相对导入。任何世界的舞台 TSX 都可直接导入已启用插件公开的组件。世界导入和会话准入独立于插件安装状态。插件缺失或停用时，舞台在实际加载引用该导出的模块时报告缺失组件路径。

插件详情的简介来自清单的 description，配置内容来自 ui.setting。设置文档在初始化时接收当前界面外观，通过同一个已绑定的 MessagePort 接收后续外观更新，并校验语义颜色和组件样式。平台在信息区展示清单简介，设置组件自行绘制整个 iframe 内的内容。插件作者可以使用自己的 CSS，也可以在原生元素上使用 SR 主题变量与公共控件类，例如 `.sr-input`、`.sr-button`。设置入口及其包内依赖可导入 React、JSX runtime 和提供 `useSRPlugin` 的 SDK。平台管理组件、舞台组件和其他插件的组件均不在设置组件的导入范围内。切换主题时保留组件状态。

## 存储与审计

SQLite v31 在首次升级时清空并重建 plugin_run_data 和 plugin_hook_audit。插件安装记录、设置、KV、会话、消息与 Run 保留。再次启动时保留新记录。plugin_run_data 每个 (run_id,plugin_id) 一条记录，(session_id,run_id) 复合外键保证会话和 Run 配对，通过 (session_id,plugin_id) 索引查询。重生成事务清除旧结果，旧 executionId 的迟到写入会被拒绝。

插件审计由 settings_json.hookAuditEnabled 控制，默认关闭。上下文审计可记录编辑前后的消息。输出通知仅记录身份、耗时和处理状态。日志异步追加，允许在队列满、写入失败或进程退出时丢失。
