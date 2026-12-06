# 07 舞台组件与插槽

会话舞台从 SDK 包根读取官方阅读器。省略自定义舞台时平台自动挂载同一组件。

```tsx
import React from 'react';
import { SR } from '@sillyrealms/sdk';

export default function Stage() {
  return <SR.WorldStory />;
}
```

| 位置 | 展示行为 |
| --- | --- |
| `header` | 独立于正文滚动的页眉 |
| `story.before` | 已加载消息列表之前，随正文滚动，翻页时只有一份 |
| `story.after` | 最新消息之后，适合行动建议 |
| `sidebar` | 桌面可拖宽的侧栏，窄屏为底部面板 |
| `composer.button` | 输入框上排的作者按钮，随输入框一起折叠，窄屏单行横滑 |
| `floating` | 舞台上层，由组件自行控制遮罩与关闭 |

世界卡 0.6 的 `data.ui.stage_extensions` 和插件 v2 的 `ui.stage_extensions` 均接受有序的 `{id, slot, component}` 数组，component 引用同包 components 表的 ID。世界扩展在前，其后按插件 ID 及声明顺序挂载。自定义舞台挂载 WorldStory 即接收两个正文扩展。输入框由平台固定提供。

同一来源在同一会话 frame 中，通过 `const [open, setOpen] = useSRUIState('inn-ledger', false)` 共享临时 UI 状态。sidebar 扩展 ID 对应此面板的布尔开关，其他键由作者解释。切换舞台实例或替换插件会释放相应状态。

### 输入框胶囊按钮

在同包的 `components` 中声明按钮组件，再将它登记到输入框。例如立绘插件使用以下扩展声明。

```json
{"id":"show-portraits","slot":"composer.button","component":"CharacterSpriteButton"}
```

```tsx
import React from 'react';
import { SR, useSRUIState } from '@sillyrealms/sdk';

export default function CharacterSpriteButton() {
  const [visible, setVisible] = useSRUIState('portrait.visible', true);
  return (
    <SR.ComposerButton pressed={visible} onClick={() => setVisible(value => !value)}>
      立绘
    </SR.ComposerButton>
  );
}
```

同一插件的浮层可读取 `portrait.visible` 决定是否显示。掷骰等一次性动作用 `<SR.ComposerButton onClick={rollDice}>掷骰</SR.ComposerButton>`，每次激活直接调用回调。可选的 `pressed` 控制高亮与 `aria-pressed`。通过 children 提供文字，通过 `className`、组件中的 CSS 或 `style` 定制颜色和外观；仅含图标时用 `aria-label` 提供名称。按钮支持 Enter 和空格。

WorldStory 负责分页定位、流式跟随、输入框底部避让及居中的「回到最新」。原官方包的 Stage、ReadingPane、WorldStory 导入保留兼容。新代码直接使用 SR.WorldStory。

[阅读器源码](../../packages/sr-sdk/src/stage/world-story.tsx) · [小饭馆清单](../../data/initial/worlds/xiaofanguan/world.json)
