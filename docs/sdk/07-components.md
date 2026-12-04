# 07 舞台组件

可以在作品中导入官方舞台组件，组合阅读区和正文。

## 官方组件

以下每个名称都有独立的默认导出，完整路径形如 `sillyrealms/stage-components/ReadingPane`。作品中可直接导入，组件实现与作品使用同一套 SDK。[组件源码](../../data/components/sillyrealms/stage-components/) · [编译白名单](../../packages/sr-ui-compiler/src/stage-package.ts)

| 导出 | Props | 行为 |
| --- | --- | --- |
| `Stage` | 无 | 缺省根组件，组合阅读区和正文 |
| `ReadingPane` | `children` | 提供共同滚动区域、跟随最新、回到底部按钮及输入框遮挡余量 |
| `WorldStory` | 无 | 自行查询轮次、分页、订阅实时输出，渲染消息、思考文本及生成提示 |

## 组合一个舞台

将 WorldStory 放入 ReadingPane，正文即可随新消息滚动。平台输入框由 frame 自动挂载。ReadingPane 在读者离开底部时通过 `useSRJumpToLatest(action)` 提供返回回调，平台将箭头显示在胶囊行右端。回到底部时传入 `null`，组件卸载时自动撤销登记。

```tsx
import React from 'react';
import ReadingPane from 'sillyrealms/stage-components/ReadingPane';
import WorldStory from 'sillyrealms/stage-components/WorldStory';

export default function InnStage() {
  return <main style={{ position: 'relative', height: '100%' }}>
    <ReadingPane>
      <WorldStory />
    </ReadingPane>
  </main>;
}
```

需要状态栏时，作品可添加自己的状态组件，通过 `useSRState` 绑定所需字段。实际作品中的桌面侧栏与移动端账页可参考[小饭馆根组件](../../data/initial/worlds/xiaofanguan/components/InnStage.tsx)。

[返回 SDK 索引](README.md)
