# 07 能力输出与舞台组件

用 Hook 可以按作品需要展示最新行动建议和立绘。需要现成的阅读或交互界面时，可以直接导入官方组件。

## 读取最新输出

| Hook | 返回字段 |
| --- | --- |
| `useSRActionSuggestions()` | `items: readonly string[]`、`loading: boolean`、`error: Error \| null` |
| `useSRCharacterSprites()` | `items: (Sprite & { name: string })[]`、`messageId: string \| null`、`loading: boolean`、`error: Error \| null` |

两个 Hook 在连接建立后查询最新一轮，根据最后一条普通消息读取能力结果，再消费相关事件。只有与本次执行对应的助手消息、且能力为 `success` 或 `partial_success` 时，初次查询才返回有效项。新的执行开始或旧助手消息被删除时清空旧结果。缺少输出、处理失败或本轮明确输出空数组时，`items` 为空；读取请求出错时还会有 `error`。因此叙事预设即使启用立绘节点，本轮也可能没有图片。要显示往期立绘，应查询指定 Run 的 `capabilities.characterSprite`。

每个 `Sprite` 含 `characterId`、`spriteId`、`position`、`asset`。`Position` 可为 `left`、`center`、`right`、`top`、`topleft`、`topright`、`truecenter`。Hook 补充当前世界的角色名称 `name`，查不到名称时使用 characterId。使用 `world.assetUrl(item.asset)` 解析生成时保存的资源引用。能力开关由 `useSRSession().capabilities` 单独提供，作品自行决定是否展示及如何布局。

## 官方组件

以下每个名称都有独立的默认导出，完整路径形如 `sillyrealms/stage-components/ReadingPane`。作品中可直接导入，组件实现与作品使用同一套 SDK。[组件源码](../../data/components/sillyrealms/stage-components/) · [编译白名单](../../packages/sr-ui-compiler/src/stage-package.ts)

| 导出 | Props | 行为 |
| --- | --- | --- |
| `Stage` | 无 | 缺省根组件，组合阅读区、行动建议和立绘 |
| `ReadingPane` | `children: React.ReactNode` | 提供共同滚动区域、跟随最新、回到底部按钮及输入框遮挡余量 |
| `WorldStory` | 无 | 自行查询轮次、分页、订阅实时输出，渲染消息、思考文本及生成提示 |
| `ActionSuggestions` | 无 | 根据开关和输出显示建议，点击后替换草稿，玩家可编辑后发送 |
| `CharacterSprites` | 无 | 登记“立绘”输入区按钮，按本轮输出在右侧展示一张立绘，玩家可用按钮临时收起。触屏可长按拖动、双指缩放，多张时可横滑切换。隐藏、切图和换轮保留位置与缩放，舞台重新挂载时复位 |

## 组合一个舞台

将正文与选项作为兄弟组件放进同一个 ReadingPane，选项就会位于正文之后并随之滚动。立绘在滚动区外，由定位容器承载。平台输入框由 frame 自动挂载。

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
