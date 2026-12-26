# 本机服务与 HTTP 调用

服务通过 `@sillyrealms/server` 导出 `start`，接收不同的绝对目录 dataRoot、distributionRoot，凭据接口 credentials，两个不同的 webOrigin、stageOrigin 和可选的 canAccessSession。返回 fetch、ready、close。宿主监听成功后调用一次 ready() 启动异步检查，重复调用无副作用。进程入口为 `apps/server/dist/main/launch.js`，从 SR_DATA_ROOT、SR_DISTRIBUTION_ROOT、SR_WEB_ORIGIN、SR_STAGE_ORIGIN、SR_PORT 读取配置，仅监听 127.0.0.1。进程自带的凭据实现面向 macOS，其他系统由宿主注入。

发行清单在 distributionRoot 下。agents 的 narrative 是必要原件，其他类型可为空。数据目录保存 application.sqlite、世界与插件安装包、独立用户资源和阅读样式。仅接收空目录或[支持的数据库版本](../release/cutover.md#存储与身份)。Web 和两个原生宿主共用启动入口。先检查文件头，取得数据根独占权后用 SQLite 复核身份和版本。必要时完成[增量迁移](../release/cutover.md#增量迁移)，通过外键和完整性检查后才初始化业务、恢复未完成执行和同步发行内容。重复启动不覆盖选择，恢复不发通知。关服终止观察，取消在途执行，排空写入，关闭插件和数据库。

除 `GET /health`，前缀为 `/api/v1`。JSON 返回 success、errorCode、errorMessage、data。请求错误返回 HTTP 400，访问失败 403，记录缺失 404，版本或使用冲突 409，停服 503。世界卡导入冲突以成功结果的 conflict 交给界面确认，二次请求用 decision 查询参数提交 JSON。上传支持 file 表单，世界及插件也接受 ZIP 二进制。资源 GET 支持范围、ETag 和 HEAD。

| HTTP | 数据和所有者 |
|---|---|
| GET deployment | stageOrigin、stageEntry、debug。页面按 origin 分离 |
| GET providers/models、api-model-configs、api-model-configs/options/text、api-model-configs/:id | Models 目录、连接、轻量选项和详情。列表按 limit、offset 或 cursor 分页，按 ID 读取使用详情接口。文本选项支持 identity=1 |
| GET api-model-configs/:id/selection | 会话模型选择器读取连接名称和思考级别，不查询密钥 |
| GET api-model-configs/:id/references | 删除前查询默认设置与会话引用。返回配置名称、isDefault、hasOtherDefault、sessions 和 revision |
| POST api-model-configs、PATCH / DELETE api-model-configs/:id、POST 同路径 /test、GET /parameters?operation=tts | Models 保存密钥、测试与语音定义。请求不会返回密钥 |
| GET agent-definitions、/options、/extensions、/items/:id | Presets 分页、工具目录和详情。筛选 id，游标 cursor |
| POST agent-definitions、PUT / DELETE agent-definitions/items/:id、POST 同路径 /copy、/reset | definition 与 expectedRevision，按需要提交 expectedReferenceCount |
| GET / PATCH app-settings | Settings 管理连接、预设、语言和代理 |
| GET worlds、GET / PATCH / DELETE worlds/:id、POST worlds/import | World 管理、确认、导入。删除核对 expectedSessionCount、deleteSessions |
| GET worlds/tags、POST worlds/tags/move、/rename、/delete | 标签顺序 names、名称 name 与 next |
| GET worlds/:id/original、/export、/versions、/session-count、/ui/component-sources，POST /versions/refresh、/apply-version | 世界管理，组件源码仅供管理，版本确认 version、expectedSha256、expectedRevision |
| GET / POST world-sessions、GET / PATCH / DELETE world-sessions/:id | 世界存档分组、建档、管理。列表先按访问条件筛选 |
| POST sessions/:id/ui/prepare | 进入会话传 `{enter:true}`，普通刷新传 `{}`。按当前包合并选择，返回基础视图、ui、uiErrors 和会话偏好。Host 通过 PATCH sessions/:id 每次提交一个布尔字段 `observationEnabled`、`storyAfterExpanded` 或 `storyRunAsideExpanded`。准备和 PATCH 都拒绝组件调用凭证 |
| GET / PATCH sessions/:id、GET /events、POST /providers/components | Session Runtime 视图、局部设置、观察、按来源批量加载。组件请求含 providerId、视图中的 version 及 components 数组，每项含 id 和 path。组件结果附 version 和 Host 使用的 binding，含 ownerKind、ownerId、token |
| POST sessions/:id/world/state/query、/update | World 直接处理 target 与 paths 或 updates，支持 global、session 和 [run](#轮次状态接口)。全局变更仅发给同世界的存档观察者 |
| GET / POST sessions/:id/threads、GET / DELETE 同路径 /:threadId | Threads 主线和附加对话。创建传 id |
| GET / POST 上述单条 Thread 下的 runs、GET runs/:runId、POST runs/:runId/stop、GET usage | 正式提交、展示历史、停止、用量。查询不返回模型上下文 |
| DELETE sessions/:id/threads/:threadId/runs/tail | 无查询参数与请求体。返回 [RunDeletion](session-runtime.md#删除尾轮)，只删除该 Thread 的最后一次正式执行 |
| POST runs/:runId/data/get、/set、/delete | RunData 按来源绑定，传 key、value、version |
| POST agent/execute、agent/complete | 请求体可带 sessionId。临时执行只读历史。直连只处理调用方的 messages |
| POST plugins/{完整 ID}/uninstall | 管理端确认后传 `{installationRevision,deleteData}`。前者来自插件列表或安装结果，后者必须是布尔值。返回空对象。内置插件受保护，安装被替换返回 `PLUGIN_UNINSTALL_CONFLICT`，删除私有数据时仍有任务占用返回 `PLUGIN_IN_USE`，两种冲突均为 HTTP 409 |
| POST plugins/inspect | JSON `{url}` 或单个 ZIP 文件。返回 installId、expiresAt、operation、来源、已装和候选版本、清单、说明、能力变化与预设影响。未安装或已卸载时返回 `operation: "install"`、`previous: null`、`versionChange: 0`，不返回旧安装版本。`retainedData` 表明仍有同 ID 的私有数据，`previousTasks` 提示同 ID 的旧任务可能继续写入。两者都不返回数据正文。预检不执行脚本 |
| POST plugins/{完整 ID}/inspect | GitHub 传空 JSON 对象，本地上传 ZIP。只允许已装 ID 和原来源。GitHub 还需匹配已绑定的数字仓库 ID。[仓库身份](plugins.md#公开仓库与版本)冲突返回 `PLUGIN_ORIGIN_CONFLICT`，清单与仓库全名不符返回 `GITHUB_PLUGIN_ID_MISMATCH` |
| POST plugins/install、DELETE plugins/inspect/:installId | 发布只接收 `{installId}`，拒绝直接提交 ZIP。取消释放未领取凭证。凭证仅限本次服务，10 分钟内有效 |
| GitHub 预检进度 | 上述两个预检入口传 JSON 并指定 `Accept: text/event-stream` 时，`progress` 事件中的 `phase` 依次为 `checking`、`downloading`、`verifying`。下载中可带累计接收的 `bytes`。以 `result` 返回预检结果，或以 `error` 返回错误。取消流会中止在途请求。默认 JSON 响应及本地 ZIP 流程保持不变 |
| GET plugins/updates、GET plugins/{完整 ID}/update | 前者是管理端 SSE，事件 `updates` 包含 count 和可选变更 ID，首帧返回本地数量。后者读取本地缓存详情或 null。均不触发在线检查 |
| GET plugins、PATCH plugins/{完整 ID}/enabled、POST /retry、GET /setting、POST /data/get、/list、/set、/delete | 完整 ID 为 `publisher/name`，列表与预设插件目录均返回 `source`。第三方插件的管理列表额外返回 `installationRevision`，仅对本进程内本次安装有效。内置停用和用户覆盖返回 `BUILTIN_PLUGIN_PROTECTED`。停用后组件身份失效 |
| POST capabilities/image、capabilities/tts、GET / HEAD / POST assets/* | 媒体和文件。已装资源位于 worlds/:id/assets 或 plugins/:publisher/:name/assets。用户上传和生成结果按所有者单独存储，包内相对 URI 保持 sr-asset://assets/。参见 [图片模型支持目录与参数示例](../image-models/README.md) |
| GET themes、markdown-styles、markdown-styles/:id，POST 各自 /import，DELETE 各自 /:id | Appearance 校验目录、主题规则、阅读 CSS，返回作用域内可用的规则 |

[观测接口](trace.md)归属 sessions/:id/traces，供授权 Host 分页查询，正文单独读取。

普通 GET 只返回基础视图。PATCH 的 ui 字段接受 `{op:'component.enabled',target:{providerId,id},enabled}`、`{op:'rule.enabled',target:{providerId,id},enabled}` 或 `{op:'rules.order',order:[{providerId,id},…]}`。顺序须为已保存身份的完整排列，服务端保留各开关。成功返回保存后的 Session。详见[会话](session-runtime.md)。

组件请求由 Host 绑定 X-SR-Binding。凭证仅用于当前进程与目标，插件重载后失效。Frame 只直接读取资源，通过 Host 调用其他能力。管理端和无 Origin 的嵌入调用方属于受信任的本机部署。

会话订阅的公开通知统一使用 [session.event](session-runtime.md#会话事件)，与单次执行进度和 Host 控制消息分开传递。

正式执行可以设置 Accept 为 text/event-stream。提交后返回 accepted，随后返回展示进度和 result 或 error。订阅只投递当前观察期间的事实和变化，断线后读取历史，避免重发和重复触发插件。两个通道的文本和思考偏移各按 UTF-16 计算。慢客户端积压到 256 个块后结束读取。正式任务在受理时解除连接取消绑定，临时请求保持连接取消。会话订阅和请求进度分别按 contracts/session-events、contracts/stream 校验。

[公开嵌入测试](../../tests/distribution.test.ts) · [双通道样例](../../tests/server-flow.test.ts) · [断线与恢复](../../tests/server-faults.test.ts) · [媒体](../../tests/server-media.test.ts) · [原生生图与模型连接](../../tests/native-images.test.ts)

## 原生宿主和管理端

`startEmbedded(boot, credentials, onLost)` 由桌面 utilityProcess 和 Android 私有服务调用。Boot 含 type、root、resources、token。两个入口只监听回环地址，Host 45860、Frame 45861。宿主控制通道负责令牌与退出。Frame 只能读取单独构建的静态入口，管理请求由 Host 发起。除 GET 或 HEAD 公开资源外，嵌入 API 要求宿主请求头。网络凭据不会发给 Frame。

- 在创建存档前，介绍组件可通过平台 World SDK 使用 `POST worlds/:id/state/query` 与 `POST worlds/:id/state/update` 操作 global。进入会话后使用 sessions 路由。两者都由 World 执行状态写入与通知。
- 世界导出和下载原件返回带 UTF-8 文件名的 Content-Disposition。Android 使用系统文件选择器，取消不写目标。
- 修改模型连接时省略 `apiKey` 保留已存凭据，传入新密钥会替换原密钥。传入 `null`、空串或纯空白时拒绝整个更新。切换供应商必须提供新密钥。删除连接时清理对应凭据。密钥存储不可用时报告失败。
- 进入会话时由服务端在返回视图前为模型仍为空的会话补入当前默认配置。单独调用 `PATCH sessions/:id` 提交 `{onlyIfModelUnset:true}` 也遵守相同条件。组件刷新保留当前选择。
- 删除连接时提交 `{expectedRevision:revision}` 确认当前引用。配置或引用变化返回 `MODEL_DELETE_CONFLICT`，需要重新预览。引用查询和确认删除均要求管理权限及相关会话的访问权限。无请求体的 DELETE 仅允许删除无引用配置，有引用时返回 `MODEL_IN_USE`。

## 轮次状态接口

沿用会话访问检查和标准响应封装。首期只支持主线，threadId 可省略。世界介绍页仍只能操作 global。

- `POST /api/v1/sessions/:id/world/state/query` 接受 `{"target":{"scope":"run"},"paths":["money","bag.items"]}`。省略 runId 时按 Run 顺序取最近一份记录。指定 runId 时只读该轮。省略 paths 列出该记录的根，空数组返回空数组。
- 结果按请求顺序返回 `{path,value,exists,runId,version}`。缺字段时 value 为 null、exists 为 false，保留实际记录的轮次和版本，不向更早轮次查询。显式 JSON null 的 exists 为 true。无记录时 runId 和 version 也为 null。
- `POST /api/v1/sessions/:id/world/state/update` 接受 `{"target":{"scope":"run","runId":"r1","expectedVersion":2},"updates":[{"path":"money","value":350}]}`。仅可更新空闲主线最新轮的现有路径，不触发推理。整批原子提交，每项返回 `{scope,runId,version,path,success,errorCode,errorMessage}`。整批共享一个版本，等值修改不增加版本。
- 主线已取得写入凭证或正在执行时返回 THREAD_BUSY。缺记录或路径返回 STATE_NOT_FOUND，轮次已改变返回 RUN_CONFLICT，版本过期返回 VERSION_CONFLICT。任一错误整批失败。
- 提交成功且有变化后，来源 `sillyrealms/world` 发布 state.changed。data 含 sessionId、threadId、实际 runId、timestamp 及 `payload: {scope:'run',version}`。无快照内容，不持久化或重放。
