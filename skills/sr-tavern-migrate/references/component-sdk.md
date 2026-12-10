# 世界组件 SDK · Hook、API 与渲染组件

组件默认导出 React 组件，从 `@sillyrealms/sdk` 包根静态导入。世界预览绑定世界，可读写 global；会话还绑定 session 与 run。插件设置绑定插件，世界组件使用插件私有数据需要由该插件提供公开组件。

```tsx
import React from 'react';
import { useSRWorld } from '@sillyrealms/sdk';

export default function WorldTitle() {
  const { name } = useSRWorld();
  return <h2>{name}</h2>;
}
```

在组件顶层调用 Hook；把写入、发送和可能创建费用的调用放在明确的交互中。以下为世界组件所用包根的全部七个 Hook（含仅对插件组件绑定的一项）和五个 SR 组件。下表中的变量均为所在行 Hook 的返回值。

| Hook | 成员、调用示例与适用范围 |
|---|---|
| useSRWorld() | 预览和会话。world.id/name/characters/resources 提供身份、人物简表与资源分组；world.assetUrl(ref, source?) 将 URI 转成显示地址，source 默认 world。 |
| useSRSession() | 会话。session.status 和 latestRunId 是响应式值。await session.runs.query({limit: 3}) 分页，limit 为 1–5；runs.get(runId) 取指定轮。send(text) 提交，setDraft(text) 改写草稿并返回含 ok 的结果。effect 内调用 events.subscribe(['state.changed'], listener)，返回取消函数用于清理。 |
| useSRState(path, target?) | 单字段订阅。例：useSRState(path, {scope:'run',runId})，返回 value/loading/error、refresh() 和异步 set(value)。省略 target 跟随最新轮，历史消息用其 props.runId。 |
| useSRStateAPI() | await api.query(target, paths?, {signal}?) 批读，省略路径返回全部根；await api.update(target, [{path,value}]) 返回逐项回执。检查 success 和 errorCode；增删对象键或数组项时替换完整父值。生成时可能遇到写锁。 |
| useSRUIState(key, initial) | const [open,setOpen] = useSRUIState('ledger',false)。同来源组件在当前 frame 共享临时状态，控制标签页或面板；各条历史消息若需独立展开可用 React 局部状态。 |
| useSRCapabilities() | 三种组件环境都可用。await caps.models.list({task:'text-to-speech',limit:10}) 列连接，按 nextCursor 翻页；await caps.tts.synthesize(connection.id,text,options) 依据该型号规格传参数，结果对象含 mode、audio、format、sourceMode；用 result.mode 分支，result.audio 为同步 Blob 或 ReadableStream。 |
| useSRPlugin() | 由组件加载器绑定到插件包。plugin.kv.get(key)、set(key,value)、delete(key)、list('view/*') 读写或列出私有键；组件顶层 kv.use(key,fallback) 取得响应值及 setter。会话内 runData.getRecord(runId) 取该插件的指定轮记录。 |

| 组件 | 基本用法 |
|---|---|
| SR.Document | `<SR.Document content={markdown} />` 在介绍、预览或舞台渲染文档。 |
| SR.WorldStory | `<SR.WorldStory />` 挂载官方阅读器、滚动与正文扩展；默认舞台已包含。 |
| SR.MessageBody | `<SR.MessageBody message={message} runId={run.id} />` 在自定义阅读器中应用正文与消息替换规则。 |
| SR.ComposerButton | 在 composer.button 插槽使用 `<SR.ComposerButton onClick={toggle} pressed={open}>面板</SR.ComposerButton>`。 |
| SR.ErrorNotification | `<SR.ErrorNotification message={error.message} />` 将组件错误交给宿主通知。 |

主叙事可随成功回复向已有 run 路径提交赋值；global/session 的程序写入使用 SDK。只有组件挂载时才会执行其代码，不能假设详情预览、历史组件或关闭的面板会承担常驻后台更新。查看消息时的读取和按钮写回可以有不同目标。

[SDK 公共导出](../../../packages/sr-sdk/src/stage/index.tsx) · [API 公共类型](../../../packages/sr-sdk/src/stage-contract.ts) · [事件与订阅](../../../docs/sdk/03-events.md)
