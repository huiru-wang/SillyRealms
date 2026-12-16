# 组织世界内容

把作品拆成玩家身份、其他人物、开局和世界资料，模型就能在合适的时候获得合适的内容。本章中的片段应合并到已有 `world.json`，可在[小饭馆世界卡](../../data/initial/worlds/xiaofanguan/world.json)中查看角色、开局和世界书的实际声明。

## 角色：区分玩家身份与其他人物

`data.characters` 同时容纳玩家可扮演身份和世界中的其他人物。至少一项需要 `user_selectable: true`。同一世界可以有多种可选身份，创建会话时选择其中一种。

~~~json
{
  "id": "keeper",
  "name": "林舟",
  "presentation": {"type": "markdown", "text": "守灯人，熟悉雾港的航道。"},
  "prompt": "林舟守护旧灯塔多年，说话简短。他认识信封上的旧印记，但不会在初次见面时直接说明全部来历。",
  "user_selectable": false,
  "load": {"mode": "on_mention", "keywords": ["林舟", "灯塔"]}
}
~~~

`presentation` 面向玩家展示；`prompt` 用于模型演绎。身份、经历、说话习惯和知情范围写在 prompt 中；会随剧情变化的银币、位置、关系进度写入状态。角色 `id` 应稳定，`name` 可以是中文。`load.order` 控制角色材料的排序；不指定时为 0，同值保留原数组顺序。

「角色信息」列出常驻角色，每位角色各占一条记录。主提示用 `<%- user.id %>` 和 `<%- user.name %>` 指明用户扮演哪一位。不要把所有角色都写成“你”，否则玩家和模型角色容易混淆。玩家身份也会经过自己的 `load` 条件；初次制作时让它常驻，避免把必要身份意外隐藏。

角色介绍也可以使用 `{type: "component", component: "CharacterIntroduction"}`，引用已登记组件。没有 presentation 时不自动展示 prompt；介绍可能省略角色设定中的秘密。状态的 description 与立绘资源的 prompt 仍是纯文本语义说明。

## 世界书：按事实组织条目

`data.lorebook.entries` 放共享背景、地点、规则和按需出现的细节。每条有唯一 `id` 和非空 `prompt`，`title` 用于管理与阅读。

~~~json
{
  "id": "lighthouse-custom",
  "title": "灯塔的规矩",
  "prompt": "旧灯塔入夜后只接待持信的访客。守灯人需要先核对信封印记，才会谈起旧日航线。",
  "enabled": true,
  "load": {
    "mode": "on_mention",
    "keywords": ["灯塔", "林舟"],
    "keyword_logic": "any",
    "order": 10
  }
}
~~~

把“灯塔如何运作”和“玩家已经到达灯塔”分开。前者是世界设定，后者是剧情事实。条目进入上下文不代表事件已经发生，也不代表所有人物都知道它。

### 加载条件怎么选

| 写法 | 实际作用 | 适用内容 |
| --- | --- | --- |
| 不写 `load` 或 `mode: "always"` | 进入预设的常驻材料 | 核心世界规则、主角身份 |
| `mode: "on_mention"` | 命中关键词后加入材料；必须提供非空 keywords | 地点、配角、专业知识 |
| `mode: "on_demand"` | 填写 `load.description` 说明何时读取，Agent 可按 ID 读取非空 prompt | 查账、辨认印章、需要配角出场说话 |
| `mode: "never"` | 不加入模型材料 | 只供组件/条件读取的控制信息 |
| 世界书 `enabled: false` | 关闭该条目 | 暂停使用的资料 |

关键词区分大小写。扫描当前 Run 和上一 Run 的全部公开对白，含当前输入；同一 Run 内的多条助手回复均保留。任一排除词出现就跳过；keyword_logic 默认 any，all 要求所有关键词出现。命中且窗口内尚未加载的资料随当轮输入追加。资料正文可以使用 EJS 读取状态。按需条目每次成功读取都会作为一条资料进入对话上下文。后续 Run 沿用已保存的正文，直到所属 Run 被移出窗口。

《小饭馆》1.0.22 在常驻演绎指导中要求模型续写前核对工具目录，用两条 `load.description` 列出具体触发情形。可以在新会话中说「鸟儿，把门打开」，观察是否查阅角色 `li-niaoer`。另开一局说「听说那位客人刚从武帝城回来」，观察是否查阅世界书 `sealed-past`。说「鸟儿，听过龙左剑吗？」时，模型可在一次 `read_materials` 调用中查阅两条资料。上下文已有正文时直接沿用。实际调用由模型决定。

## 开局：同时定义场景与起点

可用 `user_character_ids` 为单个开局指定角色。假设 `keeper` 和 `traveler` 都已声明 `user_selectable: true`，写 `"user_character_ids": ["keeper"]` 让这个开局专属掌柜，写 `["traveler", "keeper"]` 则按此顺序提供两种身份。省略字段时列出所有可扮演角色。多人共用开局正文与初始状态，请核对每种身份下的人称与设定。

每张卡至少有一个开局。玩家可以从不同地点或进度开始，但仍使用同一份人物和世界书。

~~~json
{
  "id": "lantern",
  "name": "灯塔下的约定",
  "content": "你站在灯塔石阶下，信封上的印记在风灯照耀下逐渐清晰。林舟问：“你从哪里找到它的？”",
  "state": [
    {
      "id": "clues",
      "value": [
        "信封上的灯塔印记"
      ]
    },
    {
      "id": "quest",
      "value": "向林舟核对灯塔印记"
    }
  ]
}
~~~

以上片段要求先在 run 状态中声明 `clues` 和 `quest`，例如[状态教程](state-and-rules.md)中的定义。开局覆盖以**完整根字段**为单位；没列出的根沿用定义的初值。对象根一旦覆盖，要给出希望保留的全部字段。

`content` 是保存到会话的第一条助手消息。精确的 `{{user.name}}` 会在创建时替换为选中身份的名称。开局可另用 `presentation: {type: "component", component: "OpeningPreview"}` 或 Markdown 展示对象指定详情预览；预览是给选卡阶段看的，不执行建角或启动会话。见[呈现与交互](presentation.md)。

## 在角色与世界书正文中使用 EJS

每条正文都可通过 `user.id`、`user.name` 读取玩家身份，通过 `state.global`、`state.session`、`state.run` 读取本轮的状态记录。例如，店长根据亲密度决定是否告诉玩家自己的顾虑。

~~~ejs
<% const keeper = state.run.find(record => record.id === 'keeper')?.value; %>
<% if (keeper?.affinity >= 80) { %>
林舟愿意向<%- user.name %>谈起自己的顾虑。
<% } else if (keeper?.affinity >= 60) { %>
林舟只透露自己已经确认的线索。
<% } else { %>
林舟对来客保持戒心。
<% } %>
~~~

预设第一次读到某条已选材料的 prompt 时才执行这条 EJS。只读角色姓名时可以跳过正文。每条正文有自己的局部变量，同一候选内重复读取会得到同一份结果。导入和保存检查语法并保留作者原文；运行时读取不存在对象的属性会中止上下文构建，可用可选链处理确实允许缺失的值。

开局 content 只在创建时替换精确的 `{{user.name}}`。正式玩家输入先展开一次 EJS，再保存为文本。历史消息及表达式产生的字符串按字面使用。角色与世界书正文也可读取 user.input、system.language、characters、lorebook.entries 和 resources，并调用 yaml()。

## 写完后怎么验证

1. 新建会话，核对选中身份与开局文字。
2. 提到一个非主角人物或地点，观察模型是否获得对应设定。
3. 改用另一开局，检查初始线索与任务是否变化；银币等未覆盖值应沿用初值。
4. 对互斥规则，分别建立两局测试。不要只检查应出现的内容，也要检查不应出现的另一条线路是否泄漏。
5. 对正文条件模板，检查阈值两侧及相等时的结果，例如好感度 59、60、80，核对各分支输出。主叙事都应使用对应的当前材料。
6. 执行 `pnpm world:check <创作目录>`，然后按[打包与分享](packaging.md)检查最终包。

加载诊断和模型请求的定位见[排错](troubleshooting.md)。程序能验证结构与表达式，人物是否自然、秘密是否泄漏仍需要实际阅读回复。
