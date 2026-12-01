# 07 能力输出与舞台组件

用 Hook 可以按作品需要展示最新行动建议和立绘。需要现成的阅读或交互界面时，可以直接导入官方组件。

## 读取最新输出

| Hook | 返回字段 |
| --- | --- |
| `useSRActionSuggestions()` | `items: readonly string[]`、`loading: boolean`、`error: Error \| null` |
| `useSRCharacterSprites()` | `items: (Sprite & { name: string })[]`、`messageId: string \| null`、`loading: boolean`、`error: Error \| null` |

两个 Hook 在连接建立后查询最新一轮，根据最后一条普通消息读取能力结果，再消费相关事件。只有与本次执行对应的助手消息、且能力为 `success` 或 `partial_success` 时，初次查询才返回有效项。新的执行开始或旧助手消息被删除时清空旧结果。缺少输出、处理失败或本轮明确输出空数组时，`items` 为空；读取请求出错时还会有 `error`。因此叙事预设即使启用立绘节点，本轮也可能没有图片。要显示往期立绘，应查询指定 Run 的 `capabilities.characterSprite`。

spriteId 对应世界卡 resources 中 type 为 sprite 且归属该角色的资源 ID。历史展示直接读取消息保存的 asset。每个 `Sprite` 含 `characterId`、`spriteId`、`position`、`asset`。`Position` 可为 `left`、`center`、`right`、`top`、`topleft`、`topright`、`truecenter`。Hook 补充当前世界的角色名称 `name`，查不到名称时使用 characterId。使用 `world.assetUrl(item.asset)` 解析生成时保存的资源引用。能力开关由 `useSRSession().capabilities` 单独提供，作品自行决定是否展示及如何布局。

## 官方组件

以下每个名称都有独立的默认导出，完整路径形如 `sillyrealms/stage-components/ReadingPane`。作品中可直接导入，组件实现与作品使用同一套 SDK。[组件源码](../../data/components/sillyrealms/stage-components/) · [编译白名单](../../packages/sr-ui-compiler/src/stage-package.ts)

| 导出 | Props | 行为 |
| --- | --- | --- |
| `Stage` | 无 | 缺省根组件，组合阅读区、行动建议和立绘 |
| `ReadingPane` | `children`、可选 `vnMode`（默认 true） | 注册 VN 模式胶囊，提供共同滚动区域、跟随最新、回到底部按钮及输入框遮挡余量 |
| `WorldStory` | 无 | 自行查询轮次、分页、订阅实时输出，渲染消息、思考文本及生成提示 |
| `ActionSuggestions` | 无 | 根据开关和输出显示建议，点击后替换草稿，玩家可编辑后发送 |
| `CharacterSprites` | 无 | 登记“立绘”输入区按钮，按本轮输出在右侧展示一张立绘，玩家可用按钮临时收起。触屏可长按拖动、双指缩放，多张时可横滑切换。隐藏、切图和换轮保留位置与缩放，舞台重新挂载时复位 |
| `VisualNovel` | `xml` 或 `scene`，可选 `suggestions`、`onAction` | 播放一幕 VN v1 演出 |

## 播放视觉小说

在会话舞台导入 `VisualNovel`，传入 VN v1 的 XML 就可以播放。组件用当前世界的 characters 和 resources 解析角色、背景、立绘与音频，主题使用舞台的语义颜色。缺失或归属不符的素材跳过，保留可读对白。会话的 ReadingPane 在输入框注册「VN 模式」胶囊。在多个独立阅读区中，辅助区域可设 `vnMode={false}`。开启时向前分页查找最新可播放的助手剧本，从第一页播放；没有可播放的剧本时继续显示正文。新幕到达时，正在阅读的玩家可点「播放新一幕」，当前幕已结束则自动进入。关闭会停止音频并恢复正文位置。输入框、草稿与世界侧栏始终可用，独立立绘在演出期间临时隐藏。历史剧本读取对应 run 保存的 rawXml，媒体按打开时的世界目录解析。

~~~tsx
import React from 'react';
import VisualNovel from 'sillyrealms/stage-components/VisualNovel';

export default function MyStage() {
  return <VisualNovel xml={'<vn version="1" title="来信"><narration>门外响起两声轻叩。</narration><narration>一封信从门下滑了进来。</narration></vn>'} />;
}
~~~

如果已有编译结果，直接传 `<VisualNovel scene={scene} />`。传入编译结果时，可同时提供对应的 xml 以显示原文。下面的组件复用同一份编译结果，并在玩家提交行动时把文字放到平台草稿中。

~~~tsx
import React from 'react';
import { compileVN, useSRSession, useSRWorld } from '@sillyrealms/sdk';
import VisualNovel from 'sillyrealms/stage-components/VisualNovel';

export default function Episode({ xml }: { xml: string }) {
  const world = useSRWorld();
  const session = useSRSession();
  const scene = React.useMemo(() => compileVN({
    xml, characters: world.characters, resources: world.resources,
  }, { resolveAsset: ref => world.assetUrl(ref) }), [xml, world]);
  return <VisualNovel scene={scene} suggestions={['打开信封。']}
    onAction={text => { void session.setDraft(text); }} />;
}
~~~

提供 `onAction` 时末页开放行动输入，`suggestions` 为可选文本数组。提交触发组件回调。顺序播放按文字位置触发音效或动作，回看直接恢复目标页；声音由读者开启。收起或卸载停止本实例的音频和打字计时。剧本的 `sprite` 引用世界资源 ID，首次登场显式指定立绘。

播放器按自身可用宽度安排站位。宽度不超过 500px 且恰好两人分站左右时，两人的中心分别位于舞台宽度的 32% 和 68%。在场角色说话时，其立绘显示在前景；旁白沿用上一页的前后层级，回看时也恢复目标页的构图。

播放器默认使用 SR 阅读主题及字号。自定义皮肤可在祖先上设置 `--vn-text`、`--vn-surface`、`--vn-dialogue-bg`、`--vn-accent` 和 `--vn-on-accent`。修改强调色时同时指定前景色以保持按钮对比度。可以用 `sr-galgame::part(topbar)` 等选择器调整顶栏、标题、舞台、对白框、说话人、正文、操作栏或按钮。公开部位为 `topbar`、`title`、`stage`、`dialogue`、`speaker`、`text`、`controls`、`button`、`previous-button` 和 `next-button`。

## 组合一个舞台

将正文与选项作为兄弟组件放进同一个 ReadingPane，选项就会位于正文之后并随之滚动。立绘在滚动区外，由定位容器承载。平台输入框由 frame 自动挂载。ReadingPane 在读者离开底部时通过 `useSRJumpToLatest(action)` 提供返回回调，平台将箭头显示在胶囊行右端。回到底部时传入 `null`，组件卸载时自动撤销登记。

```tsx
import React from 'react';
import ReadingPane from 'sillyrealms/stage-components/ReadingPane';
import WorldStory from 'sillyrealms/stage-components/WorldStory';
import ActionSuggestions from 'sillyrealms/stage-components/ActionSuggestions';
import CharacterSprites from 'sillyrealms/stage-components/CharacterSprites';

export default function InnStage() {
  return <main style={{ position: 'relative', height: '100%' }}>
    <ReadingPane>
      <WorldStory />
      <ActionSuggestions />
    </ReadingPane>
    <CharacterSprites />
  </main>;
}
```

需要状态栏时，作品可添加自己的状态组件，通过 `useSRState` 绑定所需字段。实际作品中的桌面侧栏与移动端账页可参考[小饭馆根组件](../../data/initial/worlds/xiaofanguan/components/InnStage.tsx)。

[返回 SDK 索引](README.md)
