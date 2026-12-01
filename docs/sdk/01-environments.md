# 01 组件入口与运行环境

同一个世界卡可以在详情页展示介绍，也可以在会话里提供完整舞台。决定可用接口的是组件挂载的位置。下面的组件在两处都可以运行。

```tsx
import React from 'react';
import { SR, useSRWorld } from '@sillyrealms/sdk';

export default function WorldTitle() {
  const { name } = useSRWorld();
  return <section><h2>{name}</h2><SR.Document content="欢迎来到这个世界。" /></section>;
}
```

## 权限表

| 能力 | 世界、角色、开局的详情预览 | 会话舞台及其消息组件 |
| --- | --- | --- |
| `useSRWorld`、`SR.Document` | 可用 | 可用 |
| `useSRState` | 显式传入 `{ scope: 'global' }`，只读 | 三种作用域，支持读写 |
| `useSRStateAPI` | — | 批量查询和更新 |
| `useSRSession` | — | 会话状态、轮次、订阅、发送、草稿 |
| `useSRComposerButtons`、`useSRJumpToLatest` | — | 向本 frame 的平台输入区登记胶囊及回到最新的回调 |
| `useSRActionSuggestions`、`useSRCharacterSprites` | — | 最新行动建议和立绘 |
| `SR.MessageBody` | — | 使用世界卡消息规则渲染正文 |

预览只注入表中列出的只读接口。会话中，Host 维护 SSE 连接，组件通过 SDK 查询和订阅，在自己的 React 状态中组织内容。平台在 iframe 内挂载输入框，在 iframe 外挂载会话顶栏。作者可以组合阅读区、选项、立绘或状态栏。[运行时架构](../runtime/web-runtime.md)

## 模块如何引用

| 来源 | 写法 |
| --- | --- |
| SDK 函数、渲染组件、公开类型 | `import { useSRSession, SR, type Run } from '@sillyrealms/sdk'` |
| 世界卡登记的其他组件 | `import Panel from './Panel'`，其中 `Panel` 是登记的组件 ID |
| 已开放的官方组件 | `import WorldStory from 'sillyrealms/stage-components/WorldStory'` |

每个卡内模块默认导出一个 React 组件。卡内和官方组件使用静态默认导入。编译器允许的外部模块为 `react`、`react-dom/client`、`react/jsx-runtime` 和 SDK 包根；不接受裸 npm 依赖、SDK 子路径、动态导入、手写 `require`、转发导出和循环依赖。组件包的可用名称由当前编译白名单决定。根组件通过世界卡的 `data.stage_component` 指向卡内登记 ID；省略时加载官方 `Stage`。[模块规则](../../packages/sr-ui-compiler/src/modules.ts) · [世界卡登记示例](../creator/presentation.md)

下一章：[02 会话与轮次](02-session.md)
