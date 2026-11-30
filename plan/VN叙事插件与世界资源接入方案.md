# VN 叙事插件与世界资源接入方案

状态为设计稿。本文定义 SR 集成契约；页、标签、动画、阅读操作与可播放样例见[VN 演出协议 v1](VN演出协议v1设计.md)。此前样例将行动建议列在 VN 之后；本方案按新的节点位置安排模型输出，幕末才显示建议的交互保持一致。[配套实施任务](VN叙事插件与世界资源实施任务.md)

## 1. 先确定节点 prompt

标准叙事模板将「视觉小说演出」紧接在「行动建议」之后，默认关闭，用户在叙事预设中启用。建议新装模板的能力节点次序为 `stateUpdate → actionSuggestions → vn → characterSprite`。提示消息仍按作者保存的节点次序编译，每个启用节点独立成一条消息；调整节点位置不改变解析器的识别能力。帮答预设没有 VN 能力。

```json
{
  "id": "vn",
  "name": "视觉小说演出",
  "kind": "postprocess",
  "role": "system",
  "enabled": false,
  "prompt": "{{system.vn}}"
}
```

**下面是 `{{system.vn}}` 展开后的固定提示文案，可直接供模型使用。** 在这段文案末尾，系统附本轮资源目录、可选角色立绘索引和起始舞台。整段构成一个变量值，不需要二次解析作者模板。

```text
把刚写完的本轮叙事演成一幕视觉小说。正文应能独立阅读，演出和正文保持人物、事实、信息揭示顺序及最终局面一致。演到需要玩家决定的位置收幕，不替玩家选择，不演绎行动建议的结果。

在本轮能力数据块序列中，按当前预设的位置输出一个完整的 <vn version="1" title="幕名">…</vn>。启用行动建议时，按标准预设先完成行动建议，再写演出。正文、状态更新和行动建议都放在 vn 外面。使用普通 XML 文本，文字中的 & 和 < 写成 &amp; 和 &lt;。不要输出代码围栏。

每次值得让读者停一下时写一页。一个 <char id="角色ID">对白</char> 或 <narration>旁白</narration> 就是一页。对白和旁白写给玩家阅读，用与正文相同的语言。背景、音乐、进退场写在它们所服务的那一页前。场景指令本身不占页。最后一条阅读元素之后直接闭合 vn。

沿用给定的起始舞台，只写变化。<background id="背景ID"/> 只换背景，在场角色保持立绘、站位和持续动作。可选的 transition 取 fade（默认淡入）、iris（圆形揭幕）、dissolve（叠化）或 cut（立即换图）。要让谁离开镜头，就单独为谁写 hide。背景、进退场可以在同一页开始。音乐单独用 <music id="音乐ID"/> 切换，之后循环。
用 <show char="角色ID" sprite="立绘ID" position="left|center|right"/> 登场或更新已有角色。首次默认居中、呼吸并轻微上浮淡入；可写 enter="from-left|from-right" 和 idle="breathe|sway"。已在场角色省略的属性沿用原值。对白页可用 char 的 sprite 属性换表情。<hide char="角色ID"/> 默认下沉淡出，也可写 exit="to-left|to-right"。
在具体词句之后插入 <fx char="角色ID" name="hop|tilt|nod"/> 或 <sound id="音效ID"/>，到该词时触发一次。动作可交给听者。音效也可独立放在页首。普通对白可以只写台词，持续动作无需重复。
只用所给 ID。角色的 sprite 必须属于该角色；background 用 background 资源，music 用 music 资源，sound 用 sound 资源。缺少对应素材时用文字完成这部分表达。有可读剧情即可用纯旁白或对白演出。
```

默认变量实际展开时用合法的单值示例帮助模型，例如提示末尾可以固定附以下一句；表述中的竖线表示可选值，禁止把整串写入输出。

```xml
<char id="li-niaoer">签是姐姐写的。<fx char="li-yuer" name="nod"/>就差您那一勺了。</char>
```

上述例子说明形状。实际系统提示的示例应标注「示意 ID，仅在本轮目录存在时可用」，或从本轮角色索引选取，避免把小饭馆的人名带进其他世界。

**变量契约。** 对作者暴露两个叙事模板变量。`{{system.vn}}` 是可单独使用的完整指令，展开为「平台维护的 v1 协议文案 + 本轮只读材料」。`{{world.resources}}` 单独输出同一份模型可见世界资源数组，供需要完全自写 prompt 的作者使用。默认 VN 节点只填前者。二者都是叙事预设变量，可出现在任意叙事节点并按出现次数计费；开启能力和历史旁注仍由 `id=vn, kind=postprocess, enabled=true` 决定。空 prompt 按现有空节点规则处理，不强制补发协议。变量只展开一层，目录里的花括号、作者说明、历史台词不再作为模板执行。

**版本与旧预设。** 使用现有 schemaVersion 3 的可选能力节点。不在加载、导入、生成时插入或重排旧节点。已有用户通过预设编辑器的「添加视觉小说能力」显式加入缺失节点，放到行动建议后；没有行动建议时追加到节点列表末尾。标准模板创建、恢复与开关均使用相同默认值。老自定义节点可能已占用 `vn` ID：保留原有 `kind=text` 的语义，不将它识别为能力；显式添加时提示作者先改其 ID，避免升级导致旧预设无法打开。变量选择器按叙事/帮答类型显示。

## 2. 世界卡提供通用的命名资源目录

在世界卡 `data` 下添加一个可选有序数组 `resources`。这份目录登记可按 ID 引用的世界级素材；ZIP 的 `assets/` 继续存放字节。现有角色的 `characters[].sprites` 按角色作用域复用，不把同一立绘再登记一遍。小饭馆可以这样声明（路径取自现有素材）：

```json
{
  "resources": [
    {
      "id": "hall-morning",
      "type": "background",
      "asset": "sr-asset://assets/backgrounds/hall-morning.webp",
      "prompt": "早市时的小饭馆前堂，门开着，阳光照进柜台。适合白天营业。"
    },
    {
      "id": "quiet-company",
      "type": "music",
      "asset": "sr-asset://assets/music/quiet-company.ogg",
      "prompt": "安静温和，适合收摊后轻声交谈。"
    }
  ]
}
```

| 字段 | 约定 |
| --- | --- |
| `id` | 必填稳定标识，复用世界卡 ID 校验。一个世界的整个 resources 数组内唯一，类型也不能撞 ID。保留作者顺序。与 characterId、角色内 spriteId 分别查表。 |
| `type` | v1 支持用途 `background`、`music`、`sound`。后两者虽都是音频，前者循环，后者触发一次。按用途校验引用，便于后续增加新用途。 |
| `asset` | 必填；与现有立绘一致，使用受支持的 HTTP(S) 或包内 `sr-asset://assets/…`。复用现有导入/打包/资源读取规则；包内图片、音频检查对应路径、允许的媒体类型和文件存在性。远程链接导入只检查引用，实际加载失败按类型降级。 |
| `prompt` | 必填非空普通文本，描述能看到或听到什么、适合何种剧情。作为 JSON 字符串给模型阅读，展示组件不执行它。作者应只写可向模型公开的说明。 |

缺字段的旧卡与空数组都提供空目录。首版整体按作者顺序注入已登记资源；不扫描 assets 文件夹、不由文件名自动造说明。小饭馆原型的 coin、lid、knock 是浏览器合成音，世界卡示例只能登记真实存在的文件；若没有相应音效，模型可直接用旁白表现敲门。导入 → 数据库 → 导出、世界发布更新、组织 ZIP 和 `world:check` 共享同一声明校验。世界卡继续采用 0.3；使用新字段的卡需支持此扩展的平台版本，旧严格读者可能拒绝，应在发布兼容说明中标明。

数据库建议给 `worlds` 增加可空的 `resources_json` 数组列，NULL 对应未声明，显式空数组可如实导出。数据库 v20 → v21 走项目现有的离线升级模式，新建库直接建最新版；保持 v19 → v20 工具的原有目标语义，升级命令可串行使用。普通启动仅打开精确匹配版本。发布更新把资源声明与对应世界内容一起替换，不能改丢该世界的历史 runs。

## 3. 上下文如何注入、如何控制 token

一次 prepareContext 在第一次异步等待前捕获本轮世界资源、角色/立绘目录、当前历史前沿和直属上一条普通助手结果。目录带 asset 的版本随最终请求交给结算，以免生成期间发布了新素材导致验证漂移。读入快照与是否发送给模型是两件事。每个裁剪候选仅在编译到引用变量时序列化材料，并在该候选内复用结果。帮答和摘要走现有正文路径。

`{{system.vn}}` 的动态部分可以稳定序列化如下。以下是示意片段：

```text
【世界资源】[{"id":"hall-morning","type":"background","prompt":"早市前堂，适合白天营业。"}]
【角色与立绘】[{"id":"li-niaoer","name":"李鸟儿","sprites":[{"id":"news","description":"前倾报信。"}]}]
【本幕起始舞台】{"background":"hall-morning","music":null,"actors":[{"char":"li-niaoer","sprite":"news","position":"right","idle":"sway"}]}
```

- `world.resources` 只投影 `id/type/prompt`；角色索引复用已有的 id/name、sprites 的 id/description。URL、包内路径、二进制、历史错误信息均不发给模型。角色正文、世界书、玩家身份仍从原节点获取。内置角色节点也可能已发送立绘，默认聚合变量优先保证单节点自足；只读索引不重复完整人设，两处实际出现的字节都计入预算。
- 起始舞台来自直属上一条普通 assistant 的成功 VN 末态，即使该消息后来被裁剪，也能独立作为本轮舞台材料。首轮、纯文本间隔、无有效 VN 或开局无演出，采用 `{background:null,music:null,actors:[]}`。这样隔了多轮文字再开模式也不会把很久以前的演员拉回舞台。世界发布变更后，对新的生成去除已失效引用（立绘可回退该人当前 default），得到的新起点同时用于提示、校验与本轮存档；阅读旧档按旧档处理。
- 目录为空仍可启用 VN，用纯文字页；节点关闭时，默认预设不发送 VN 提示、目录或历史 XML。输出上限、估算和裁剪沿用该叙事预设，正文、XML、其他能力共享一次响应预算。所有材料和历史旁注在**估算之前**进入真实请求，每个候选重新核对。超限沿用现有裁剪/摘要/容量诊断，不静默截断 XML，不承诺固定缓存命中率。

## 4. 一次生成如何解析并持久化

**从流式正文到结算。** splitter 把 `vn` 加入保留标记，支持跨 delta 的 `<v`、带属性的根和末次 provider 完整快照。玩家实时读普通正文，VN 在成功结算后可播放。现有 extractCapability 只接受无属性的开标签；给 VN 单设根元素提取与有限 XML 解析，支持引号内的 `>`，不放宽另三种能力的标签规则。外层保留标记探测沿用大小写兼容，抽出的 VN XML 按 v1 的小写元素、允许属性、层级及枚举解析。文本中保留标签需 XML 转义，拒绝 DTD、外部实体、嵌套 VN 及多根 VN。能力间独立处理；坏 VN 不用其他标签来补尾，也不阻塞有效状态或建议。

**处理结果属于这次助手回复。** 沿用 `runs.capabilities_json.vn`，由同一个 run 的当前 `assistant_entry_id` 定位。消息正文始终是公开叙事。建议下列判定：

| 输出 | 存储与展示 |
| --- | --- |
| 缺 VN | 不建 vn 键。查询返回缺失，阅读显示正文。 |
| 单个合法且至少一页 | `success`，保存可重播剧本、起止舞台与实际引用。 |
| 正文可读、局部资源错误 | `partial_success`。保留原始 XML 和按白名单归一化的可播放 XML。错音效或失效动作略过；坏背景保持当前背景；有明确角色且能解析 default 才回退立绘；未知说话人保留为旁白并记录诊断。背景引用错误只影响该条换图指令，同页合法的 show、hide 和 music 仍各自执行。 |
| 根边界损坏、重复块、未知版本、结构错误、空幕 | `invalid_tag / unsupported_version / invalid_script`，保存错误码和可可靠归属的原始 VN，不产生可播放数据。不能确定边界时不把整段含其他能力的输出复制进 VN 记录。 |
| 处理器或存储投影错误 | 隔离为 VN 的 `processing_error`，可读正文和其他能力仍可使用。结算事务整体失败则无任何新提交。 |
| 用户停止、超长截断等走 stopped 结算 | 按现有规则保留可见的部分正文及停止原因，不从半截响应执行/提交能力。已提交 run 的能力才代表可用演出。 |

成功记录示例（当前页只举一行对白）。`rawXml` 是捕获的原文，正常情况下它就是播放/回注来源；只有归一化结果确实不同时才另存 `playableXml`。舞台含背景、音乐、演员及各自立绘/站位/idle；进退场、音效等瞬时事件不属于舞台快照。

```json
{
  "vn": {
    "status": "success",
    "version": 1,
    "rawXml": "<vn version=\"1\"><char id=\"li-yuer\">先把手摊开。</char></vn>",
    "startStage": {"background":"hall-morning","music":null,"actors":[]},
    "endStage": {"background":"hall-morning","music":null,"actors":[]},
    "assets": [{"type":"background","id":"hall-morning","asset":"sr-asset://assets/backgrounds/hall-morning.webp"}],
    "errors": []
  }
}
```

保存本幕及起始舞台用到的素材引用，立绘键为 `char + sprite`，可附当时的角色显示名；数据来自生成快照。无需存整张卡、所有页的逐帧状态或音频文件。历史引用保证追溯到当时的 URI，不保证同路径替换后的字节与旧版相同；取不到媒体则在本地略过，保留可读台词。读取校验各能力的存储形状，坏的单项不拖垮 run。

解析以**实际模型输出**为输入，不接收预设开关。即使 prompt 没启用但模型产出合法 VN，也按同一规则记录；节点开关负责请求提示、模型旁注和官方模式可用性。正文、VN、有效状态、其他能力和最终指标在一次原有结算事务中提交，成功释放写锁后才发通知。重试或重生成复用既有 run 规则：校验 run、预期 assistant 和 tip，在替换事务中清理旧能力，旧 entry 无法读到新结果。历史消息的独立存档从各自的 startStage 重播；重生成不批量重写后继历史。连续下一轮取捕获的实际历史前沿，不能从已替换条目取舞台。手工编辑正文仍沿用原消息处理记录，重生成才产出新脚本。

## 5. 每次加载上下文，VN 数据块追加到哪里

复用 context 的 `model-notes` 源。**每轮都存，每次构造叙事请求都判断回注，默认只给最近一条可见普通 assistant 追加自己的 VN**，沿用此前「叙事积累 + 上一幕 XML」的取舍。已有状态、建议、完整立绘的窗口仍为最近两条。VN 加到最近两条也能实现，但会多带一整幕，与这一版选定的窗口不同。

1. 在完整捕获历史中先按现有规则选最近的可见普通 assistant，再取其中最新一条作为 VN 的唯一候选。用 entryId 对应的 run 结果，避免按时间找「最近一个有 VN 的 run」。
2. 组装每个候选请求时，仅当 VN 节点启用、该消息在最终展开的 auto 历史中，且该消息自身有可播放 VN，才用 `playableXml ?? rawXml` 追加一个完整 `<vn …>…</vn>`。缺失、损坏、失败、被裁掉或已归入摘要就不附，也不回补更早一幕。
3. 固定旁注顺序为 `state_update → action_suggestions → vn → character_sprite`；只有启用且可用的项才出现。正文后空一行、各能力块间一个换行。直接附带属性的原 XML 根，不再套第二层 vn。此处的固定顺序与作者调整提示消息次序互不干扰。
4. 这一步位于最终消息组装内部、预算估算之前。不得在 `prepareContext` 返回后再拼尾巴。显式角色的历史 JSON 变量维持已有公开投影，帮答、摘要、世界书关键词激活不吃 VN；数据库 entry 正文也不被改写。相同消息另一次编译仍从干净正文开始，避免双附。
5. 例：A、B 各有一幕，玩家提交 C。候选保留 A、B 时，A 只有原规则允许的其他旁注，B 的建议后附 B 的 XML，C 是用户输入。若 B 是纯文字或坏幕，不把 A 移到 B 后面。若 B 被摘要覆盖，其 XML 消失，最新有效起始舞台仍由捕获前沿决定。最近一条消息的归属、最近一幕的回注和下一幕的起点分别可验证。

## 6. 取回、播放与恢复

新增按消息读取的 `GET /api/v1/sessions/:id/entries/:entryId/vn`，校验 session 归属。返回该条自己的可播放数据、起始舞台、素材引用和状态；缺少 VN 是普通空结果，错误 entry 或跨会话访问按现有语义返回错误。列表与 SSE 的 VN 部分只需状态、版本、页数和条目标识，避免反复广播长 XML 或失效原文；按需查询才返回完整可播放内容。对已有 run 响应的其他能力字段保持兼容。提交后发 `vn.changed`，带 sessionId/runId/assistantEntryId 和状态；重生成时通过既有删除、终态与按条读取清除旧画面。SDK 只读能力开关来自当前叙事预设，不增设会话业务开关。

官方舞台按条加载。选择 VN 模式且有可播放结果时，用 startStage 加剧本重放；其他情况直接读正文。普通阅读沿用完整立绘快照，VN 播放由自身剧本驱动，避免两处同时改一组演员。末页显示同一条消息的行动建议，并复用平台 Composer 的编辑、自由输入和提交。查看历史幕仅重放；实际提交仍绑定当前会话末端。首次观看从幕首开始，已完成回到末页，读到一半恢复该页完整文字；建议首版以设备本地的 sessionId + assistantEntryId 记阅读页，新的 entry 自然有新游标。重进或回看静默重建舞台，再按当前声音偏好续播 BGM。单页回放、重播、动效开关不创建 run，也不重复业务写入。

## 7. 计划变更文件目录

下列路径描述实施范围。花括号列出同目录涉及的文件；「增」「改」指实施时的动作。本设计无需删除文件。

```text
SillyRealms/
├─ data/initial/
│  ├─ presets/标准叙事.json                             改 加入可选 VN 节点
│  └─ worlds/{xiaofanguan/world.json,小饭馆.zip}        改 声明并打包示例资源
├─ apps/server/src/
│  ├─ infrastructure/database/{schema-v21.ts,connection.ts}  增表结构版本、改离线升级和打开校验
│  ├─ modules/worlds/{types,validation,assets,repository,service,parser}.ts  改 声明、存取与导入导出
│  ├─ modules/presets/{schema,service}.ts               改 节点、叙事变量与只读能力
│  ├─ modules/sessions/{types,output,run,service,repository}.ts  改 能力存档、按条读取与列表投影
│  ├─ usecases/context/{capture,types,capabilities,candidate}.ts  改 捕获目录、前沿与传递
│  ├─ usecases/context/stages/{materials,assemble}/index.ts     改 变量惰性渲染及候选预算
│  ├─ usecases/context/stages/materials/vn.ts            增 固定协议提示与模型材料投影
│  ├─ usecases/context/stages/model-notes/{vn,index}.ts  增 VN 来源、改按条选择与排序
│  ├─ usecases/narrative/postprocess/{vn,processor,stream-splitter}.ts  增 VN 提取，改能力汇总与流式分离
│  ├─ usecases/narrative/{execute,events,types}.ts       改 绑定候选、结算后事件
│  ├─ infrastructure/events/session-events.ts            改 声明提交后事件
│  └─ routes/{sessions,narrative}.ts                     改 单条演出查询与响应契约
├─ packages/sr-sdk/
│  ├─ src/vn/{script,stage}.ts                          增 受限语法、纯分页与舞台归约，供前后端共享
│  ├─ src/{stage-contract,stage/runtime,stage/index.tsx}  改 类型、只读查询和能力暴露（前两项 .ts）
│  └─ package.json                                      改 包导出与所选 XML 解析依赖
├─ apps/web/src/
│  ├─ features/presets/{PresetLibraryPage,PromptEditorDialog}.tsx  改 节点添加与变量提示
│  ├─ features/presets/{adapter,types}.ts                改 保存与恢复可选节点
│  ├─ i18n/locales/{management,stage}.ts                 改 预设与舞台文案
│  └─ {frame.tsx,stage-frame-protocol.ts,stage-host/commands.ts,transport/session-events.ts} 改 按条读取与事件
├─ data/components/sillyrealms/stage-components/{VisualNovel,Stage,ReadingPane}.tsx  增 播放器，改 官方模式入口
├─ scripts/upgrade-world-resources-db.mts                增 v20→v21 的显式离线入口
├─ {package.json,pnpm-lock.yaml}                         改 命令与依赖锁
├─ docs/{reference/world-card,creator/presets-and-models,runtime/server-narrative,runtime/server-http,runtime/server-events,runtime/web-runtime,sdk/02-session}.md  改 对外契约
└─ AGENTS.md                                            改 核心链路、数据库版本和协议边界
```

测试与对应模块同目录，具体回归入口和交付顺序见[实施任务](VN叙事插件与世界资源实施任务.md)。现有上下文约定和世界资源边界分别见[Server 叙事](../docs/runtime/server-narrative.md)及[世界卡参考](../docs/reference/world-card.md)。
