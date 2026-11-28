# 舞台与展示组件

世界包通过 data.stage_component 指定根，组件之间使用卡内 ./组件ID 默认导入。缺省根来自初始清单 defaultStageWorldId 对应的普通世界包。显式根发生错误时，顶栏外壳提供重试、返回和显式默认舞台恢复。

世界卡用 `useSRWorld().assetUrl(ref)` 加载本作品的素材，默认根的界面装饰可传第二个参数 'stage'。作品角色、消息规则、消息替换组件的依赖图始终属于当前游玩世界。预览支持 useSRWorld、只读 global 字段和 SR.Document。

SR.MessageBody 接受 message 和 runId，处理正文清洗、角色扮演标记与本世界的消息替换。消息组件接收 match、groups、namedGroups、message 和 runId。思考文本由组件自行决定显示方式。SR.Document 接受 content、density 和 className。

## 行动建议与舞台组合

WorldStory、ActionSuggestions、Portraits、StatePanel 都可以作为普通源文件随卡发行。建议或立绘 hook 挂载时读取最新轮，自动处理后续会话事件。最新玩家消息、缺失输出、失败或显式空结果都会清空。立绘 items 带 asset。作者控制显隐，胶囊声明独立于开关。参考 [官方舞台源码](../../examples/worlds/official-stage/components/Stage.tsx) 与 [雾港](../../examples/worlds/fog-harbor/components/HarborStage.tsx)。

会话 frame 通过 CSS 长度 `--sr-composer-inset` 提供底部悬浮输入区的实时高度（含胶囊和安全区）。作品可用它定位浮层并为滚动容器增加尾部内边距。官方阅读器和行动选项是同一列中的独立组件，选项高度仅参与该列的尾距计算。
