# 状态

`useSRState('coins')` 默认读取当前消息 tip 的继承视图。使用 `useSRState('weather.sky',{scope:'global'})` 读取世界字段。结果提供 value、loading、error、refresh，会话环境另提供异步 set。缺失字段为 undefined，显式 null 是已存值。

`useSRStateAPI().query(target, paths?, {signal}?)` 按根或指定路径顺序返回行。target 可以是 global、session，或带可选 entryId 的 message。更新通过 update(target,[{path,value}])，按行检查 success 与 errorCode。SDK 在收到状态变化、tip 切换或写回执后重读。预览只能通过 useSRWorld().queryGlobal(paths) 或显式 global 字段 hook 读取。

[会话状态 HTTP](../runtime/server-http.md#状态接口)
