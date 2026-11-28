# 舞台与展示组件

世界包通过 data.stage_component 指定根，组件之间使用卡内 ./组件ID 默认导入。缺省根为已安装组件包的 `sillyrealms/stage-components/Stage`。卡内组件可直接默认导入包的组件，例如 `import WorldStory from 'sillyrealms/stage-components/WorldStory'`。显式根发生错误时，顶栏外壳提供重试、返回和显式默认舞台恢复。

世界卡用 `useSRWorld().assetUrl(ref)` 加载本作品的素材，卡内自定义根可传第二个参数 'stage' 读取本卡素材。作品角色、消息规则、消息替换组件的依赖图始终属于当前游玩世界。预览支持 useSRWorld、只读 global 字段和 SR.Document。

SR.MessageBody 接受 message 和 runId，处理正文清洗、角色扮演标记与本世界的消息替换。消息组件接收 match、groups、namedGroups、message 和 runId。思考文本由组件自行决定显示方式。SR.Document 接受 content、density 和 className。

## 行动建议与舞台组合

官方包提供 Stage、ReadingPane、WorldStory、ActionSuggestions 和 CharacterSprites。状态栏由作品根据自身的状态定义编排。建议或立绘 hook 挂载时读取最新轮，自动处理后续会话事件。最新玩家消息、缺失输出、失败或显式空结果都会清空。立绘 items 带 asset。作者控制显隐，胶囊声明独立于开关。参考 [官方舞台源码](../../data/components/sillyrealms/stage-components/Stage.tsx) 与 [小饭馆舞台](../../data/initial/worlds/xiaofanguan/components/InnStage.tsx)。

会话 frame 通过 CSS 长度 `--sr-composer-inset` 提供底部悬浮输入区的实时高度（含胶囊和安全区）。作品可用它定位浮层并为滚动容器增加尾部内边距。舞台用 `ReadingPane` 建立阅读滚动区，按顺序放入独立的 `WorldStory` 和 `ActionSuggestions`。行动选项紧随末条消息，底部余量位于全部内容之后。阅读区负责跟随最新内容和「回到最新」。

官方舞台和小饭馆按本轮输出顺序在整个舞台右侧展示一张立绘。多张时支持悬停箭头、键盘聚焦按钮和触屏横滑；单张时只显示图片。
