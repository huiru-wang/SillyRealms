# 04 状态读写

例如模板用 `<%- state.run.find(r => r.id === '盘缠')?.value?.银币 %>` 读取银币；舞台组件对同一值使用业务路径 `盘缠.银币`。声明和轮次快照的格式见[状态运行时](../runtime/state-v2.md)。


展示单个字段时使用 `useSRState`，一次读取多个路径或提交多项更新时使用 `useSRStateAPI`。路径相对于作用域，例如作用域为 `run` 时用 `coins`，不要再拼上 `run.`。

## 选择目标

| Target | 数据归属 |
| --- | --- |
| `{ scope: 'global' }` | 当前世界，同一世界下的会话共享 |
| `{ scope: 'session' }` | 当前会话 |
| `{ scope: 'run' }` | 读取或更新会话最新一轮，新轮受理后 Hook 跟随 |
| `{ scope: 'run', runId }` | 显式绑定本会话的指定轮次 |

`Scope` 是上述三个作用域名称。省略 runId 时由服务端定位最新轮。会话无轮次或指定轮次不存在时返回 `RUN_NOT_FOUND`。世界详情绑定当前世界，可读写 global。

轮后自动更新成功时，`state.changed` 包含发生变化的 `runId`。Hook 按绑定的轮次和路径重新查询；空更新不触发刷新。

## useSRState

`useSRState(path: string, target?: Target)` 默认 target 为 `{ scope: 'run' }`。返回值如下。

| 字段 | 类型与行为 |
| --- | --- |
| `value` | `Value \| undefined`，缺值与合法 JSON 值 null 可区分 |
| `loading`、`error` | `ReadStatus`，分别为 boolean 与 Error 或 null |
| `refresh()` | `Promise<void>`，重新读取，失败体现在 error 字段 |
| `set(value)` | 返回单项写回执的 Promise，遵守目标作用域的写锁 |

`Value` 接受 null、布尔值、数值、字符串及由这些值组成的数组和对象。读写路径支持点分属性和已有数组下标，如 `orders[0].items[1]`。改变数组长度时提交完整数组。会话中收到匹配路径、其父子路径或整个作用域的变化时，Hook 会重新读取。绑定当前轮次的 Hook 会在建轮和重连时刷新。

轮后自动更新成功时，`state.changed` 包含发生变化的 `runId`。Hook 按绑定的轮次和路径重新查询；空更新不触发刷新。

## useSRStateAPI

调用 `const state = useSRStateAPI()`。会话舞台支持下列两个方法。读取某个作用域当前的根名，可用 `(await state.query({ scope: 'run' })).map(row => row.path)`。

详情预览可以用 `state.query({scope: "global"})` 读取当前世界的全部根，也可以用 `state.update({scope: "global"}, updates)` 持久化更新。

| 方法 | 行为 |
| --- | --- |
| `state.query(target, paths?, options?): Promise<Field[]>` | 省略 paths 读取全部根；提供数组则按请求顺序返回。每行是 `{ path: string, value?: Value }`。`ReadOptions.signal` 可取消读取 |
| `state.update(target, updates): Promise<WriteResult[]>` | 依次处理每个 `{ path, value }`；同一请求可包含成功和失败的行 |

`WriteResult` 包含 `scope`、`path`、`success`、`errorCode: string | null`，诊断可带 `stateScope`、`statePath`、`rulePath`。检查请求级异常和逐项回执。生成中的 session/run 写入、同世界活跃生成期间的 global 写入可能被 `STATE_WRITE_LOCKED` 拒绝。

示例假定世界卡声明了 session 字符串根 `route`。读值随 Hook 更新，点击后按实际回执提示写入结果。

```tsx
import React from 'react';
import { useSRState, useSRStateAPI } from '@sillyrealms/sdk';

export default function RoutePicker() {
  const route = useSRState('route', { scope: 'session' });
  const state = useSRStateAPI();
  const [notice, setNotice] = React.useState('');
  async function choose() {
    try {
      const [row] = await state.update({ scope: 'session' }, [{ path: 'route', value: '码头' }]);
      setNotice(row.success ? '已保存' : (row.errorCode ?? '写入失败'));
    } catch (error) {
      setNotice(String(error));
    }
  }
  if (route.error) return <p>{route.error.message}</p>;
  return <section><p>{route.loading ? '读取中' : String(route.value ?? '尚未选择')}</p>
    <button onClick={choose}>选择码头</button><output>{notice}</output></section>;
}
```

[状态定义与路径](../runtime/state-v2.md) · 下一章：[05 世界与资源](05-world.md)
