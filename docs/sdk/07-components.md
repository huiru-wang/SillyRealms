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

世界卡 0.7 的 `data.ui.stage_extensions` 和插件 v3 的 `ui.stage_extensions` 均接受有序的 `{id, slot, component}` 数组，component 引用同包 components 表的 ID。世界扩展在前，其后按插件 ID 及声明顺序挂载。自定义舞台挂载 WorldStory 即接收两个正文扩展。输入框由平台固定提供。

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

WorldStory 负责分页定位、流式跟随、输入框底部避让及居中的「回到最新」。从 SDK 包根使用 SR.WorldStory。

[阅读器源码](../../packages/sr-sdk/src/stage/world-story.tsx) · [小饭馆清单](../../data/initial/worlds/xiaofanguan/world.json)

同一公开组件在设置、世界详情和会话中使用同一网络策略。第三方 fetch 或 WebSocket 由组件直接发起。读取世界视图使用启动上下文，状态、插件 KV 和 Run 等业务调用由宿主携带实际绑定发往 SR Server。

## 语音配置与播放器

启用 `sillyrealms/tts` 后，作者可按组件的公开名称默认导入。选择器返回配置 ID，清除选择时为 null。由作者把 ID 写入预声明的 global 或 session 状态，并检查 state.update 的逐项回执。

```tsx
import VoiceProfiles from 'sillyrealms/tts/VoiceProfiles';
import SpeechPlayer from 'sillyrealms/tts/SpeechPlayer';

export default function Dialogue({profileId, saveChoice, line}) {
  return <>
    <VoiceProfiles value={profileId} onChange={saveChoice}/>
    <SpeechPlayer profileId={profileId} text={line}/>
  </>;
}
```

VoiceProfiles 的函数子项接收 items（id、name）、loading、error 和 refresh。SpeechPlayer 的函数子项接收 play(textOverride?)、stop、replay、status、time、duration、hasAudio、error。隐藏控件使用 controls="hidden" 与 onReady(controller)，卸载时回调 null。controller 支持 subscribe 和 getSnapshot。onStateChange 观察状态，onEnded 对应实际播完；浏览器延迟播放授权时状态为 blocked，此时 replay 可在用户点击时继续播放。播放器替换或卸载时释放本次音频。
