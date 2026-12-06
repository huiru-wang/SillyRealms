# VN / Galgame 普通插件技术方案

建议发布可单独安装的 `sillyrealms/visual-novel`。一次主叙事生成可独立阅读的正文和一个可选演出块。插件在服务端捕获剧本，在世界舞台内解析并播放。世界作者可以只使用播放器展示手写剧本，也可以接入按轮生成的阅读模式。[实施任务](VN普通插件实施任务.md)列出插件交付与基础资源契约的依赖。

## 旧版哪些部分值得迁移

| 依据 | 实际行为 | 迁移决定 |
| --- | --- | --- |
| `8ad907e` 集成，`350b325` 调整，`a9649cb` 移除。删除前的基线是 `7ec3f0d` | [参考组件](../resources/components/sillyrealms/stage-components/VisualNovel.tsx)与删除前的文件内容相同。它包装 `sr-galgame`，调用旧 SDK 的 `compileVN` 和元素的 `loadCompiled`，管理事件和卸载 | 保留 XML 作者入口、幕末回调和实例生命周期。解析器与播放器随插件分发 |
| 基线的 `packages/sr-sdk/src/vn/{protocol,player}.js` | 浏览器用 DOMParser 将 XML 编译成逐页人物、背景、音乐和触发点。播放器负责逐字显示、前景人物、进退场、回看、声音与动效 | 按原有演出语义迁入包内，移除对 `window.SRVN` 和 SDK 顶层副作用注册的依赖。使用组件自己的 DOM 和媒体实例 |
| 基线的 `data/components/sillyrealms/stage-components/ReadingPane.tsx` | 注册「VN 模式」按钮、按轮向前寻找可播幕、保留未读完的一幕并提示切到新幕 | 抽出为插件组件 `VNReader`。正文模式由官方 WorldStory 管理滚动 |
| 基线的 `apps/server/src/usecases/narrative/postprocess/vn.ts` | 检查外层边界并保存 `rawXml`，捕获成功只表示拿到了原文。跨幕状态快照属于旧设计稿中的扩展 | 复用当前插件的保留块和 Run 数据。每幕可单独重播，开场画面由本幕脚本声明 |

可用 `git show 7ec3f0d:<路径>` 查阅删除前的实现。`9e88344` 还记录了一个必须保留的回归用例：切背景时，已在场的人物和音乐继续。演出词汇见[VN v1 协议](VN演出协议v1设计.md)。旧[接入方案](VN叙事插件与世界资源接入方案.md)中的内置预设节点、数据库升级和专用 HTTP 接口属于当时的架构。

## 当前插件契约与接入选择

| 环节 | 工作区已有能力 | VN 的用法 |
| --- | --- | --- |
| 安装与配置 | 普通 ZIP，清单指定 `main`、`ui.components`、可选设置页。安装成功默认启用，可停用或覆盖升级 | 插件页导入；首版无需初始化 KV。声音、动效和阅读模式由读者在舞台操作 |
| 提示词 | `context:afterRender` 接收启用的、已渲染的节点，只能替换已有消息内容，之后宿主做状态指令追加和预算。Hook 按本轮冻结，在独立 QuickJS Worker 执行 | 只对选择 VN 的叙事预设追加指令。保留上一个插件已经修改过的消息 |
| 捕获与提交 | `run:afterGenerate.match` 精确匹配 `sr_ext_*`。每个命中给出完整块和 payload。Hook 返回的 `{data}` 随成功 Run 和正文同事务提交。重生成先清除该 Run 旧插件记录 | 订阅 `sr_ext_vn`，复用现有流式分离器。存档落在 `plugin_run_data`。订阅提交后事件，不在 Hook 内提前宣布可播放 |
| 舞台读取 | 包内组件可用 `useSRPlugin().runData.getRecord(runId)` 读本包记录，使用 `useSRSession()` 分页查 Run、订阅事件。舞台 `useSRWorld()` 提供角色、资源与 `assetUrl` | 记录只存协议数据。舞台按组和资源 ID 解析当前世界素材 |
| 安装与挂载的区别 | 世界可通过限定名导入插件组件。安装本身不会给所有世界插入 UI。静态引用缺失会在加载引用模块时报告路径 | 由世界作者在舞台组合阅读器。插件缺失导致作者舞台加载失败时，用户可用宿主的默认舞台恢复正文 |

实现依据见[插件 SDK](../packages/sr-plugin-sdk/src/index.ts)、[Hook 分发](../apps/server/src/modules/plugins/service.ts)、[结算](../apps/server/src/usecases/narrative/execute.ts)、[舞台契约](../packages/sr-sdk/src/stage-contract.ts)和[舞台资源投影](../apps/web/src/features/worlds/stage-world.ts)。可安装包参考[行动建议插件](../plugins/releases/action-suggestions-1.6.1.zip)。

### 如何选择生成 VN 的会话

建议随插件附一份可导入的叙事预设示例。在标准叙事的副本中增加一个现有格式的自定义节点。空提示词受当前 schema 支持。

```json
{"id":"sillyrealms.visual-novel","kind":"custom","name":"生成 VN 演出","role":"system","enabled":true,"prompt":""}
```

当前宿主会向 Hook 交付已启用的空节点，其 `messages` 为空。插件检查节点的 `kind`、`id` 和当前 `userInput` 消息，找到后把协议追加到 **userInput 已渲染的内容**。不向空节点写消息。用户停用此节点或切回标准叙事，即停止请求演出。未安装插件时，示例中的空节点自身不产生模型消息。此 ID 只在插件与示例预设之间约定。模型自发产生完整保留块时，输出 Hook 仍按实际命中捕获；两个 Hook 的 Worker 各自独立。

启用范围由叙事预设显式决定。Hook 只接收宿主交付的渲染后节点；组内素材说明由预设通过 EJS 的 `resources` 读取。目录为空时仍能生成对白和旁白。

## 资源依赖

插件与作者舞台采用[全项目资源与预设变量契约](世界卡资源分组与小饭馆升级技术方案.md)。`useSRWorld().resources` 按组交付资源 ID 和资产引用。演出命令可同时指定角色与素材：角色 ID 决定本次说话或上场的对象，资源 ID 决定本次显示的图。播放器分别校验演员和素材类型，同一素材可在不同场合复用。已保存的旧 XML 只要其中的角色 ID 和素材 ID 仍可分别解析，即可使用新版读取逻辑。

## 从模型输出到插件记录

```mermaid
flowchart LR
  A[VN 预设与玩家输入] --> B[afterRender 追加演出约定]
  B --> C[主模型一次生成]
  C --> D[公开正文流]
  C --> E[宿主分离 sr_ext_vn]
  E --> F[afterGenerate 返回本轮剧本]
  D --> G[Run 结算事务]
  F --> G
  G --> H[提交事件或重连查询]
  H --> I[VNReader 读取本包记录]
  I --> J[VisualNovel 解析 XML 并播放]
```

建议保留旧 v1 内层 XML，外加宿主支持的保留标签。下例中的两句话讲同一件事，正文和演出均足以让玩家决定下一步。

```xml
打烊时，门外响起两声轻叩。
<sr_ext_vn><vn version="1" title="夜客">
  <narration>打烊时，门外响起两声轻叩。</narration>
</vn></sr_ext_vn>
```

- 每次成功回复最多一个完整 VN 块。正文、VN、`sr_ext_state` 和 `sr_ext_actions` 各自闭合、互为同级。旧的裸 `<vn>` 不受宿主保留块过滤，只用于作者显式传入播放器。提示词示例固定使用新外层。
- Hook 仅做命中数、长度、非空和基本根边界检查。建议限制每幕最多 64 Ki 个 UTF-16 码元，作为插件首版上限。零命中（包括只收到未闭合块）返回空；重复、超限或明显坏根返回小型诊断记录，如 `{status:"invalid",reason:"multiple_blocks"}`。正常记录为 `{status:"captured",rawXml:"<vn …>…</vn>"}`，清单 `runDataVersion: 1`。交给浏览器检查完整 XML 和版本。失败、取消或停止沿用宿主的部分正文和结算规则。
- 每幕从空舞台开始，提示要求在首个需要画面的页面前重述背景、在场演员和音乐。历史继续使用公开正文，不回注整幕 XML。这样能随机回看任意一幕，重做也不需要沿历史重算舞台。代价是模型需重述少量指令，未重述的素材不会跨幕延续。
- 记录保留资源 ID。播放时用当前世界目录解析，发布更新后，同一 ID 可能显示新素材，已删除素材会退化为文字。若产品以后要求逐版还原媒体或从旧库迁出演出，应单独设计版本化资源与数据迁移。现行插件读接口只提供本包 Run 记录。

## 阅读模式与播放器

插件提供两个阅读组件和一个悬浮入口组件。开关与阅读器均在本插件的舞台来源中读取同一个 UI 状态。

| 入口 | 使用方式 |
| --- | --- |
| `sillyrealms/visual-novel/VisualNovel` | 传 `xml` 和可选 `onEndedChange`。解析结果在组件内部复用。首版不向其他包公开旧 SDK 的已编译场景对象 |
| `sillyrealms/visual-novel/VNReader` | 世界舞台将原来的阅读区作为 children 传入。「VN 模式」入口按目标舞台方案由 floating 直接渲染，通过本插件 useSRUIState 与 VNReader 共享模式，保留正文滚动位置和平台输入框 |
| `sillyrealms/visual-novel/VNModeButton` | 登记到 `floating`，返回“VN 模式”按钮；仅在同一舞台存在可用的 VNReader 时展示 |

```tsx
import React from 'react';
import { SR } from '@sillyrealms/sdk';
import VNReader from 'sillyrealms/visual-novel/VNReader';

export default function WorldStage() {
  return <VNReader><SR.WorldStory /></VNReader>;
}
```

**读取与换幕。** 进入模式或重连后，先检查最新 Run；再按需通过 `runs.query({limit:5,cursor})` 向前查找可播幕。同页从新向旧看，仅对有已完成助手消息的 Run 读取记录。跳过空、损坏和未知版本，首次遇到可播幕即可展示；历史回看由用户继续向前翻。若最新轮为纯正文，明确显示当前轮正文，并将较早幕标为「回看上一幕」，避免用户把旧剧情当成刚生成的回复。阅读过程中收到新幕先提示，读者可读完当前页再切换。返回正文、关模式或离开会话都释放音频与动画。

**一致性。** 监听本插件的 `plugin.runData.committed`，同时处理 `run.created`、终态和删除，避免无记录的新轮一直显示为加载中。以 `runId + assistantEntryId` 标识尝试。重做开始即撤下被替换的当前幕或待播幕；断线取消读取，重连重新查询当前 Run 和记录。用 AbortSignal 和请求代次丢弃迟到结果；刷新后从本幕第一页开始。仅在读者打开模式时查询，分页沿游标前进，当前舞台实例复用已读结果，重做、删除或重新连接时使相关缓存失效。

**演出。** 解析允许的 v1 元素，限制页数和指令数量并为超限写回归用例；拒绝 DTD、错误根、未知版本和无可读页的脚本。逐页处理 `background/show/hide/music/sound/char/narration` 与行内 `fx/sound`。按当前世界目录核验资源 ID 和媒体用途，独立解析本次演出的演员，再交 `world.assetUrl` 解析素材。未知说话人保留台词，失效媒体只跳过对应指令。只把文本作为文本节点显示。对白按字素推进，触发点与旧编译器统一用 UTF-16 下标，同位置按源顺序执行。回看静默恢复目标页，跳过打字只补全本句，避免重放剩余音效。声音由用户开启，尊重减少动效设置。

**输入与降级。** 正文和演出共用平台 Composer。世界若采用独立 ActionList，可由世界在两种模式共用的可见区域布局，点击建议继续填写草稿。VN 无需读取行动建议插件的数据。读档失败保留正文，显示平台通知与本地重试；无记录是正常结果。作者舞台静态导入未安装的插件时，错误发生在 VNReader 挂载之前，此时走宿主已有的默认舞台恢复操作。

## 计划变更文件目录

以下为实施范围，均为拟议变更。插件 UI 编译器要求包内模块默认导入并默认导出组件。让 XML 解析作为 VisualNovel 模块内的普通函数，私有 Player 默认导出 React 组件；无需开放任意 JS 库导入或恢复全局自定义元素注册。

```text
SillyRealms/
├─ plugins/
│  ├─ sillyrealms/visual-novel/
│  │  ├─ manifest.json                       新增，声明 Hook、组件、悬浮入口扩展及记录版本
│  │  ├─ main.js                             新增，预设识别、提示词追加和块捕获
│  │  └─ components/
│  │     ├─ VisualNovel.tsx                  新增，公开 XML 入口、解析与素材绑定
│  │     ├─ VNModeButton.tsx                 新增，舞台悬浮入口与共享 UI 状态
│  │     ├─ Player.tsx                       新增，私有逐页播放、音画与清理
│  │     └─ VNReader.tsx                     新增，模式切换、按轮读取与历史回看
│  ├─ examples/visual-novel/
│  │  ├─ VN叙事.json                         新增，可独立导入的示例预设
│  │  └─ WorldStage.tsx                      新增，作者接入示例
│  └─ releases/visual-novel-1.0.0.zip       新增，根含 manifest 的普通插件安装包
├─ apps/server/src/modules/plugins/
│  └─ visual-novel.test.ts                   新增，真实包加载、Hook 和结算契约回归
├─ apps/web/tests/
│  ├─ visual-novel.test.mjs                  新增，隔离编译、阅读模式和播放回归
│  └─ fixtures/visual-novel/一文买春风.xml    新增，历史脚本回归样本
└─ docs/
   ├─ runtime/server-plugins.md              修改，记录 VN 的分发、预设与数据约定
   └─ sdk/07-components.md                   修改，给出普通插件组件的世界接入示例
```

基础资源读写、数据库、变量提供方与宿主文件树统一见[世界卡资源分组方案](世界卡资源分组与小饭馆升级技术方案.md)。本文件仅列后续插件的计划改动。实际 ZIP 导入、模型生成和真机播放在实施后分别验收。
