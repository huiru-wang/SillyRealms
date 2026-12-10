# SR 世界卡作者入门 · 格式 0.7

## 从包里找到作品

```text
旅店.zip
├── world.json                 世界身份、发行信息、内容和入口
├── components/                作者编写的 React TSX，可分子目录
│   └── Welcome.tsx
└── assets/                    图片、音频、字体等随包文件
    └── images/cover.webp
```

根目录直接放 world.json。纯文字作品可单独提供 JSON。说明、检查记录、源码依赖和锁文件留在创作目录；向玩家分发包含组件或本地素材的 ZIP。引用使用原始大小写、未经 URL 编码的包内路径。登记在 resources 的素材可供组件按组枚举；组件也能直接引用 assets 中已知路径的文件。

以下两段分别保存为 world.json 和 components/Welcome.tsx 即可构建；示例不依赖封面图。

```json
{
  "spec_version": "0.7",
  "data": {
    "id": "example-harbor-inn",
    "name": "港口旅店",
    "publication": {
      "authors": [{"name": "示例作者"}],
      "creator_notes": "从傍晚抵达旅店开始。",
      "release": {"version": "1.0.0", "published_at": "2026-12-10T00:00:00Z", "notes": "初版，含抵达开局。"}
    },
    "presentation": {"type": "component", "component": "Welcome"},
    "characters": [{"id": "guest", "name": "过客", "user_selectable": true, "prompt": "你初次抵达港口。"}],
    "openings": [{"id": "arrival", "name": "抵达", "user_character_ids": ["guest"], "content": "{{user.name}}推开旅店的门。"}],
    "components": [{"id": "Welcome", "path": "sr-asset://components/Welcome.tsx"}]
  }
}
```

```tsx
import React from 'react';
import { SR, useSRWorld } from '@sillyrealms/sdk';

export default function Welcome() {
  const world = useSRWorld();
  return <section><h2>{world.name}</h2><SR.Document content="傍晚，港口的旅店亮起了灯。" /></section>;
}
```

## world.json 字段速查

| 字段（除 spec_version 外均在 data） | 作者怎样使用 |
|---|---|
| spec_version、id、name | 格式版本、长期稳定的世界 ID、作品名。发行版本单独管理。 |
| publication | authors 写真实署名，可附作者链接；creator_notes 写面向玩家的作者说明。release 的 version、published_at、notes 写本次发行的三段版本、带时区时间和版本说明。homepage 是作品主页，update_url 是可选的 HTTPS 版本目录。保留原作者与迁移署名的区别。 |
| cover、tags、presentation | 封面 URI、分类和世界介绍。介绍使用 markdown/text 或 component/component；角色和开局也可用同一展示结构。介绍不会自动成为模型材料。 |
| characters | 每人有 id、name，可有 prompt、presentation、avatar、load、order。至少一位 user_selectable。prompt 可以含秘密，介绍只放玩家可见内容。 |
| openings | 每项有 id、name、公开首消息 content，可配 presentation、可玩名单 user_character_ids 和 state。建局时只替换精确的 {{user.name}}；覆盖是已声明 run 根的完整值。 |
| lorebook.entries | id、title、prompt、enabled、load。load 支持 always、on_mention、never、keywords、keyword_logic、exclude_keywords 与排序；匹配最近两条真实对白，保留大小写。不同激活时机须核对。角色和世界书 prompt 支持 EJS，可读取 user 与三域状态；不支持 load.when。 |
| state | global 跨该世界的会话共享，session 属于单局，run 随轮次继承。每个根写 id、type、value、description，可附 rules，number 根可限 min/max。rules 是更新提示。标准预设主要展示 run；session/global 的模型可见性须经材料或预设显式读取。 |
| resources | 有序的 type 分组与 items；每项有全卡唯一 id、asset 和 prompt。内置 sprite、background、music、sound；自定义组需说明用途。 |
| components、ui | 登记模块 ID 与 TSX 路径；介绍、消息规则等通过 ID 挂载。ui.stage_component 可替换默认阅读舞台，ui.stage_extensions 支持 header、story.before、story.after、sidebar、floating、composer.button 六个位置。 |
| message_render.rules | 按 roles、pattern、flags 匹配正文，replacement 可为 Markdown、HTML 文本或组件。消息组件接收 match、groups、namedGroups、message、runId；groups[0] 是第一个捕获组。规则改变显示，送模过滤是另一项能力。 |
| extensions | 保存作者扩展元数据；使用平台约定的键才会触发对应平台行为。 |

组件默认导出 React 组件。组件之间按登记 ID 静态导入，例如 `import Panel from './Panel'`；SDK 只从包根导入。平台以独立 frame 加载组件。浏览器 npm 依赖由作者在作品源码目录安装，再由 world:pack 构建进 ZIP。预览可读取世界并读写 global；会话可读写三域、发送输入和读取历史。普通卡内模块没有插件私有 KV 身份。

## SDK 公共入口

在组件顶层调用 Hook；把写入、发送和可能创建费用的调用放在明确的交互中。以下为世界组件所用包根的全部七个 Hook（含仅对插件组件绑定的一项）和五个 SR 组件。下表中的变量均为所在行 Hook 的返回值。

| Hook | 成员、调用示例与适用范围 |
|---|---|
| useSRWorld() | 预览和会话。world.id/name/characters/resources 提供身份、人物简表与资源分组；world.assetUrl(ref, source?) 将 URI 转成显示地址，source 默认 world。 |
| useSRSession() | 会话。session.status 和 latestRunId 是响应式值。await session.runs.query({limit: 3}) 分页，limit 为 1–5；runs.get(runId) 取指定轮。send(text) 提交，setDraft(text) 只改草稿并返回 ok。effect 内调用 events.subscribe(['state.changed'], listener)，返回取消函数用于清理。 |
| useSRState(path, target?) | 单字段订阅。例：useSRState('世界.当前地点', {scope:'run',runId})，返回 value/loading/error、refresh() 和异步 set(value)。省略 target 跟随最新轮，历史消息用其 props.runId。 |
| useSRStateAPI() | await api.query(target, paths?, {signal}?) 批读，省略路径返回全部根；await api.update(target, [{path,value}]) 返回逐项回执。检查 success 和 errorCode；增删对象键或数组项时替换完整父值。生成时可能遇到写锁。 |
| useSRUIState(key, initial) | const [open,setOpen] = useSRUIState('ledger',false)。同来源组件在当前 frame 共享临时状态，控制标签页或面板；各条历史消息若需独立展开可用 React 局部状态。 |
| useSRCapabilities() | 三种组件环境都可用。await caps.models.list({task:'text-to-speech',limit:10}) 列连接，按 nextCursor 翻页；await caps.tts.synthesize(connection.id,text,options) 依据该型号规格传参数，结果对象含 mode、audio、format、sourceMode；用 result.mode 分支，result.audio 为同步 Blob 或 ReadableStream。 |
| useSRPlugin() | 由组件加载器绑定到插件包。plugin.kv.get(key)、set(key,value)、delete(key)、list('view/*') 读写或列出私有键；组件顶层 kv.use(key,fallback) 取得响应值及 setter。会话内 runData.getRecord(runId) 取该插件的指定轮记录。 |

| 组件 | 基本用法 |
|---|---|
| SR.Document | `<SR.Document content={markdown} />` 在介绍、预览或舞台渲染文档。 |
| SR.WorldStory | `<SR.WorldStory />` 挂载官方阅读器、滚动与正文扩展；默认舞台已包含。 |
| SR.MessageBody | `<SR.MessageBody message={message} runId={run.id} />` 在自定义阅读器中应用正文与消息替换规则。 |
| SR.ComposerButton | 在 composer.button 插槽使用 `<SR.ComposerButton onClick={toggle} pressed={open}>面板</SR.ComposerButton>`。 |
| SR.ErrorNotification | `<SR.ErrorNotification message={error.message} />` 将组件错误交给宿主通知。 |

主叙事可随成功回复向已有 run 路径提交赋值；global/session 的程序写入使用 SDK。只有组件挂载时才会执行其代码，不能假设详情预览、历史组件或关闭的面板会承担常驻后台更新。查看消息时的读取和按钮写回可以有不同目标。

## 构建与核验

从仓库根运行，参数换成实际路径：

```sh
pnpm world:check path/to/world
pnpm world:pack path/to/world --out path/to/world-1.0.0.zip
pnpm world:check path/to/world-1.0.0.zip
```

检查器覆盖版本、定义、路径、资源和组件模块图。交互、远程资源和真实模型输出需另行验证。[格式参考](../../../docs/reference/world-card.md) · [发行信息](../../../docs/creator/world-publishing.md) · [打包指南](../../../docs/creator/packaging.md) · [SDK 手册](../../../docs/sdk/README.md) · [包根导出](../../../packages/sr-sdk/src/stage/index.tsx) · [SDK 公共类型](../../../packages/sr-sdk/src/stage-contract.ts)
