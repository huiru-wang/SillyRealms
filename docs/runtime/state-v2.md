# 世界状态与轮次快照

世界卡 0.7 用 `data.state.global`、`session`、`run` 三个数组声明状态。每项必填 `id`、`type`、`value`、`description`，可选 `rules`，数值根还可声明 `min` 和 `max`。作用域来自数组位置。同域 ID 唯一，跨域可以同名。省略域等价于空域。卡上的 value 用于初始化，导出世界卡时仍保留作者值。[卡格式](../reference/world-card.md#状态定义)

## 值的归属

| 数据 | 内容 | 生效时机 |
| --- | --- | --- |
| 世界 global | 按 ID 保存当前值的字典 | 导入初始化，世界内各会话共享 |
| 会话 session | 按 ID 保存当前值的字典 | 创建会话时初始化 |
| 开局 state | 可选的轮次根覆盖数组，每项为 {id,value} | 将已声明根整项替换，省略的根使用卡上值。空数组表示采用全部默认值 |
| 轮次 runs.state | 完整的 {id,value} 数组，SQL NULL 和 [] 均读为空 | 开场按声明默认值和开局覆盖初始化，每个新 Run 在受理事务中复制直接前一轮 |

快照覆盖本轮全部状态根。根值可以是 JSON null。R0 有 10 枚银币，在 R1 显式更新为 7，R2 在受理时就有自己的 7 枚。将 R1 改为 5，R2 仍为 7。此时重新生成 R2，会从 R1 当前的 5 枚重新开始。主叙事读取继承的快照，模型正文按原文保存。[叙事结算](server-narrative.md)

## 模板如何读取

每次构建在首个异步等待前捕获一次三域已声明根及有效值。run 取当前轮次的快照。每个域都是按卡上声明顺序排列的记录数组。缺少快照值时省略 value，缺少规则时省略 rules。各候选和作者正文复用同一份状态数据。作者可在预设中显式使用 `<%- yaml(state.run) %>` 输出轮次状态。标准预设的「消息状态」节点展示 run 根的 id、type、description。轮后更新的临时指令另附上一轮值及对应的作者约束。

| 所需数据 | JavaScript 表达式 |
| --- | --- |
| 单个根 | `state.run.find(r => r.id === '时日与场景')` |
| 第二道菜 | `state.run.find(r => r.id === '饭馆营业')?.value?.客单?.[0]?.菜品?.[1]` |
| 带点的规则键 | `state.run.find(r => r.id === '盘缠')?.rules?.['盘缠.银币']` |
| 有规则的记录 | `state.run.filter(r => r.rules)` |

资料正文 EJS 可读取状态快照。

## 显式状态写入

HTTP 与 SDK 使用 scope 和业务 path 读写。省略查询 paths 返回全部根，指定 paths 保持请求顺序。SSE 沿用 {scope,path,value}。[状态 HTTP](server-http.md#状态接口) · [舞台 SDK](../sdk/04-state.md)
