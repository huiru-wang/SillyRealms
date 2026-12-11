# 原生 Pi 叙事 Agent 首版

用户在会话输入框选好模型，发一句话，舞台就开始显示 Agent 的回复。Agent 可以直接回答，也可以查阅世界资料后接着回答。用户的下一条输入接续已经保存的对话。首版以这段体验作为交付标准。

## 从输入到舞台

1. **发送。** 复用现有输入框与会话选模。服务端读取会话已保存的 apiModelConfigId，绑定本次模型、已有对话、预设与世界材料，保存玩家消息。一次发送对应一个活动 Run。
2. **执行。** 由 domains/narrative/agent 启动 Pi 原生循环，使用 pi-ai 的模型和 Provider。模型自然结束即完成；有工具调用就由 Pi 执行，将结果交回模型继续。首个工具是按当前世界读取允许检索的材料。额外文本模型在 Pi Provider 层接入；TTS、生图归现有 capability 边界。
3. **展示。** 复用会话 SSE。公开助手文本出现时建立消息，后续增量追加到同一 messageId；下一条助手消息独立展示。一条消息结束后，Run 仍可继续调用工具或生成下一条消息。工具执行期间显示简短状态。原生推理和内部工具数据留在服务端。
4. **结束。** 按顺序保存本轮公开消息，供刷新和下一次发送使用。用户点击停止时，只按 runId 取消整个循环，保留已经显示的有效输出。模型失败则结束等待，在前端显示原因。

例如玩家问“日志最后是谁签的名？”模型可以直接回答。它也可以先说“她翻到了最后一页”，读取航海日志条目，再说“落款是林船长”。两段话是同一 Run 里的两条助手消息；前端要能在它们到达时分别显示。

## 实施边界

- narrative 管发送、历史、停止和事件。其下的 agent/ 管一次 Pi 循环、工具和原生消息投影。context 提供编译好的叙事上下文；初版复用可用的材料渲染与窗口处理，避免把独立的压缩策略改版绑到首次接通。
- SQLite 复用会话、Run、消息的归属和顺序，去掉“Run 必须预留唯一助手消息”的约束。runId 用于运行状态和取消，messageId 仅用于消息。数据库可以使用新版本、新数据根。旧工作区保留。
- 首版暂缓重生成和专门的续写命令。历史版本、执行尝试表、持久事件回放、固定研判/成文双循环均不纳入。普通的多次用户发送属于基础对话。当前入口依赖被移除的能力时，一起收起入口。

## 计划变更文件树

~~~text
apps/server/src/
├─ domains/narrative/{index,routes,start,execute,events,types}.ts   修改：发送、运行、停止和消息事件
├─ domains/narrative/agent/{execute,tools/materials}.ts             迁入/新增：Pi 循环与只读工具
├─ domains/agent/、domains/narrative/model-call.ts                  迁出/删除：旧试用入口与正文直调
├─ domains/narrative/regenerate.ts                                 删除：退出首版命令面
├─ domains/context/{prepare,types}.ts                              修改：为 Agent 提供有序上下文
├─ infrastructure/pi/{models,providers/}                           迁入：原生文本模型及 Provider 注册
├─ app/{server,usecases}.ts                                        修改：默认装配原生 Agent
└─ infrastructure/database/{schema,workspace,connection}.ts、
   domains/sessions/{repository,run,service,types}.ts               修改：每个 Run 支持多条消息
packages/sr-sdk/src/{stage-contract,stage/runtime,stage/world-story}.*   修改：活动 Run 与消息流渲染
apps/web/src/{stage-host/commands,frame/PlatformComposer,features/sessions/SessionPage}.*  修改：发送、停止与输入状态
data/initial/worlds/driving-lesson/components/DrivingStage.tsx       修改：适配该世界直接消费的消息事件
docs/runtime/{server-narrative,server-events}.md、docs/sdk/          修改：实际交付的运行与消息契约
~~~

实施顺序及可观察的完成条件见[任务清单](./原生Pi叙事Agent重构任务.md)。
