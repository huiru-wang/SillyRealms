# WorldStory 平台化与统一 UI 清单

## 舞台装配原则

1. 创作者可用 `ui.stage_component` 替换主栏中的内容布局，自由编排官方正文与作品组件。隔离会话 frame 在作者根之外固定挂载一份 PlatformComposer，负责草稿、发送、停止、AI 帮答和重新生成。
2. 省略舞台入口即可使用平台默认布局。即便世界和插件的扩展目录都为空，也有一份 WorldStory 和一份 Composer。
3. 给默认或自定义舞台加一个组件时，世界卡只需登记本卡组件，并在 `ui.stage_extensions` 中指定 slot。
4. 插件通过自己的 `components` 和 `ui.stage_extensions` 独立声明 UI。平台从就绪且启用的插件汇总贡献；世界卡无需填写插件 ID、导入组件或替插件重复登记。

## 目标 SDK 公开接口

作者从 `@sillyrealms/sdk` 包根导入 `SR` 和各个 React Hook。以下是面向作者的目标接口；现有包根、世界预览与设置页的实际绑定见[SDK 导出](../packages/sr-sdk/src/stage/index.tsx)、[预览入口](../apps/web/src/world-component-frame.tsx)及[设置入口](../apps/web/src/features/plugins/setting-frame.tsx)。

### 官方 React 组件

| 目标组件 | 主要参数与职责 | 当前状态 |
|---|---|---|
| `SR.WorldStory` | 无必填参数。显示 Run 历史、流式正文和思考，管理正文滚动、流式跟随、翻页定位、输入框避让及正文前后扩展，在可视区底部居中显示“回到最新” | 将官方 TSX 实现迁入会话 SDK，并从包根公开 |
| `SR.MessageBody` | `message`、`runId`、可选 `styleByRole`。渲染单条消息，处理 Markdown、用户指令和消息替换组件 | 保留 |
| `SR.Document` | `content`、可选 `density` 与 `className`。呈现独立 Markdown 文档，共享阅读样式 | 保留 |
| `SR.ErrorNotification` | `message`。通过当前渲染环境上报错误，接入平台通知 | 保留 |

WorldStory 的唯一实现位于 `packages/sr-sdk/src/stage/world-story.tsx`，随隔离舞台的 SDK 一起构建。默认舞台、自定义舞台和恢复模式都渲染同一个 `SR.WorldStory`。它可在插件目录为空时直接使用，发行物无需单独的官方 UI 插件。StageFrame、SessionRuntime、PlatformComposer 及内部编辑器继续由宿主管理。新版作者直接放置 `<SR.WorldStory />`，由所在布局分配阅读区尺寸。slot 名只用于清单，渲染出口属于平台内部。

### 官方 UI Hook 和数据 Hook

| Hook | 用途 | 环境与变更 |
|---|---|---|
| `useSRUIState(key, initialValue)` | 在同一舞台实例、同一来源内按 key 共享并订阅临时 UI 状态，返回值与 setter | 新增；会话内的世界及插件组件 |
| `useSRWorld()` | 世界元数据、角色、资源、资源地址和全局状态查询 | 保留；会话与作者预览 |
| `useSRSession()` | 会话状态、最新 Run、历史读取、事件、发送与填写草稿 | 保留；会话 |
| `useSRState(path, target)` | 订阅指定状态值并刷新；会话内可写 | 保留；会话。作者预览仅显式 global 只读 |
| `useSRStateAPI()` | 按目标批量查询或更新状态 | 保留；会话 |
| `useSRPlugin()` | 读取当前插件在当前会话指定 Run 的记录 | 保留；会话内由所属插件的模块绑定 |
| `usePluginKV(key, defaultValue)` | 读写当前插件设置页的持久 KV | 仅插件设置页 |

### 作者可提供的 UI 与基础控件

| 作者提供的 UI | 登记位置 | 加载环境 |
|---|---|---|
| 世界自定义舞台根 | 世界 `ui.stage_component` | 会话，替换 StageFrame 主栏中的默认内容 |
| 世界或插件的舞台扩展 | 各自的 `ui.stage_extensions[]` | 会话，按五个 slot 的展示时机加载 |
| 世界、角色、开局的展示组件 | 相应的 `presentation.component`（type 为 component） | 只读作者预览 |
| 世界消息替换组件 | `message_render.rules[].replacement.component`（type 为 component） | 会话中由 SR.MessageBody 按匹配结果加载 |
| 插件设置页 | 插件 `ui.setting` | 独立设置 frame，仅提供 usePluginKV |

世界卡组件和插件舞台组件使用各自包的 `components` 登记。插件设置页由 `ui.setting` 单独指定入口文件。消息内的替换组件以一条消息的匹配结果为单位；`story.before`、`story.after` 以整段阅读列表为单位。

本轮建议通用按钮、表单、开关、面板继续由作者使用原生 HTML 或包内 React 组件编写。插件设置页还能选用平台主题变量及已有的 `.sr-button`、`.sr-input`、`.sr-field`、`.sr-switch`、`.sr-range`、`.sr-panel` 等样式。Web 管理端的 Button、SelectField、Switch、Modal、PageHeader 等属于宿主组件库。若将来要发布通用 React 控件库，需单独定义可用环境、属性和交互契约。[控件样式契约](../docs/design/UI-SPEC.md) · [插件设置页契约](../docs/runtime/server-plugins.md)

## 清单契约

世界卡在 `world.json` 的 `data` 下、插件在 `manifest.json` 根下，使用同形的 `components` 和 `ui`。组件表提供源码身份，UI 声明通过本包组件 ID 指定用途。登记组件本身不会触发挂载；同一组件可用于多个扩展实例。作品内容改版与内置 ZIP 重发另行安排。

世界卡片段如下。原有世界介绍、角色、开局与消息替换也可以按各自的既有字段引用组件表。

```json
{
  "components": [
    { "id": "JianghuStage", "path": "sr-asset://components/JianghuStage.tsx" },
    { "id": "JianghuMapView", "path": "sr-asset://components/JianghuMapView.tsx" }
  ],
  "ui": {
    "stage_component": "JianghuStage",
    "stage_extensions": [
      { "id": "jianghu-map", "slot": "floating", "component": "JianghuMapView" }
    ]
  }
}
```

插件片段如下。即使世界卡没有编写舞台组件，已安装、就绪且启用的插件也能向平台舞台提供 UI。

```json
{
  "components": [
    { "id": "Handbook", "path": "sr-asset://components/Handbook.tsx" }
  ],
  "ui": {
    "setting": "Setting.tsx",
    "stage_extensions": [
      { "id": "Handbook-map", "slot": "story.after", "component": "Handbook" }
    ]
  }
}
```

| 字段 | 世界卡 | 插件 | 解析与校验 |
|---|---|---|---|
| `components[].id`、`path` | 支持 | 支持 | 新格式统一使用显式 ID 与包内 TSX 路径。同包 ID 唯一；ID 大小写敏感，文件名可以与 ID 不同。建议同一个源码路径只登记一次，再以多个扩展引用 |
| `ui.stage_component` | 可选世界舞台组件 ID | 禁止 | 只能引用本包已登记的组件。其布局职责见下文 |
| `ui.stage_extensions[]` | 支持 | 支持 | 同形、有序的数组，每项包含 `id`、`slot`、`component`。省略或空数组都表示没有贡献 |
| `ui.setting` | 无此用途 | 可选 | 沿用插件包内 `ui/setting/` 下的相对 TSX 文件路径。示例从 `ui/setting/Setting.tsx` 加载独立设置页，无需在 `components` 登记。省略此字段表示插件没有设置页 |

`sr-asset://components/` 以**声明所在包**为基准；插件文件从插件 ZIP 的 `components/` 读取。直接复用包路径解析与文件检查，拒绝越界、符号链接、缺失文件。扩展 ID 允许示例中的大小写与连字符，在同一来源的全部 slot 中唯一。校验器对重复 ID、未知 slot、未登记组件、把旧字段写入新清单等返回字段位置。组件 ID 建议统一采用适用于现有包限定导入的公开名称规则，保留编译器的私有 ID 命名空间；旧版本按各自已有规则读取。

## 平台舞台与五个 slot

世界与插件通过清单选择位置。StageFrame 始终承载 header、sidebar、floating；WorldStory 内部按 `story.before → 消息列表 → story.after` 顺序装配另外两处。使用官方 WorldStory 的自定义布局自动接收正文扩展；完全自绘、没有 WorldStory 的场景只展示舞台级扩展。恢复模式仍在同一平台骨架内渲染基础正文并跳过扩展。

以下为平台内部装配示意。StageSlot 是 frame 私有实现；作者可导入的四个 SR 组件见上表。

```tsx
<StageFrame>
  <StageSlot name="header" />
  <div className="stage-body">
    <main className="stage-main">
      <ContentBoundary>
        {WorldStage ? <WorldStage /> : <SR.WorldStory />}
      </ContentBoundary>
      <PlatformComposer runtime={runtime} />
    </main>
    <StageSlot name="sidebar" />
  </div>
  <StageSlot name="floating" />
</StageFrame>
```

PlatformComposer 在作者内容错误边界之外独立挂载，位置、宽度和移动端安全区由平台布局控制。切换正文或扩展不得重建输入框或丢失草稿。组件只渲染平台内置编辑器和操作，包括展开/收起、发送、停止及更多菜单中的 AI 帮答、重新生成。本期移除胶囊行、按钮注册表和空工具栏占位。

| slot | 容器、顺序与行为 |
|---|---|
| `header` | 阅读滚动区外，内容按清单顺序占实际高度。空时不留缝隙 |
| `story.before` | 位于当前已加载的最早一条消息之前，随正文滚动。向前翻页时，新加载的历史排在此位置之后，扩展始终只有一份 |
| `story.after` | 阅读区内，整段消息列表之后，与正文同滚动。遮挡余量加在最后一项之后 |
| `sidebar` | 主列外侧，桌面停靠并可拖宽、窄屏使用底部面板。作者可在 header 或 floating 放置打开入口 |
| `floating` | 覆盖舞台范围的挂载层。空白处允许点击下层。组件自行决定显示角落按钮或全舞台面板，并负责遮罩、关闭及键盘交互 |

扩展身份使用「来源类型、包 ID、扩展 ID」。相同 slot 内先按世界声明顺序，再按插件包 ID 和各插件声明顺序排列。世界和插件都声明 Handbook 时分别从自己的模块表加载。每个扩展在自身来源的 SDK 下执行。slot 决定位置，组件通过共享 UI 状态协调展示。沿用现有会话、插件 Run 数据与设置页权限。

## 共享 UI 状态

```ts
export function useSRUIState<T>(
  key: string,
  initialValue: T,
): readonly [T, React.Dispatch<React.SetStateAction<T>>];
```

- **共享范围。** 世界卡自己的 header、sidebar、消息组件等，只要位于同一会话舞台实例，就能订阅相同 key。每个插件使用自己的命名空间，同包私有模块继承同一来源。相同 key 在其他插件、世界或另一个 frame 中各自独立。只读作者预览、插件设置页维持各自的接口。
- **读写。** 第一次使用普通 key 时保存初值；其他组件用同一 key 立即读取当前值，包括晚挂载和重新挂载的组件。例：页眉用 `const [, setTab] = useSRUIState('ledger.tab', '堂口')`，账页用 `const [tab] = useSRUIState('ledger.tab', '堂口')`。支持直接赋值、基于最新值的函数式更新；按 key 订阅，使用 Object.is 判断是否通知。一个 key 的类型由同来源的作者保持一致。
- **生命周期。** 切换栏目、收起输入框、关闭面板或临时卸载最后一个订阅者都保留值。会话仍用同一个 frame 重连时保留；销毁 frame 清空全部。停用或替换插件只清理该来源，并使旧 setter 失效。UI 状态由舞台内存持有，不进入数据库、模型上下文、SSE 或插件 KV。
- **实现边界。** StageFrame 每实例创建一份 store，按来源实例和 key 索引值与监听器。基于 `useSyncExternalStore` 读取稳定快照，卸载时解订阅。世界通过默认 SDK 注入绑定来源，插件复用 `pluginOwners` / `sdkForPlugin` 按模块绑定；来源由加载器确定。平台内部也使用同一 store 维护下面约定的面板可见性。[frame 注入点](../apps/web/src/frame.tsx) · [模块加载器](../packages/sr-ui-compiler/src/loader.ts)

### 小饭馆：作者页眉如何展开平台侧栏

建议直接采用 **sidebar 扩展本身的 ID 作为该来源的布尔可见性 key**。清单只登记 `{"id":"inn-ledger","slot":"sidebar","component":"InnLedgerPanel"}`。平台能从声明确定它是面板，作者不必额外声明 `openState`、按钮文字或第二个状态名。其他任意 key，例如 `ledger.tab` 或 `ledger.open`，由组件自己解释。

```tsx
import React from 'react';
import { useSRUIState } from '@sillyrealms/sdk';

export default function InnHeader() {
  const [open, setOpen] = useSRUIState('inn-ledger', false);
  return (
    <header>
      <strong>小饭馆大堂</strong>
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        柜台账页
      </button>
    </header>
  );
}
```

- StageFrame 在挂载作者树前按目录准备面板键。建议桌面初次进入时按声明顺序展开首个 sidebar，窄屏初次进入时收起；所以示例中的 `false` 不会覆盖平台已有选择。尺寸变化调整停靠或底部面板的呈现，保留用户选择的栏目与桌面宽度。
- 作者点击按钮将对应值设为 true，StageFrame 据此挂载或展示目标。即使账页还未挂载，页眉的写入也有效。平台的收起按钮、Esc 或背景关闭行为将同一个值写回 false，页眉的 `aria-expanded` 同步更新。相同位置同一时刻展开一项；打开新项时一次更新旧项和新项的布尔快照，再通知订阅者。面板键只接受布尔值，通过已有通知处理错误。一个来源不能写另一个来源的同名面板键。
- 桌面通过可键盘操作的分隔线拖宽账页，正文与 Composer 共享剩余列宽；手机展示同一账页的底部面板。关闭后恢复触发点焦点、正文位置和草稿。小饭馆只登记 header 和 sidebar；两组件都可以监听同一 key，账页只显示数据时也可以完全不调用 UI Hook。
- 地图插件只需向 `floating` 登记一个组件。组件可用 React 本地状态在入口按钮与全舞台地图之间切换；若入口在同插件的 header 中，两者可通过 useSRUIState 共享开关。

## WorldStory 的滚动与“回到最新”

**WorldStory 负责创建按钮、决定显隐和执行点击行为。按钮水平居中，固定在 WorldStory 所在阅读列的可视底部。** 上翻到历史时仍能看到，不随最后一条消息滚出视野。侧栏拖宽后按正文可视列重新居中；按平台输入框的实测高度避开遮挡。

Web 会话 frame 通过 SDK 内部的 React Context 提供按来源装配好的正文前后扩展，恢复模式提供空扩展。SDK 复用现有会话绑定，依赖方向保持 Web → SDK。作者侧只需导入 SR。

WorldStory 默认创建一个正文滚动容器，依次渲染 story.before、消息列表和 story.after。读者在底部时，流式输出或内容增高会触发跟随。向前加载历史时，以原先可见的消息及其视口偏移恢复阅读位置。思考内容可在消息内部独立滚动。

平台测量输入框与阅读区实际重叠的高度，通过已有的 `--sr-composer-inset` 传入。WorldStory 在阅读流末尾计入一次遮挡余量，并据此定位按钮。输入框收起、展开及字号变化时重新计算。

读者离开底部时显示按钮并暂停跟随。点击滚至当前阅读流末尾（包含已挂载的 story.after），恢复跟随；已在底部、内容不足一屏时隐藏。按钮使用可访问名称“回到最新”，支持键盘触发。平台输入框展开或收起时按钮仍然可达；WorldStory 缺席时不显示按钮。平台不再收集返回回调，不在输入框工具栏预留箭头位置。

## 自定义舞台怎样使用官方组件

`ui.stage_component` 指向本卡的内容根。下面的布局只声明阅读内容；输入框和三个舞台级位置始终由外层 frame 提供。

```tsx
import React from 'react';
import { SR } from '@sillyrealms/sdk';

export default function JianghuStage() {
  return <SR.WorldStory />;
}
```

- **阅读列。** 作者布局给 WorldStory 分配可用宽高。WorldStory 在自身滚动区内把正文前后扩展各渲染一次。行动建议可声明到 story.after，与最新正文一起滚动；“回到最新”位于 WorldStory 可视底部中间。
- **布局切换。** 世界可在主栏里改为建角、地图或自绘阅读器。这时正文相关扩展随 WorldStory 卸载，三个舞台级出口和平台输入框保持挂载。
- **插件独立装配。** 平台直接汇总已启用插件的清单。作者可以用普通 React 组合自己的组件，无需声明插件 ID 或在 JSX 中放置扩展出口。侧栏展开、插件加载失败或开关浮层均不改变平台内置输入操作。
- **旧卡。** 0.5 自定义内容根沿用旧挂载路径；宿主不猜测旧卡的 DOM 结构。旧官方包的 `ReadingPane` 保留原有 children 及共同滚动语义。旧布局用它包裹 WorldStory 时，通过私有兼容绑定复用外层视口；兄弟组件仍随正文滚动，跟随逻辑和底部余量各应用一次。单独使用旧 ReadingPane 的布局保留原有滚动。旧输入框 Hook 的迁移见下文。

## 从包到会话

1. **包解析。** 世界卡导入、创建和更新共用校验，再检查 UI 与组件表的引用完整性。插件安装时分别构建舞台和设置页依赖图。新插件编译器按舞台组件声明的 ID 建立舞台模块映射，允许入口的私有相对依赖；只有公开舞台组件可通过包限定名导入。设置页依赖图从 `ui.setting` 指定的文件构建，仅供独立设置 frame 加载。舞台扩展引用的组件 ID 必须在 `components` 中登记。
2. **会话准备。** Host 独立读取世界与当前可用的插件舞台目录，组装有来源的扩展清单，经已有 MessagePort 发给隔离 frame。只要存在已启用插件就可能有 UI，目录读取不能再取决于世界 TSX 是否显式导入包。每个来源的代码在 iframe 内求值。详情预览、消息替换和插件设置各走原有专用入口。
3. **渲染。** 将现有正文渲染与滚动行为整合到 WorldStory。先订阅再读最近五个 Run，按 runId 与 assistantEntryId 区分重生成，终态用持久化结果校准；保留翻页锚点、思考折叠、角色阅读样式和 `SR.MessageBody`。默认布局中的阅读区和输入框共用主列宽度，输入框悬浮时底部遮挡只算一次。正文首读及消息替换纳入 FrameReady，未打开的面板不阻塞首屏。
4. **故障与生命周期。** 每项贡献独立错误边界，局部重试、统一右下角通知。平台恢复入口在编译作者模块前分流，使用空贡献与空替换规则读取持久化正文。注册、停用、重导入按已提交的插件目录更新；重连重新校准，过时结果不得重新登记。更新同一包只替换该来源的贡献，清理旧订阅、按钮和打开的视图，保留平台阅读器、草稿和正在执行的 Run。服务端继续校验实际启用状态和会话归属。

## 移除仓库目录 `data/components`

1. 将正文和滚动实现迁入 SDK 后，删除仓库 `data/components/` 整个目录及其中的 Stage.tsx、ReadingPane.tsx、WorldStory.tsx。默认舞台布局归 Web frame。保留旧模块名 `sillyrealms/stage-components/{Stage,ReadingPane,WorldStory}` 的精确兼容映射，分别指向默认正文布局、保留 children 的兼容滚动容器、SDK 的 WorldStory。旧 Stage 只渲染原有阅读内容，输入框仍由外层挂载。编译器与会话加载器共用映射，并保留已退役导入的空组件语义和包名保留规则。
2. 移除 Server 的官方 TSX 文件目录服务及启动时的复制、清理步骤。移除 Web 对 `GET /api/v1/components/sillyrealms/stage-components` 和三个官方源文件的依赖。旧接口目前还携带启用插件的组件，先将该数据迁到插件路由（建议 `GET /api/v1/plugins/stage-components`），接通 Web 与函数测试后再移除旧接口。保留普通插件的来源身份、启停与独立扩展加载。
3. 删除共享运行时打包脚本对该目录的复制、桌面工作流的旧路径触发项及仓库跟踪例外。Web、桌面及 Android 均从舞台构建产物获得同一份 SDK 实现。升级已有工作区时忽略旧官方目录遗留文件。世界卡和插件各自包内的 `components/` 继续按清单加载。

## 版本和持久化建议

- **公共 API 迁移。** 取消尚未发布的 `useSRStage()` 提案；移除已导出的 `useSRComposerButtons`、`useSRJumpToLatest` 及专用 `ComposerButton` 类型、运行时按钮/回调集合和相关样式。作者侧不导出 `SR.Composer`、`SR.Slot` 或等价的输入框/出口。世界与插件两个新版清单校验器均将 `composer.actions` 当作未知 slot 并定位到对应字段。旧按钮按作品需要迁为 header、floating 或正文内的普通按钮，共享交互改用 `useSRUIState`，官方阅读器内部实现回到最新。正式 SDK 文档和项目契约随实现更新。
- **旧作品影响。** 旧卡格式与旧官方组件导入名保留，调用已撤销 Hook 的作者源码需要迁移。已核对黎安 1.0.4 的 `components/Handbook.tsx` 使用旧按钮 Hook；小饭馆 1.0.12 的 TSX 没有直接调用这两个旧 Hook。实施时在编译或加载环节给出模块、旧名称和替代方式，保留默认舞台恢复入口；发布清单单列仍依赖旧接口的作品。此处只规划平台迁移，具体世界内容优化另行安排。

- 建议新世界卡用 `spec_version: "0.6"`，新插件用 `specVersion: 2`。新格式只接受上述字段位置。世界 0.5 与插件 v1 继续用各自的解析分支；读取旧包时适配内部模型，导出旧世界仍按原格式。旧插件路径数组和设置路径按旧规则解析，旧插件没有声明的 UI 不自动投放。
- 世界数据库已有 `stage_component` 和 `components`，建议保留，增加可空 `stage_extensions_json` 保存有序声明，导出 0.6 时重组 `data.ui`。世界详情提供规范化 UI 与格式版本。旧记录默认无贡献。当前 SQLite v29 的世界表约束只接受 0.5；迁移需事务内重建、保留关联数据并检查外键，同时覆盖新库、已有受支持版本的升级，以及 OTA 列表与应用的格式判断。
- 插件沿用包内 manifest 作为源，提供按包 ID 分组的公开舞台目录。安装、启动发现、覆盖重导入、插件详情、设置页入口解析和 Run 数据资格检查统一使用解析结果。现有资格检查直接读取 `manifest.ui.components`，需改为判断该包具有公开舞台组件，避免给仅有设置页的插件开放访问。
- 本方案定义本轮组件清单和五个位置。此前《世界卡与插件舞台扩展设计方案》的位置枚举与组件清单均为历史草案，当前以本文五项为准。正式世界或插件内容的编排与重新发行独立于平台验收。

## 计划变更文件

以下为拟实施范围。优先扩展现有入口；专用平台组件从官方 TSX 中迁入，0.5 兼容路径继续提供原导出。

```text
SillyRealms/
├── packages/
│   ├── sr-sdk/src/stage-ui.ts、sr-sdk/package.json                  [新增模块/修改导出] 通用组件记录、slot 枚举、扩展记录类型
│   ├── sr-sdk/src/stage/{context,index}.tsx、stage/runtime.ts       [修改] 公开 SR.WorldStory 及来源绑定的 useSRUIState，清理旧按钮与返回回调
│   ├── sr-sdk/src/stage/world-story.tsx                            [新增] SDK 内的唯一正文实现，含滚动、前后扩展及回到最新
│   ├── sr-sdk/src/stage/ui-state.ts                                 [新增] 按来源和 key 订阅的 frame 内状态存储
│   ├── sr-plugin-sdk/src/index.ts                                  [修改] 版本化插件清单
│   └── sr-ui-compiler/src/{modules,loader,stage-package}.ts                      [修改] 显式入口 ID、独立来源、私有依赖与旧导入映射
├── apps/server/src/
│   ├── modules/worlds/{validation,parser,types,repository,service,update-validation}.ts
│   │                                                               [修改] 新旧格式、双向投影与存储
│   ├── infrastructure/database/{connection,migrate-v29}.ts       [修改连接/新增迁移] 当前版本迁移与跨版本升级
│   ├── usecases/world-updates/{read,apply}.ts、routes/worlds.ts     [修改] 版本支持与世界详情
│   ├── modules/plugins/{package,service}.ts                        [修改] 按清单版本归一化、独立设置目录
│   ├── usecases/plugins/{install,query-run-data}.ts                 [修改] 目录发布与舞台组件资格检查
│   ├── modules/components/{service,service.test}.ts                [删除] 磁盘官方组件目录服务，回归检查迁入启动和插件接口测试
│   ├── server.ts、services.ts、usecases.ts、usecases/{initialize,initialize.test}.ts
│   │                                                               [修改] 移除官方组件目录启动依赖
│   └── app.ts、routes/plugins.ts                                   [修改] 组件目录和插件变更通知
├── apps/web/src/
│   ├── features/worlds/{stage-world,stage-package,compile-world-components}.ts、api/worlds.ts
│   │                                                               [修改] 两类包的目录、模块归属与恢复分流
│   ├── features/plugins/{catalog.ts,setting-host.tsx}          [修改] 按清单文件路径加载独立设置入口
│   ├── features/sessions/SessionPage.tsx、stage-host/{StageHost.tsx,commands.ts}
│   │                                                               [修改] 传递目录、校准与撤销旧绑定
│   ├── frame.tsx、frame.css、frame/PlatformComposer.tsx             [修改] 固定单个输入框与内置操作，移除胶囊行
│   └── frame/{StageFrame,StageSlots}.tsx
│                                                                   [新增] 舞台骨架、扩展装配、SDK 私有 Context 及旧模块绑定
├── data/components/                                                [删除整个目录]
│   └── sillyrealms/stage-components/{Stage,ReadingPane,WorldStory}.tsx
├── scripts/bundle-runtime.mjs、.github/workflows/desktop.yml、.gitignore
│                                                                   [修改] 移除发行资源复制、旧路径触发项与跟踪例外
├── scripts/{world-card-checks.mts,world-card.test.mts,session-stage.test.mts}
│                                                                   [修改] 离线清单检查与现有集成验证
├── apps/                                                          [修改现有测试/新增 slot 测试]
│   ├── server/src/{modules/worlds/parser,infrastructure/database/connection,routes/plugins,usecases/world-updates/index}.test.ts
│   └── web/tests/{stage-world,stage-package,stage-frame,stage-host,stage-slots,stage-ui-state}.test.mjs
├── docs/{reference/{world-card,world-updates},runtime/{server-plugins,server-http,web-runtime,local-development,desktop,android},
│         sdk/{README,01-environments,02-session,03-events,06-rendering,07-components},creator/{packaging,presentation},design/{UI-SPEC,world-components}}.md
│                                                                   [修改] 格式、作者入口及运行边界
└── AGENTS.md、apps/{server,web}/AGENTS.md                          [修改] 记录实施后的平台契约
```

目录退役安排在 SDK 渲染、插件目录及旧导入映射接通之后。具体验收顺序见[实施任务](WorldStory平台化实施任务.md)。
