# 服务端插件

在插件页选择「导入安装」上传本地 ZIP，包根目录须含 `manifest.json`。宿主先校验清单、入口和全部预设文件。首次导入、同版覆盖、升级和降级都需确认。确认框显示发布者、导入版本和各预设 ID，重复时还显示当前版本。只有同 ID 目录时提示覆盖旧文件。取消时不发布文件，不写入数据库。确认后安装至 `plugins/<publisher>/<name>/`，普通插件首次安装默认启用。包大小上限 16 MiB，解压总量上限 32 MiB，最多 1024 个条目。

覆盖已就绪的插件时沿用原有启停状态。

日常启动只加载数据库已登记的第三方插件。待完成安装在管理页提供显式重试；文件缺失或需更换失败的包时，可以重新导入修正版。源码版默认数据根为 `data/`，设置 `SERVER_DATA_ROOT` 后安装包与数据库一起使用新的数据根。

服务端启动时读取 `data/initial/manifest.json` 的 `plugins` 列表。每项声明 `id`、`file`、`version` 和可选的 `official`（默认 false）。文件来自 `data/initial/plugins/`，桌面与 Android 随发行包携带同一批 ZIP。

首次初始化按清单核对包内 ID 和版本，将插件安装到可写工作区的 `plugins/<publisher>/<name>/`。同一插件以完整 ID 为准。已安装同版或更高版本时直接加载工作区副本；若同版只剩数据库记录，可从该版本的 ZIP 恢复目录。初始化包版本更高时，按数字版本段及预发布标识比较后覆盖，构建元数据不参与排序。升级沿用普通插件的启停选择。文件发布和安装记录一同提交，失败时恢复原安装。由发行包安装的官方插件始终启用。

仅接受 `specVersion: 4`，拒绝旧字段及服务端 `main` 入口。可以只提供预设、消息规则、设置或公开组件。世界卡和插件共用 `components`、`stage_slots`、`message_rules` 三个 UI 数组。`stage_main` 仅供世界卡使用。

## 行动建议 1.4.1

随包发行的 `sillyrealms/action-suggestions` 可停用。插件设置页分别提供两种功能的演示、提示词编辑与恢复默认操作。演示不调用模型。设置与舞台共用 `settings` 分组，`scopeId` 为空串。

| 功能 | 用法 | 存储 |
| --- | --- | --- |
| 手动建议 | 选择 `/suggest` 并执行，可附加要求。点击建议填入草稿，点击箭头直接发送。 | 沿用 `promptTemplate` 字符串。保存默认模板时删除此键。 |
| 输入预测（Composer Predictions） | 默认关闭。开启后，每次叙事成功完成，当前舞台额外调用一次会话模型，以玩家角色的第一人称生成一个行动。聚焦空输入框后按空格接收为草稿，编辑确认后自行发送。清空草稿可再次接收同一条建议，无需重新调用模型。 | `composerPredictions` 保存 `enabled` 和可选的自定义 `prompt`。开关立即保存，提示词单独保存。关闭且使用默认提示词时删除此键。 |

输入预测组件常驻 `floating` 插槽，订阅当前舞台的 `run.completed`。加载历史、停止或失败时不生成，同一轮重新生成成功可再次预测。组件在调用前读取设置，收到结果后核对设置版本。新轮次、断线和组件卸载会清理旧请求与候选。结果不完整或格式无效时保留原输入框，已有草稿始终优先。[输入框候选接口](../sdk/02-session.md#输入框候选)

## 完整预设与消息规则

```json
{
  "id": "acme/reader",
  "name": "Reader",
  "version": "1.0.0",
  "specVersion": 4,
  "presets": [{"id": "acme.reader.story", "path": "presets/story.json"}],
  "ui": {
    "message_rules": [{
      "id": "notice",
      "roles": ["assistant"],
      "pattern": "\\[notice\\]",
      "replacement": {"type": "markdown", "text": "**提示**"}
    }]
  }
}
```

`path` 是包内相对路径，指向完整 v6 预设文档。包内 ID 不得重复。导入时每项默认勾选，已存在的 ID 提示覆盖。全不选仍可安装插件和规则。写入按 ID 原位覆盖，重名异 ID 追加数字后缀，`presets.source` 由宿主写入插件 ID。勾选的预设与安装记录同事务提交，失败恢复目录。重启、重试、停用和移除清单项均不会补装或删除预设。[确认接口](server-http.md) · [消息匹配及冲突顺序](../sdk/06-rendering.md)

## 名称和简介的翻译

清单的 `name` 必填，`description` 可选。两者都是默认语言的纯文本。可选的 `locales` 将语言代码映射到包内 JSON 文件，例如 `"locales": {"en": "locales/en.json", "ja": "locales/ja.json"}`。语言文件示例：

```json
{"name": "Session Notes", "description": "Keep notes for the current session."}
```

Server 登记插件时保留路径。首次读取插件目录时才读取当前支持的 `zh-CN`、`en`、`ja` 文件，结果按已加载的插件实例缓存，重新装载插件后再按需读取。文件缺失、路径无效或 JSON 损坏时记录该插件和语言的警告，其余语言和插件功能可继续使用。

列表接口 `GET /api/v1/plugins` 的 `data.items[].translations` 提供可用译文。每个字段独立回退到清单原文；缺失、空白或错误类型的翻译字段视为缺译。没有原文也没有译文的简介不占用显示行。设置 iframe 的文案由插件自行维护。

## 插件可以调用的 API

插件私有数据由 plugins 域按包 ID 路由到 `plugin_data`。分组、内容、排序及清理都由插件决定。停用和覆盖保留同包数据。组件可使用包内临时 UI 状态、资源写入和当前入口提供的模型能力。[组件 SDK](../sdk/README.md)

预设独立保存系统提示词、自定义提示词与上下文标记。插件清单使用严格字段校验，含旧字段 `presetNodes` 的包须移除该声明并重新打包。导入含旧节点类型的预设文件前，需将节点转换为普通自定义节点。

## 设置和舞台组件

插件清单使用 `specVersion: 4`。设置页和公开导出独立声明。相同文件可以同时出现在两处，公开 ID 可以与文件名不同。

| 用途 | 清单声明 |
| --- | --- |
| 仅设置 | `"ui":{"settings":"sr-asset://components/Picker.tsx"}` |
| 仅公开 | `"ui":{"components":[{"id":"VoicePicker","path":"sr-asset://components/Picker.tsx"}]}` |
| 两者都需要 | 在同一个 ui 对象中声明 settings 和 components |

设置面板按需读取 `GET /plugins/:publisher/:name/setting` 返回的 `{entry,items}`。世界组件可按 `acme/voice/VoicePicker` 引用已启用插件的公开组件。舞台使用 `ui.stage_slots` 挂载显式声明的插槽。批量目录 `GET /plugins/stage-components` 返回包实例、源码、公开 ID、扩展和消息规则，并支持 ETag 校验。各入口均由宿主按组件身份注入 SDK。设置面板继续通过已绑定的端口接收主题变更。
