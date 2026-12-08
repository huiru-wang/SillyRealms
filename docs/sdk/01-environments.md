# 01 组件入口与运行环境

同一个世界卡可以在详情页展示介绍，也可以在会话里提供完整舞台。设置面板、世界预览和会话舞台共用 /frame.html 与同一 SDK 包根。静态正文也由该 frame 内置的文档组件渲染。调用所需的世界、会话和插件身份由宿主绑定。下面的组件在两处都可以运行。

```tsx
import React from 'react';
import { SR, useSRWorld } from '@sillyrealms/sdk';

export default function WorldTitle() {
  const { name } = useSRWorld();
  return <section><h2>{name}</h2><SR.Document content="欢迎来到这个世界。" /></section>;
}
```

## 组件获得的上下文

| 入口 | 宿主绑定 | 可以直接使用的业务能力 |
| --- | --- | --- |
| 插件设置 | 当前插件 | 模型目录、语音合成、自身 KV、UI 状态和通用渲染组件 |
| 世界、角色或开局预览 | 当前世界 | 模型目录、语音合成、世界资源、global 状态查询及持久化更新 |
| 会话舞台 | 当前会话及其世界 | 会话、Run、三种作用域的状态、模型目录、语音合成和舞台组件 |

从任一入口引用公开插件组件时，该组件获得自身插件的 KV。读 Run 记录还需要当前会话。缺少会话时调用会话能力返回 `SESSION_UNAVAILABLE`。预览与设置面板均按入口解析依赖，只有会话宿主打开 SSE。三个入口都使用同一套完整 SDK。[运行时架构](../runtime/web-runtime.md)

## 模块如何引用

| 来源 | 写法 |
| --- | --- |
| SDK 函数、渲染组件、公开类型 | `import { useSRSession, SR, type Run } from '@sillyrealms/sdk'` |
| 世界卡登记的其他组件 | `import Panel from './Panel'`，其中 `Panel` 是登记的组件 ID |
| 官方会话阅读器 | 从包根导入 SR 后放置 `<SR.WorldStory />` |

每个卡内模块默认导出一个 React 组件。卡内和官方组件使用静态默认导入。平台内置模块为 `react`、`react-dom/client`、`react/jsx-runtime` 和 SDK 包根；世界卡组件还可静态导入随 ZIP 构建的浏览器 npm 依赖。作者 TSX 不支持 SDK 子路径、动态导入、手写 `require`、转发导出和循环依赖。详情预览按当前入口加载卡内模块、世界 npm 包及已启用插件的公开组件。根组件通过世界卡的 `data.ui.stage_component` 指向卡内登记 ID；省略时加载SDK 的 `SR.WorldStory`。[npm 依赖打包](../creator/packaging.md#会话舞台使用-npm) · [模块规则](../../packages/sr-ui-compiler/src/modules.ts) · [世界卡登记示例](../creator/presentation.md)

下一章：[02 会话与轮次](02-session.md)
