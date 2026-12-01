# 世界状态与消息快照

世界卡 0.4 用 `data.state.global`、`session`、`message` 三个数组声明状态。每项必填 `id`、`type`、`value`、`description`，可选 `rules`，数值根还可声明 `min` 和 `max`。作用域来自数组位置。同域 ID 唯一，跨域可以同名。省略域等价于空域。卡上的 value 用于初始化，导出世界卡时仍保留作者值。[卡格式](../reference/world-card.md#状态定义)

## 值的归属

| 数据 | 内容 | 生效时机 |
| --- | --- | --- |
| 世界 global | 按 ID 保存当前值的字典 | 导入初始化，世界内各会话共享 |
| 会话 session | 按 ID 保存当前值的字典 | 创建会话时初始化 |
| 开局 state | 可选的消息根覆盖数组，每项为 {id,value} | 将已声明根整项替换，省略的根使用卡上值。空数组表示采用全部默认值 |
| 条目 entries.state | 消息域的完整 {id,value} 快照，或 SQL NULL | NULL 沿前驱链继承，显式空数组清空，某根的 JSON null 是该根的有效值 |

按卡上的声明顺序生成首条 assistant 消息的快照。之后模型在前驱的有效快照上逐行应用获准的更新，单行失败保留该行诊断。把最终有效变化与新 assistant 消息、Run 结果一并提交，无净变化可以继承。例：开局盘缠 7、天气晴。助手记录花掉 3 枚，保存的快照同时包含盘缠 4 和天气晴。重新生成这条助手消息时从其前驱的 7 枚开始。状态事件在提交后发布。[叙事结算](server-narrative.md)

## 模板如何读取

每次构建在首个异步等待前捕获一次三域已声明根及有效值。message 沿当前实际会话末端继承。每个域都是按卡上声明顺序排列的记录数组。缺少快照值时省略 value，缺少规则时省略 rules。各候选和作者正文复用同一份状态数据。标准状态节点输出 `<%- JSON.stringify(state.message, null, 4) %>`。

| 所需数据 | JavaScript 表达式 |
| --- | --- |
| 单个根 | `state.message.find(r => r.id === '时日与场景')` |
| 第二道菜 | `state.message.find(r => r.id === '饭馆营业')?.value?.客单?.[0]?.菜品?.[1]` |
| 带点的规则键 | `state.message.find(r => r.id === '盘缠')?.rules?.['盘缠.银币']` |
| 有规则的记录 | `state.message.filter(r => r.rules)` |

`load.when` 继续使用加载条件的受限表达式与原有状态路径。

## 更新授权与外部接口

标准预设的「状态更新」节点默认只写协议。作者可以在此引用叙事变量。该节点开启后，模型可更新已声明且有当前值的 message 根。rules 描述剧情更新依据，作者可只写需要的路径；程序按已有业务路径、类型、范围与授权校验写入。仅在 session 或 global 声明的根，模型提交时返回 STATE_ROOT_NOT_WRITABLE。模型 JSONL 使用 `{"path":"盘缠.银币","value":4}`。数组按完整字段替换。

HTTP 与 SDK 使用 scope 和业务 path 读写。省略查询 paths 返回全部根，指定 paths 保持请求顺序。SSE 沿用 {scope,path,value}。[状态 HTTP](server-http.md#状态接口) · [舞台 SDK](../sdk/04-state.md)
