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

世界卡 0.8 的 `data.ui.stage_slots` 和插件 v4 的 `ui.stage_slots` 均接受有序的 `{id, slot, component}` 数组，component 引用同包 components 表的 ID。世界扩展在前，其后按插件 ID 及声明顺序挂载。自定义舞台挂载 WorldStory 即接收两个正文扩展。输入框由平台固定提供。

同一来源在同一会话 frame 中，通过 `const [open, setOpen] = useSRUIState('inn-ledger', false)` 共享临时 UI 状态。sidebar 扩展 ID 对应此面板的布尔开关，其他键由作者解释。切换舞台实例或替换插件会释放相应状态。

### 输入框胶囊按钮

在同包的 `components` 中声明按钮组件，再将它登记到输入框。例如，会话笔记按钮可以这样声明。

```json
{"id":"show-notes","slot":"composer.button","component":"NotesButton"}
```

```tsx
import React from 'react';
import { SR, useSRUIState } from '@sillyrealms/sdk';

export default function NotesButton() {
  const [visible, setVisible] = useSRUIState('notes.visible', false);
  return (
    <SR.ComposerButton pressed={visible} onClick={() => setVisible(value => !value)}>
      笔记
    </SR.ComposerButton>
  );
}
```

同一插件的浮层可读取 `notes.visible` 决定是否显示。掷骰等一次性动作用 `<SR.ComposerButton onClick={rollDice}>掷骰</SR.ComposerButton>`，每次激活直接调用回调。可选的 `pressed` 控制高亮与 `aria-pressed`。通过 children 提供文字，通过 `className`、组件中的 CSS 或 `style` 定制颜色和外观；仅含图标时用 `aria-label` 提供名称。按钮支持 Enter 和空格。平台主题可通过 `.sr-composer-button` 和按下状态设置默认外观，作者可以用按钮的 style 显式定制。系统的减少透明度偏好优先。

每个逻辑回合使用一个 `.sr-turn` 容器。回合结束后可复制该 run 内依次保存的助手 Markdown 正文。仅当 `run.hasRunState` 为 true 时，操作栏显示「消息状态」。打开面板后按该 runId 读取当前保存值，轮后写回通过 `state.changed` 刷新已打开的面板。详情可早于后台更新打开，此时看到的是该轮当时保存的值。[状态读取](./04-state.md)

WorldStory 负责分页定位、流式跟随、输入框底部避让及居中的「回到最新」。从 SDK 包根使用 SR.WorldStory。

[阅读器源码](../../packages/sr-sdk/src/stage/world-story.tsx) · [小饭馆清单](../../data/initial/worlds/xiaofanguan/world.json)

同一公开组件在设置、世界详情和会话中使用同一网络策略。第三方 fetch 或 WebSocket 由组件直接发起。读取世界视图使用启动上下文，状态和 Run 等业务调用由宿主携带实际绑定发往 SR Server。

组件可以调用 `useSRLocale()` 读取当前应用界面语言（`zh-CN`、`en`、`ja`）。它会随宿主切换语言重新渲染，在会话、预览和插件设置页中均可使用。

## 组件声明斜杠命令

会话组件可在顶层使用 `useSRCommand(definition)`；挂载即注册，卸载即注销。返回 null 的组件也适用。设置页和预览不向会话注册命令。插件可以把组件声明为现有的 `ui.stage_slots`，例如 `story.after` 会随 WorldStory 的正文末尾挂载。组件没有实际挂载时，命令也不会出现。

```tsx
const [visible, setVisible] = useState(false)
useSRCommand({
  id: 'notes',
  title: { default: '笔记', translations: { en: 'Notes', ja: 'ノート' } },
  description: '打开会话笔记',
  placeholder: '输入笔记内容',
  color: '#0F766E',
  execute() { setVisible(true) },
})
```

命令的 id 是最多 64 字符的小写字母、数字或短横线，首字符为字母。同一世界或插件包内唯一。title 必填，description（候选说明）、placeholder（胶囊后的参数提示）和 disabledReason 可选，均可用字符串或带 default、translations 的对象。平台使用当前界面语言并逐字段回退。旧命令的 usage 仍可作为 placeholder 的回退。color 接受 #RGB 或 #RRGGBB。胶囊保留该品牌底色，平台比较黑、白前景的对比度并使用更清晰的一色。省略或无效颜色使用当前主题的表面色和文字色。

在输入框开头键入 / 打开分组菜单。方向键移动，Enter、Tab 或点击选择；胶囊右侧编辑参数，发送键或 Ctrl/Cmd+Enter 执行。也可直接输入完整标题或本地 ID。重名时选择来源。// 用于发送以 / 开头的正文。胶囊占首行一个词的位置，手动换行和自动折行都回到输入区左边缘。已有胶囊时，点击胶囊不会打开候选列表，方向键用于移动文本光标。光标位于参数起点、没有选区且未组词时，按一次退格即可移除胶囊，参数保留在草稿中。在已有草稿开头插入 `/`，可重新选命令，原有文字、空格和换行会作为参数保留。

输入框在命令通过校验并进入运行态时清空本次草稿。无法识别、已禁用或正在执行的命令会保留输入。命令随后完成或失败时，输入框保留用户新输入的内容。普通消息在服务端受理后清空本次草稿。

execute 接收 rawArgs、signal 和 capabilities。rawArgs 去掉命令头和一个空白分隔符，保留剩余原文；没有参数时为空串。本地回调在当前 frame 执行，来自同一组件的重复激活不能同时执行同一命令。插件卸载、替换或会话关闭时会自动中止本次执行；组件自己的异步操作应响应 signal。窗口中的其他命令、正常草稿编辑和已受理的正式 Run 各自有独立的生命周期。

### 按参考图生成插图

下例用于已绑定会话的世界或插件组件。第一次点击生成新图，再次点击把当前图片作为原图。modelConfigId 应选择同时支持两种任务的配置。

```tsx
import React, {useState} from 'react';
import {useSRAssetUrl, useSRCapabilities} from '@sillyrealms/sdk';

export default function Illustration({modelConfigId}: {modelConfigId: string}) {
  const capabilities = useSRCapabilities();
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState('');
  const src = useSRAssetUrl(path);
  async function draw() {
    try {
      setError('');
      const {result} = await capabilities.generateImages({
        modelConfigId, prompt: '雨后的港口，傍晚的光线',
        references: path ? [{role: 'source', assetPath: path}] : [],
      });
      setPath(result.images[0]);
    } catch (cause) { setError(String(cause)); }
  }
  return <section>
    <button onClick={draw}>{path ? '以这张图再生成' : '生成插图'}</button>
    {src && <img src={src} alt="雨后的港口"/>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
```
