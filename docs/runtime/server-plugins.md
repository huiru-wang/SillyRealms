# 服务端插件

在插件页选择「导入安装」上传本地 ZIP，包根目录须含 `manifest.json`。宿主校验包和入口，登记插件并将文件发布到工作区 `plugins/<publisher>/<name>/`，完成安装登记后返回。首次导入的普通插件在安装成功后默认启用，设置和舞台组件可按清单加载。用户可以在插件页停用，重启保留已保存的启停状态。同 ID 普通插件再次导入时，管理页展示当前版本与导入版本，由用户取消或确认覆盖。同版替换、升级和降级都需要确认。如果只有同 ID 的旧目录而没有安装记录，管理页会提示覆盖旧文件。取消会保留整个目录；确认后安装新包。初始化或数据库提交失败时保留旧目录。包大小上限 16 MiB，解压总量上限 32 MiB，最多 1024 个条目。

覆盖已就绪插件时保留启停状态、KV、审计设置和历史 Run 数据。已就绪的插件使用新代码时沿用原有配置。

日常启动只加载数据库已登记的第三方插件。待完成安装在管理页提供显式重试；文件缺失或需更换失败的包时，可以重新导入修正版。其他已安装包的启停及 KV 保留。源码版默认数据根为 `data/`，设置 `SERVER_DATA_ROOT` 后安装包与数据库一起使用新的数据根。

服务端启动时读取 `data/initial/manifest.json` 的 `plugins` 列表。每项声明 `id`、`file`、`version` 和可选的 `official`（默认 false）。文件来自 `data/initial/plugins/`，桌面与 Android 随发行包携带同一批 ZIP。当前发行清单为空插件列表。行动建议、角色立绘和 TTS 的 ZIP 存放在仓库 `resource/plugins/`，可在插件页手动导入。

首次初始化按清单核对包内 ID 和版本，将插件安装到可写工作区的 `plugins/<publisher>/<name>/`。同一插件以完整 ID 为准。已安装同版或更高版本时直接加载工作区副本；若同版只剩数据库记录，可从该版本的 ZIP 恢复目录。初始化包版本更高时，按数字版本段及预发布标识比较后覆盖，构建元数据不参与排序。升级沿用已就绪插件的 KV、Run 记录、审计设置及普通插件的启停选择。文件发布和安装记录一同提交，失败时恢复原安装。由发行包安装的官方插件始终启用。

插件目录为 `plugins/<publisher>/<name>/`。包清单的 `main` 指向 ES 模块，入口可以静态相对导入包内 JS 模块，也可以默认导入包内 JSON 文件。入口默认导出的对象登记 Hook。宿主在独立 QuickJS Worker 中加载模块并校验声明。三个服务端 Hook 均为预留接口。插件目录沿用原名称展示声明，安装、重试、上下文渲染和叙事结算均跳过处理函数。

| 预留 Hook | 当前行为 |
| --- | --- |
| `plugin:installed` | 安装完成即可使用设置和组件，KV 可由插件设置页写入 |
| `context:afterRender` | 主叙事按预设和原始消息组装上下文 |
| `output.afterGenerate` | 模型正文直接流式发送并保存，生成过程不产生插件 Run 记录或事件 |

## 名称和简介的翻译

清单的 `name` 必填，`description` 可选。两者都是默认语言的纯文本。可选的 `locales` 将语言代码映射到包内 JSON 文件，例如 `"locales": {"en": "locales/en.json", "ja": "locales/ja.json"}`。语言文件示例：

```json
{"name": "Action Suggestions", "description": "Shows possible actions beneath the current story turn."}
```

Server 登记插件时保留路径。首次读取插件目录时才读取当前支持的 `zh-CN`、`en`、`ja` 文件，结果按已加载的插件实例缓存，重新装载插件后再按需读取。文件缺失、路径无效或 JSON 损坏时记录该插件和语言的警告，其余语言和插件功能可继续使用。

列表接口 `GET /api/v1/plugins` 的 `data.items[].translations` 提供可用译文。每个字段独立回退到清单原文；缺失、空白或错误类型的翻译字段视为缺译。没有原文也没有译文的简介不占用显示行。设置 iframe 的文案由插件自行维护。

## 插件可以调用的 API

服务端 Hook 类型保留在 `@sillyrealms/plugin-sdk`。组件仍可通过 `useSRPlugin().kv` 管理本插件配置，在会话中通过 `useSRPlugin().runData.getRecord(runId)` 读取已有的轮次数据。重新生成沿用 runId 时，在重置事务中清除该轮的旧记录。[组件 SDK](../sdk/README.md)

预设独立保存系统提示词、自定义提示词与上下文标记。插件清单使用严格字段校验，含旧字段 `presetNodes` 的包须移除该声明并重新打包。导入含旧节点类型的预设文件前，需将节点转换为普通自定义节点。

## 设置和舞台组件

插件清单使用 `specVersion: 3`。设置页和公开导出独立声明。相同文件可以同时出现在两处，公开 ID 可以与文件名不同。

| 用途 | 清单声明 |
| --- | --- |
| 仅设置 | `"ui":{"setting":"sr-asset://components/Picker.tsx"}` |
| 仅公开 | `"components":[{"id":"VoicePicker","path":"sr-asset://components/Picker.tsx"}]` |
| 两者都需要 | 在同一清单中同时使用上述两项 |

设置面板按需读取 `GET /plugins/:publisher/:name/setting` 返回的 `{entry,items}`。世界组件可按 `acme/voice/VoicePicker` 引用已启用插件的公开组件。舞台使用 `ui.stage_extensions` 挂载显式声明的插槽。批量目录 `GET /plugins/stage-components` 返回包实例、源码、公开 ID 和扩展，并支持 ETag 校验。各入口均注入完整 SDK，插件模块通过 `useSRPlugin().kv` 访问自身存储。设置面板继续通过已绑定的端口接收主题变更。

## 存储与审计

SQLite v35 保存插件 KV、Run 记录与审计表。每个 Run 每个插件有一条独立的记录，会话和 Run 通过复合外键关联。重新生成时清理该轮旧记录。插件页可管理已有审计记录和审计设置。当前没有 Hook 执行产生新的审计记录。

手动安装 TTS 后，每份语音配置使用插件 KV 的 `profile.<id>` 键，支持单键删除。行动建议和立绘组件可读取已有 Run 记录，新叙事轮次不产生建议或立绘选择。
