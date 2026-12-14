# SR 0.8 的 world.json 字段

| 字段（除 spec_version 外均在 data） | 作者怎样使用 |
|---|---|
| spec_version、id、name | 格式版本、长期稳定的世界 ID、作品名。发行版本单独管理。 |
| publication | authors 写真实署名，可附作者链接；creator_notes 写面向玩家的作者说明。release 的 version、published_at、notes 写本次发行的三段版本、带时区时间和版本说明。homepage 是作品主页，update_url 是可选的 HTTPS 版本目录。保留原作者与迁移署名的区别。 |
| cover、tags、presentation | 封面 URI、分类和世界介绍。介绍使用 markdown/text 或 component/component；角色和开局也可用同一展示结构。介绍不会自动成为模型材料。 |
| characters | 每人有 id、name，可有 prompt、presentation、avatar、load（排序使用 load.order）。至少一位 user_selectable。prompt 可以含秘密，介绍只放玩家可见内容。 |
| openings | 每项有 id、name、公开首消息 content，可配 presentation、可玩名单 user_character_ids 和 state。建局时只替换精确的 {{user.name}}；覆盖是已声明 run 根的完整值。 |
| lorebook.entries | id、title、prompt、enabled、load。load 支持 always、on_mention、on_demand（load.description）、never、keywords、keyword_logic、exclude_keywords 与排序；匹配当前和上一 Run 内的全部公开对白，保留大小写。不同激活时机须核对。角色和世界书 prompt 支持 EJS，可读取 user 与三域状态；不支持 load.when。 |
| state | global 跨该世界的会话共享，session 属于单局，run 随轮次继承。每个根写 id、type、value、description，可附 rules，number 根可限 min/max。rules 是更新提示。标准预设主要展示 run；session/global 的模型可见性须经材料或预设显式读取。 |
| resources | 有序的 type 分组与 items；每项有全卡唯一 id、asset 和 prompt。内置 sprite、background、music、sound；自定义组需说明用途。 |
| ui.components、ui.stage_main、ui.stage_slots | 登记模块 ID 与 TSX 路径；介绍、消息规则等通过 ID 挂载。ui.stage_main 可替换默认阅读舞台，ui.stage_slots 支持 header、story.before、story.after、sidebar、floating、composer.button 六个位置。 |
| ui.message_rules | 按 roles、pattern、flags 匹配正文，replacement 可为 Markdown、HTML 文本或组件。消息组件接收 match、groups、namedGroups、message、runId；groups[0] 是第一个捕获组。规则改变显示，送模过滤是另一项能力。 |
| extensions | 保存作者扩展元数据；使用平台约定的键才会触发对应平台行为。 |

世界书与角色共用资料 ID 命名空间。以稳定 ID 连接开局、角色、状态和组件，数组顺序用于原顺序有意义的位置。会话创建时读取开局与身份，叙事准备时按预设加载模型材料，渲染时组件才取得绑定的 SDK 对象。

[格式契约](../../../docs/reference/world-card.md) · [发行字段](../../../docs/creator/world-publishing.md)
