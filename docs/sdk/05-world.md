# 05 世界与资源

`useSRWorld(): WorldView` 在详情预览与会话舞台都可用。它提供当前加载的世界信息、显式全局读取和资源地址解析。

| 成员 | 类型与行为 |
| --- | --- |
| `id`、`name` | 世界 ID、名称，均为 string |
| `characters` | 只读角色数组，每项为 `{ id: string, name: string, avatar?: string }` |
| `resources` | 会话舞台按序提供 `{type,media,items:[{id,asset}]}`，media 为 image 或 audio。世界详情的组件预览收到空数组。 |
| `stateRoots` | `Readonly<Record<Scope, readonly string[]>>`，按作用域列出根名。根名本身不包含值 |
| `queryGlobal(paths, options?)` | `Promise<readonly Field[]>`。显式给出路径，最多 100 条，每条至多 2048 个 UTF-16 码元；格式无效时以 INVALID_STATE_PATH 拒绝。支持 AbortSignal |
| `assetUrl(ref, source?)` | `string \| null`，同步解析资源引用。这个方法只计算地址，资源是否存在要等浏览器加载 |

## 解析资源

已知文件路径时可直接调用 `world.assetUrl('sr-asset://assets/scene.webp')`，文件只需在该世界包中，无须出现在 resources 中。按目录选素材时，可先查 `world.resources.find(g => g.type === 'background')?.items`，然后将选中项的 asset 传给同一个方法。

默认 `source` 为 `'world'`。传入世界卡中的原始引用，如 `sr-asset://assets/角色/李鱼儿.png`，由 SDK 编码各路径段；绝对 HTTP(S) 地址也可以使用。`null` 或 `undefined` 返回 null。空串、普通相对路径、非法协议、带凭据的 URL 或不可用的包内资源基址会抛出异常。

`AssetSource` 还支持 `'stage'`，表示按舞台的资源基址解析。卡内自定义舞台使用该作品的基址，默认官方舞台没有单独的世界资源基址。读取作品的头像、立绘和其他素材时，使用默认的 `world` 即可。[资源解析实现](../../packages/sr-sdk/src/asset-url.ts)

```tsx
import React from 'react';
import { useSRWorld } from '@sillyrealms/sdk';

export default function Cast() {
  const world = useSRWorld();
  return <ul>{world.characters.map(character => {
    const src = world.assetUrl(character.avatar);
    return <li key={character.id}>{src && <img src={src} alt="" />}{character.name}</li>;
  })}</ul>;
}
```

若只展示一个全局字段，可直接用 `useSRState('声望', { scope: 'global' })` 取得加载和失败状态。需要同时读取多个值时可用 `await world.queryGlobal(['声望', '季节'], { signal })`，按每一行的 path 和 value 消费结果。

下一章：[06 文档、正文与消息组件](06-rendering.md)
