# 消息链路按 Run 重构实施任务

基线 d175c61。以下任务用于后续实施。[产品规则、接口与变更文件树](消息链路按Run重构方案.md)

| 顺序 | 改动 | 完成条件 |
| --- | --- | --- |
| 1 | 会话模块集中投影 Run.kind，复用到最新轮、分页和详情查询 | v23 开场、已完成问答、只有 user 的停止轮分别得到 opening、generation、generation；同一轮在分页和详情的结果一致；无数据库迁移 |
| 2 | 删除发送命令 expectedTipEntryId，把实际父节点读取移到持锁的受理事务 | 仅传正文即可发送。连续两次正常发送产生两个 Run，父链正确；同一会话正在运行时第二次提交返回忙碌，历史只有一条新 user |
| 3 | 简化共用启动与执行边界，去掉重复 userEntryId，维持重跑事务语义 | 发送和重做的回执均通过 userMessage.id 返回真实输入标识。执行器只从受理和上下文结果获得父节点。完整、部分、零输出的重跑都复用原轮和原输入；生成前摘要保留、旧输出后摘要清理；失败回滚沿用现有测试 |
| 4 | 停止改为空请求体，按路径 runId 寻找本会话当前任务 | 生成中可以停止；重复停止同一个 stopping 任务得到同一种响应；空闲或目标轮未运行时返回 RUN_NOT_FOUND。部分输出和停止原因照常可读 |
| 5 | 同步 SDK、Host 和 Composer，按 Run 用途和状态呈现操作 | 一次发送只提交正文，重做只发空 POST，停止只发路径参数。草稿在受理后清空，失败时保留；开场不能重做；移动端恢复连接与桌面刷新均走既有最新轮读取 |
| 6 | 同步正式文档和模块约定，执行函数级回归 | 接口示例与实际路由一致。使用当前的临时数据库、模型桩和 Stage 测试，核对一次正常发送、一次压缩后结算、一次失败重跑、一次停止及刷新回显 |

执行顺序为会话模块、服务端命令、SDK/Host、文档与验证。服务端与客户端作为同一版本交付。功能代码实施后的验证命令如下。

```sh
pnpm --filter @sillyrealms/server test
pnpm --filter @sillyrealms/web test
pnpm --filter @sillyrealms/server exec tsx --test ../../scripts/session-stage.test.mts
pnpm typecheck
pnpm lint
```
