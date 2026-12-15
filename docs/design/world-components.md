# 世界卡组件与展示权限

## Web 内容库边界

- 0.8 世界卡使用 `spec_version/data`；HTTP 管理详情使用顶层驼峰领域字段，不包含运行 state。世界、角色和开局的展示统一为 presentation 对象，支持 markdown/text 和 component/component；角色正文为 prompt，状态 description 和立绘资源 prompt 保留字符串语义说明。不接受旧字段或字符串展示简写。
- 世界内容库只读展示作者角色、开局、世界书及状态定义。角色介绍在角色页签内就地切换。开始会话读取开局页所选的角色和开局，并允许配置本次会话。服务端初始化状态和首条消息。
- 图片、音频、字体及组件文件来自 `/api/v1/assets/worlds/:id/*`，SDK 从该资源根目录解析包内地址。
- 世界介绍、角色介绍与开局组件使用独立组件来源的 `frame.html`，开发默认 127.0.0.1:5177；Web 默认 127.0.0.1:5176。预览来源不得与管理来源相同。构建及部署配置见 [Web 管理](../runtime/web-management.md)。
- 预览保留 sandbox、CSP、窗口/来源/nonce 校验。宿主从当前世界绑定 global 查询和更新，省略 paths 可读全部根，写入服从服务端写锁。主题按 appearance 契约传递。组件错误局部展示并允许重试；详情内切换保留有界预览实例，淘汰、重试和离开详情时销毁对应文档与连接。
- 0.8 组件声明使用唯一 ID 与包内 TSX path。世界管理不启动 Stage，不执行消息展示规则或状态规则。

世界卡保持 `spec_version / data` 包装。组件登记与舞台、消息入口位于 `data.ui`，各展示对象按 ID 引用组件：

```json
{
  "ui": {
    "stage_main": "WorldStage",
    "components": [
      { "id": "WorldIntroduction", "path": "sr-asset://components/WorldIntroduction.tsx" },
      { "id": "CharacterIntroduction", "path": "sr-asset://components/CharacterIntroduction.tsx" },
      { "id": "OpeningPreview", "path": "sr-asset://components/OpeningPreview.tsx" },
      { "id": "CGImage", "path": "sr-asset://components/CGImage.tsx" },
      { "id": "WorldStage", "path": "sr-asset://components/WorldStage.tsx" }
    ]
  },
  "presentation": { "type": "component", "component": "WorldIntroduction" },
  "characters": [{
    "id": "traveler", "name": "旅人", "user_selectable": true,
    "prompt": "旅人第一次来到雾港。",
    "presentation": { "type": "component", "component": "CharacterIntroduction" }
  }],
  "openings": [{
    "id": "opening-1", "name": "开局 1", "content": "咚咚咚……",
    "state": [], "presentation": { "type": "component", "component": "OpeningPreview" }
  }]
}
```

## 展示规则

- `ui.components` 是共享源码库，组件 ID 唯一；从包根导入 SDK，使用 `./ID` 引入卡内组件，按包限定名称引入公开插件组件。旧 SDK 名称不兼容。
- 世界、角色和开局的 presentation 共用判别结构：`{type:"markdown",text:"..."}` 或 `{type:"component",component:"ID"}`。Markdown 文本非空；组件 ID 必须有效且已登记，介绍组件没有消息匹配参数。presentation 不自动进入模型上下文，也不执行角色正文变量替换。
- 世界省略 presentation 时显示暂无介绍；角色省略时不展示模型正文 content；开局省略时展示公开 content。开局预览与实际会话正文独立；图片、音频等可在预览源码或 Markdown 中引用。明确配置但加载失败的组件展示错误和重试，不以另一份正文静默替代。
- V2 将 `content` 中全部精确的 `{{user.name}}` 替换为所选玩家角色名称后保存为普通 assistant 消息；`state` 保持轮次状态整项覆盖语义。开局预览独立于消息渲染。会话内所有消息统一适用 `ui.message_rules` 正则与组件替换，不按开场身份分支；Web 会话渲染在独立来源的 frame 内执行。
- 消息规则的 Markdown/HTML 替换文本分别使用 `{type:"markdown",text:"..."}`、`{type:"html",text:"..."}`；只有消息替换支持 HTML 类型，presentation 不因此扩展。外层 replacement 和舞台 stage_main 保持各自语义。`ui.message_rules[].replacement.component` 引用 `ui.components[].id`。`CGImage` 若依赖 `groups`，只作为正则消息组件使用，不自动成为介绍或开局预览。
- 缺失引用在导入时拒绝，包括 `stage_main`；源码编译/运行错误在具体视图内显示重试，不阻止使用有效的其他入口。

开局页默认选中首个可扮演角色，单角色直接展示，多角色可通过菜单切换。角色页签中浏览的头像独立于扮演选择。确认弹窗显示选定的开局和角色。

## 会话和预览

平台在会话 frame 内常驻输入区，顶栏留在外层。作者控制内容区。世界和插件通过 ui.stage_slots 声明扩展，平台将 header、sidebar、floating 挂载到舞台，将 story.before、story.after 挂载到官方正文的滚动区，将 composer.button 挂载到输入框上排。世界预览绑定当前世界的 global 读写。默认根和正文的组合参见 [组件边界](../sdk/07-components.md)。

## 存储契约

世界卡 0.8 的 `data.ui` 经过校验后作为完整对象保存到 `worlds.ui_json`，领域模型、详情和舞台投影均使用 `ui`。省略声明时存 SQL NULL，导出时省略该字段。明确的空对象、空数组和成员顺序在往返中保持不变。覆盖安装按整包替换，省略声明会清除旧 UI。完整读取拒绝损坏或不符合协议的声明。列表、原件和独立素材读取不依赖 UI 解码。

世界展示单独存放在 `presentation_json`，角色和开局的展示随各自数组保存。三类展示中的组件引用均须在 `ui.components` 中登记。预览根据展示选择入口，会话根据主舞台、插槽和消息替换选择入口。同一组件只需编译一次，但每个插槽仍按声明顺序挂载。没有会话组件入口时无需请求世界源码，纯文本规则仍生效。

新建、覆盖和内部 UI 定义更新成功后刷新 `contentKey`，同版本重装也会使渲染缓存失效。管理修改和状态写入不刷新内容标识。组件源码、编译结果、插件实例和默认舞台均不写入作者声明。接口见 [Server HTTP 契约](../runtime/server-http.md)。

## 会话图片与页面隔离

会话 Stage 使用稳定的独立来源，与世界预览、插件设置和静态文档使用相同的 sandbox 和联网策略。符合源站缓存条件的图片在重新进入会话和普通刷新时可复用浏览器缓存，无需修改世界卡图片地址。世界卡详情的世界介绍、角色介绍和开局组件也复用该独立资源来源，并通过统一 SDK 绑定实际业务对象；Markdown presentation、世界书及无展示配置开局的静态文档复用安全文档渲染。

舞台连接失败时显示重试入口。重试只重建舞台，保留平台输入草稿和已提交历史，不重新发送消息；已被服务端接受的生成继续按原生命周期处理。作者组件仍通过 SR SDK 访问当前会话，不能直接操作主界面或访问业务 HTTP。

## 详情切换与缓存

世界介绍、角色介绍与开局之间切换，离开详情再进入以及普通刷新时，符合源站缓存条件的图片可以复用浏览器 HTTP 缓存。媒体按浏览器及源站策略加载，不保证完整下载、离线使用或永久缓存。

同一应用运行期间，详情预览按世界 ID 和完整组件源码复用编译结果（包括进行中的编译），最多保留最近使用的 4 张世界卡。源码、组件 ID 或组件集合变化会重新编译；有编译错误或失败的结果不保留，以便重试。刷新应用会清空编译缓存。此缓存仅用于详情，不改变会话舞台的编译流程。

当前世界详情最多保留 10 个已访问的作者预览实例，世界介绍占一个，角色按 character ID、开局按 opening ID 各占一个；不同实体引用同一组件也不共享交互状态。首次打开才挂载，加载中和失败的实例也计入上限。超过上限淘汰最早打开的实例（FIFO）；重访、标题变化或重试不调整顺序。切回保留原 iframe、连接与 React 局部状态，不重新握手、读取源码或初始化；开局选择在详情内保留，离开角色页签只隐藏已保留的角色实例。iframe 始终保持原 DOM 位置，隐藏实例不占布局且不可聚焦；重新显示时重新报告高度。

源码与进行中的读取/编译由当前详情共享，单个实例淘汰不取消其他实例的共享加载。读取失败或存在模块错误时不保留该次源码结果。重试刷新源码并仅重建被重试的实例，不主动重载其他已挂载预览，也不会创建会话或发送消息。世界 ID 或组件声明内容变化会重建预览池；仅保存名称、标签、默认配置或产生新数组引用不重建。包内文件在外部被修改时，通过重试或重新进入详情读取，不提供文件变更推送。

组件自行读取的 global 值可能保留在其局部状态中；切回预览不重新执行初始化，也不隐式刷新全局状态。每次显式状态查询仍读取服务端当前值。离开详情、切换世界或刷新页面释放全部实例、连接及当前详情的共享请求；不会缓存其他 Tab 的业务数据或会话舞台实例。
