# 世界卡格式参考

本页对应当前仓库的导入器。世界卡支持 `spec_version: "0.6"` 及 0.5，两种版本各自校验字段，状态定义跟随世界卡版本，公开版本目录使用 `schema_version: 1`。这些版本与作者的 `publication.release.version` 各自独立。

先做作品请读[第一张世界卡](../creator/first-world.md)；正式发行字段见 [0.5 示例](../world-card.json)，内置作品见[小饭馆](../../data/initial/worlds/xiaofanguan/world.json)。字段校验以[世界卡校验器](../../apps/server/src/domains/worlds/validation.ts)、[状态校验器](../../packages/sr-sdk/src/state-validation.ts)为准；通过 `pnpm world:check` 使用实际契约检查。

## 目录

- [根结构](#根结构)
- [作品发行信息](#作品发行信息)
- [角色](#角色)
- [角色立绘](#角色立绘)
- [世界资源目录](#世界资源目录)
- [开局](#开局)
- [世界书](#世界书)
- [加载条件](#加载条件)
- [状态定义](#状态定义)
- [组件与挂载](#组件与挂载)
- [消息显示规则](#消息显示规则)
- [资源和大小限制](#资源和大小限制)
- [导入与运行边界](#导入与运行边界)

## 根结构

~~~json
{
  "spec_version": "0.5",
  "data": {
    "id": "my-world",
    "name": "我的世界",
    "publication": {
      "authors": [{"name": "世界作者"}],
      "release": {
        "version": "1.0.0",
        "published_at": "2026-11-26T12:00:00+08:00",
        "notes": "首次公开发行。"
      }
    },
    "characters": [
      {"id": "traveler", "name": "旅人", "user_selectable": true}
    ],
    "openings": [
      {"id": "arrival", "name": "抵达", "content": "你来到了雾港。"}
    ]
  }
}
~~~

这是 0.5 正式卡的结构最小值，示例 id 应替换为自己作品首次生成并长期保留的值。实际作品应补充角色 prompt 和世界资料，让模型知道应该怎样继续故事。每张卡都必须声明 publication；不配置 update_url 即可作为离线作品使用。

| 字段（位于 data） | 必填 | 类型 / 约束 |
| --- | --- | --- |
| `id` | 是 | 稳定的世界 ID，匹配 `^[a-z0-9][a-z0-9_-]{0,127}$` |
| `name` | 是 | 去掉首尾空白后非空的字符串 |
| `publication` | 是 | 固定结构的作品发行信息 |
| `characters` | 是 | 角色数组，至少一项可扮演，数组内 ID 唯一 |
| `openings` | 是 | 至少一个开局，数组内 ID 唯一 |
| `presentation` | 否 | 世界介绍，使用 Markdown 文本或组件展示对象，见下文 |
| `cover` | 否 | 图片地址字符串；包内素材用 sr-asset URI |
| `tags` | 否 | 非空字符串数组 |
| `resources` | 否 | 按 type 分组的有序资源目录；条目 ID 全卡唯一 |
| `lorebook` | 否 | `{entries: [...世界书条目]}` |
| `state` | 否 | 状态定义与运行时 定义 |
| `components` | 否 | 组件声明数组，最多 100 项 |
| `ui.stage_component` | 否 | 0.6 的舞台根组件 ID，引用本卡登记的组件。0.5 使用 `data.stage_component` |
| `message_render` | 否 | `{rules: [...显示规则]}` |
| `extensions` | 否 | 扩展元数据对象；平台识别已约定的保留键，其余作者元数据原样保留 |

不要在世界卡中加入模型 Key、运行时会话数据或本机默认配置 ID。`data.ui` 不被接受。固定结构中的未知字段会在导入时报错。自定义作者扩展放在 extensions，并在作品说明中解释；正式作品身份、作者和发行版本使用 publication。

### 正文、展示与说明

世界卡使用三种明确的字段语义：

| 字段 | 含义 |
| --- | --- |
| `prompt` | 角色、世界书的 EJS 提示词或资源的纯文本说明 |
| `content` | 开局的公开消息正文 |
| `presentation` | 世界介绍、角色介绍和开局预览的展示配置，不自动注入模型 |
| `description` | 状态对象的纯文本语义说明，可由对应模块组织进模型材料 |

三种介绍入口共用以下结构，不接受字符串简写、空对象或 HTML 类型：

~~~ts
type Presentation =
  | { type: 'markdown'; text: string }
  | { type: 'component'; component: string };
~~~

Markdown 的 text 必须非空且不超过 100000 UTF-8 字节，纯文本也使用这个分支；包内图片使用 sr-asset URI 并随 ZIP 分发。组件分支只接受已登记的组件 ID，不在这里内联源码。presentation 不执行角色正文的提示词变量替换。未提供时省略字段；已配置但加载失败时显示错误与重试，不静默回退到另一份正文。

世界没有 presentation 时显示暂无介绍；角色没有 presentation 时不展示可能含隐藏设定的 prompt；开局没有 presentation 时展示公开的 content。角色 prompt 不因有无介绍而改变原有 load、排序或变量规则。

旧 data.description、角色 content/sprites/description、开局平铺 type/component 和消息替换中的 content 均被拒绝，不静默丢弃。消息显示替换保留外层 replacement，舞台保留 stage_component；它们不改名为 presentation。状态的 description 与立绘资源的 prompt 仍为字符串。

### 封面马赛克

`data.extensions.cover_mosaic_enabled` 是可选布尔值，缺省为 `false`。设置为 `true` 时，平台对这张世界卡的封面启用马赛克显示；密度由应用的全局设置决定，不随世界卡携带。

~~~json
{
  "extensions": {
    "cover_mosaic_enabled": true,
    "author": { "version": "1.0" }
  }
}
~~~

管理界面修改开关只合并这一保留键，保留其他扩展数据。普通导出保存当前的显式 `true` 或 `false`，重新导入后沿用；下载原件返回当前安装版的原始字节；实际应用发行版后对应选中发行文件。开关不修改封面图片或包内素材，也不增加作者代码权限。该键只接受布尔值，不接受字符串、数字或 `null`。

## 作品发行信息

`data.publication` 对应公开类型 `WorldPublication`，只描述随卡分发的作品身份、署名、说明、当前发行版和公开更新入口。它不保存本地安装记录、检查状态、远端全版本目录、用户设置或运行状态。

~~~json
{
  "authors": [
    { "name": "世界作者", "url": "https://creator.example.org/" }
  ],
  "creator_notes": "建议先阅读开局说明，素材致谢见作品主页。",
  "release": {
    "version": "1.2.0",
    "published_at": "2026-11-26T12:00:00+08:00",
    "notes": "新增港口角色，修复背包展示。"
  },
  "homepage": "https://creator.example.org/my-world/",
  "update_url": "https://cdn.example.org/worlds/my-world/releases.json"
}
~~~

| 字段 | 约束与含义 |
| --- | --- |
| `authors` | 至少一位，按数组顺序署名；每项 `name` 非空，`url` 可选 HTTP(S) |
| `creator_notes` | 可省略，缺省为空字符串；整体玩法建议、说明与致谢 |
| `release.version` | 稳定 `MAJOR.MINOR.PATCH`，三段均为非负安全整数，不允许多余前导零 |
| `release.published_at` | 带时区的 ISO 8601 发行时间 |
| `release.notes` | 本版更新说明，允许空字符串；与 creator_notes 分别保存和展示 |
| `homepage` | 可选 HTTP(S) 作品页面，面向人阅读 |
| `update_url` | 可选固定公开 HTTPS 全版本目录地址，面向程序，不使用用户凭据或 URL 片段 |

publication、authors 各项及 release 均拒绝未知键；其他作者扩展继续放在 `data.extensions`。作者署名不是账号认证。publication 不参与叙事提示词构建，不能用作者说明替代角色 prompt 或世界书。

`1.10.0` 大于 `1.9.0`，按数字段比较；不接受 `v1.2.0`、`1.2`、`01.2.0`、`1.2.0-beta`、`1.2.0+build` 或自由文本。作品 ID 与版本绑定不可变发行文件，包内内容变化应发布新版本。发布时间与本地管理的 revision 都不参与版本大小比较。

每张卡必须提供完整 publication；不接受 0.1 卡，也不从旧 `extensions.authoring.revision`、昵称或卡名猜测正式版本/身份。既有 extensions 保持自定义用途。普通导入和导出保留正式发行信息，导出不包含本地远端目录缓存。

完整历史及最终 ZIP 的 SHA-256/字节数放在包外版本目录，不嵌入 publication，避免 ZIP 包含自身哈希。目录获取、不可变性与指定版本覆盖见[开放 OTA 协议](world-updates.md)，可复制的发版命令见[作者发行指南](../creator/world-publishing.md)。

## 角色

每项至少有非空 `id/name`。至少一项 `user_selectable` 必须显式为 true。该字段缺省或为 false 的角色不可选。

| 字段 | 类型 / 含义 |
| --- | --- |
| `id` | 稳定标识，角色数组内唯一 |
| `name` | 显示名称；选中身份名称用于 `{{user.name}}` |
| `presentation` | 可选展示对象，玩家可读角色介绍；省略时不展示 prompt |
| `prompt` | 可选字符串，进入人物/玩家身份材料 |
| `avatar` | 可选图片地址 |
| `user_selectable` | 可选布尔，是否可被玩家选择 |
| `order` | 可选整数，角色材料排序；默认 0 |
| `load` | 可选加载条件 |

角色 prompt 与世界书共用[作者正文模板](#作者正文模板)。所选角色与其他角色同属预设的 characters 数组。

### 角色立绘

在[世界资源目录](#世界资源目录)的 sprite 组声明立绘。素材按 ID 选择，同一张立绘可以在多个角色或场景中使用。角色的 load 只控制角色提示词的激活。

## 开局

| 字段 | 必填 | 类型 / 含义 |
| --- | --- | --- |
| `id/name/content` | 是 | 非空字符串；id 在开局数组内唯一 |
| `user_character_ids` | 否 | 此开局按顺序可扮演的角色 ID 数组，至少一项且不重复；每项须对应本卡 `user_selectable: true` 的角色 |
| `state` | 否 | message 开局覆盖数组，每项为 {id,value} |
| `presentation` | 否 | 开局预览展示对象；省略时展示公开的 content |

省略 `user_character_ids` 时可扮演角色按角色表顺序列出。单项数组表示专属开局。旧版 0.5 客户端会拒绝含此字段的世界卡，发行时请标明需要支持开局选角的客户端。

content 在创建会话时作为第一条助手消息保存，精确 `{{user.name}}` 替换一次；创建会话不生成模型开场。开局 state 数组只能覆盖已声明的 run 根，按整根替换并校验值；没覆盖的根使用定义初值。

presentation 只影响世界详情中的开局预览，不能替代首条助手消息，也不会作为独立节点在每轮重复注入。预览组件不能执行会话初始化、读取 session/run 或代替平台创建会话。

## 世界书

`lorebook.entries` 每项包含：

| 字段 | 类型 / 含义 |
| --- | --- |
| `id` | 必填非空字符串，数组内唯一 |
| `prompt` | 必填非空字符串，模型可用资料 |
| `title` | 可选字符串，用于阅读与管理 |
| `enabled` | 可选布尔；false 关闭条目 |
| `load` | 加载条件，额外允许整数 order |

order 默认 0，同值保留原数组顺序。条目 prompt 与角色 prompt 一样支持作者变量和条件模板，通过 load 后，在预设实际读取该条目的整项或 prompt 时渲染。资料被加载不意味着故事中对应事件发生或人物已经知情。

## 加载条件

角色和世界书使用同类 load。省略 load 默认激活；世界书的 enabled=false 可单独禁用。

| 字段 | 含义 |
| --- | --- |
| `mode` | always / on_mention / never；省略与 always 相同 |
| `keywords` | 非空字符串数组；on_mention 必须有至少一项 |
| `keyword_logic` | any / all，默认 any |
| `exclude_keywords` | on_mention 中，命中任意项就排除 |
| `when` | 与模式结果一起满足的只读状态条件 |
| `order` | 仅世界书 load 支持的排序整数 |

关键词是区分大小写的字面匹配，范围为当前准备的摘要、保留历史和本轮输入。always 仍受 when 约束；never 不加载。它不是在场人物识别或“仅匹配最后一句”的保证。

~~~text
state.run['coins'].value >= 5
state.session['route'].value === 'lighthouse'
~~~

when 仅允许安全子集：字符串、数字、布尔、null、`! + -` 一元运算、比较、算术、严格相等、`&& || ??` 和三元表达式。条件通过单个状态 ID 的 value 读取已捕获的快照，可继续访问对象字段和数组下标。不提供赋值、循环、网络或其他 JavaScript 函数。详见[表达式实现](../../packages/sr-sdk/src/when-expression.ts)。

## 世界资源目录

世界卡 0.5 和 0.6 共用一个可选的有序分组数组。type 在卡内唯一，items 中的 id 跨组唯一。资源组不声明 media。内置 sprite、background 接受图片，music、sound 接受音频。自定义 type 可以包含图片或音频，需要非空白的分类 prompt。内置组的 prompt 可省略。每一项都需要 id、asset 和非空白的 prompt。资源说明以原文提供。

```json
{"resources":[{"type":"evidence","prompt":"调查时可展示的证物。","items":[{"id":"receipt","asset":"sr-asset://assets/receipt.webp","prompt":"柜台上的收据。"}]}]}
```

读取旧文件或已安装资源时会移除旧版分组的有效 media 字段。导出保留组与条目的顺序，以及省略字段、空数组和空组的区别。旧扁平结构、characterId 和未声明的字段均会报错。包内素材按媒体类别检查扩展名，ZIP 必须包含声明的文件。独立 JSON 可以引用不带凭据的 HTTP(S) 地址；导入时不下载远端文件。组件也可用世界资源基址直接读取包中未登记的文件。

安装新版后，数据库中的旧资源目录在读取世界详情、启动游玩或导出当前定义时也会报错。仍可下载保存的原件，手动修改后导入为新世界；原会话保留原 worldId。内置清单只安装缺失的世界与预设。已安装预设的更新方法见[预设创作](../creator/presets-and-models.md)。

## 作者正文模板

角色与世界书的 prompt 接受 EJS。导入或更新时仅编译检查语法并保留原文；构建候选时按 load 选材，首次读取一条已选正文时执行，并缓存到本候选结束。每条正文的独立作用域提供只读的 user.id、user.name 和三域状态记录。正文错误报告对应材料及源位置。

例如 `<%- state.session.find(r => r.id === '账本')?.value?.余额 ?? 0 %>` 输出当前余额。开局 content 仍只在创建会话时替换精确的 `{{user.name}}`。加载条件见上一节，正文示例见[组织世界内容](../creator/world-content.md)。

## 状态定义

~~~json
{
  "run": [
    {
      "id": "coins",
      "type": "number",
      "value": 12,
      "description": "旅人的金币。",
      "min": 0,
      "rules": {
        "coins": "确认收支后更新余额；报价和计划不改变金币。"
      }
    }
  ]
}
~~~

state 可包含 global、session、run 三个数组。域内按 id 唯一，省略的域按空数组处理。每项字段如下。

| 字段 | 必填 | 约束 |
| --- | --- | --- |
| `type` | 是 | string / number / boolean / json |
| `id` | 是 | 域内唯一的根名，支持中文 |
| `value` | 是 | 符合 type 的 JSON 值；json 可为数组或对象等安全 JSON |
| `description` | 是 | 非空字符串，说明含义 |
| `min/max` | 否 | 仅 number，有限数字，范围合法 |
| `rules` | 否 | 规则路径到非空文本的对象，可为空 |

根名和对象字段允许中文，但不能含点号或方括号，不能使用 `__proto__/prototype/constructor`。规则路径可写 `hero.name`、`clues[]` 等；数组元素规则只描述语义，不成为可直接写入的路径，也不要求每个字段都有规则。

状态根只接受上表字段，包含 load 的定义会被拒绝。标准预设默认输出全部 run 记录。启用状态更新时，主叙事可更新已声明且有当前值的 run 根。SDK 可按已有路径提交允许的作用域写入；生成期间受运行锁约束。使用 [n] 下标定位已有数组元素，增删元素时替换完整数组。具体示例见[状态与规则](../creator/state-and-rules.md)，精确运行契约见[状态定义与运行时](../runtime/state-v2.md)。

## 组件与挂载

组件声明形式：

~~~json
{"id": "HarborStage", "path": "sr-asset://components/HarborStage.tsx"}
~~~

0.6 要求每个组件提供 id 和包内 TSX path，ID 匹配 `^[A-Za-z][A-Za-z0-9_]*$`。0.5 也可使用 `component` 字符串存放内联 TSX。至少提供 path 或非空 component；同时提供时 path 优先，读取失败不回退。组件 ID 满足 `^[A-Za-z_$][A-Za-z0-9_$-]*$`，数组内唯一。

| 挂载位置 | 引用 |
| --- | --- |
| 世界介绍 | `data.presentation: {type:"component", component:"Introduction"}` |
| 角色介绍 | `characters[].presentation: {type:"component", component:"CharacterIntroduction"}` |
| 开局预览 | `openings[].presentation: {type:"component", component:"OpeningPreview"}` |
| 会话舞台 | 0.6 为 `data.ui.stage_component`，0.5 为 `data.stage_component` |
| 舞台扩展 | 0.6 使用 `data.ui.stage_extensions: [{id, slot, component}]`，其中 `composer.button` 引用输入框上排的同包组件，全部位置见[舞台组件与插槽](../sdk/07-components.md) |
| 消息片段 | 显示规则的 replacement.component |

所有显式组件引用都必须存在；stage_component 也不例外。不指定 stage_component 才使用官方舞台。仅登记组件不会自动挂载。

每个模块必须默认导出；内部依赖通过 `./组件ID` 默认静态导入。内置模块包括 react、react-dom/client、react/jsx-runtime 和 @sillyrealms/sdk。世界卡会话舞台还支持静态导入由作者打进 ZIP 的浏览器 npm 包和子路径。组件源码不支持 SDK 子路径、动态 import、require、转发导出或循环依赖。[npm 依赖打包](../creator/packaging.md#会话舞台使用-npm) · [编译规则](../../packages/sr-ui-compiler/src/modules.ts)

世界介绍、角色介绍和开局预览只有受限只读 global API，舞台才有会话/历史/状态操作。两个环境不是同一权限集。具体接口见[SDK 手册](../sdk/README.md)。

## 消息显示规则

`data.message_render.rules` 最多 100 项，每项包含：

| 字段 | 必填 | 约束 |
| --- | --- | --- |
| `id` | 是 | 非空，规则数组内唯一 |
| `name` | 否 | 显示名称 |
| `roles` | 是 | 非空数组，user / assistant |
| `pattern` | 是 | 正则字符串，长度 1–2000 |
| `flags` | 否 | 默认 g，只允许 g/i/m/s/u 且不重复 |
| `replacement` | 是 | markdown/html 的 text，或 component 的组件 ID |

replacement 为 `{type:"markdown",text:"..."}`、`{type:"html",text:"..."}` 或 `{type:"component",component:"..."}`。文本替换内容最多 100000 UTF-8 字节。组件接收 match、groups、namedGroups、message、runId；第一个捕获组是 groups[0]。

规则用于官方正文渲染链路。自定义舞台如果不使用相关正文组件，平台不会自动把规则插入作者布局。显示替换不改写持久正文或状态。[完整使用方法](../sdk/06-rendering.md#消息替换组件)

## 资源和大小限制

| 对象 | 当前限制 |
| --- | --- |
| world.json | 10 MiB |
| 上传 ZIP | 256 MiB |
| ZIP 解压内容 | 1 GiB |
| ZIP 条目 / 文件目录总数 | 10000 |
| 单个组件源码 | 1 MiB |
| 组件源码合计 | 2 MiB |
| 组件 / 消息规则数量 | 各最多 100 |
| 状态值/定义大小与深度 | 由共享状态校验器检查；1 MiB、32 层 |
| when / 正文模板单个条件 | 4096 UTF-8 字节、256 个受检节点；状态路径最多 32 段 |
| 每份角色/世界书正文模板 | 最多 32 层条件嵌套、256 个 if/elif 条件 |

这些是上限，不是建议目标。不要为了状态显示把整段历史或大量媒体塞进 JSON 状态。

ZIP 只允许根 world.json、components/、assets/；拒绝重复或大小写/Unicode 冲突路径、符号链接、加密 ZIP 和特殊文件。路径使用原始 Unicode，不预先 URL 编码。单独 JSON 导入不能引用包内组件或 sr-asset 资源。[打包操作](../creator/packaging.md)

## 导入与运行边界

world:check 使用当前导入和模块检查能力，但不执行组件、调用模型、下载远程素材或评判剧情效果。声明式资源可检查，组件运行中动态拼出的路径仍需实际打开验证。

手动导入列出 ID 相同或名称去除首尾空白后相同的全部副本。首次导入采用 data.id，继续导入为新世界卡时生成新 UUID，覆盖沿用目标 ID。导出写入当前安装的 ID。旧卡仅在缺少 data.id 时从旧发行 UUID 读取身份。发现候选时显示已安装与待导入的发行版本，可覆盖指定副本或继续导入为独立世界。兼容的覆盖保留该副本的会话、状态与管理设置，支持同版本重装。带正式更新源的卡可由玩家明确选择并确认[应用指定发行版](world-updates.md#应用指定版本)，在同一 worldId 下替换作者内容并保留会话和运行状态。世界导出重建作者卡与资源，不是运行数据库备份。默认叙事预设、帮答预设和模型绑定由应用管理，不随世界卡导出；不能依赖作者本地 ID 让接收者自动取得同样模型。

参考来源：[解析/导出](../../apps/server/src/domains/worlds/parser.ts) · [资源校验](../../apps/server/src/domains/worlds/assets.ts) · [ZIP 处理](../../apps/server/src/domains/worlds/archive.ts) · [资源路径](../../packages/sr-sdk/src/asset-url.ts)。

世界舞台 TSX 可以按包限定名称导入插件公开的组件，例如 `import ActionList from "sillyrealms/action-suggestions/ActionList"`。世界卡只需像通常一样登记自己的舞台组件。导入世界和创建会话均可在插件安装前完成。舞台实际加载该模块时，从已启用插件的公开组件中解析；缺失时报告具体的组件路径。历史卡中的 `data.required_plugins` 在导入时忽略，重新导出的世界卡省略此字段。
