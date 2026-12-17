# SillyRealms

**当前运行契约**　[Agent Runtime](docs/runtime/server-narrative.md) · [Agent 定义](docs/runtime/agent-definitions.md) · [舞台 SDK](docs/sdk/02-session.md) · [世界卡与插件](docs/reference/world-card.md)

**数据库变更**　V1 已切换到 SQLite v50。已有工作区请保留原目录，启动前将 `SERVER_DATA_ROOT` 设为独立的空目录。当前版本拒绝打开旧库，不迁移或重置数据。

**版本导航**　以下使用说明对应仓库根的 V1。旧版教程与演示链接指向存档。V2 已提供独立的 [Web 与 Agent Server](v2/README.md)，参阅[目标架构](docs/README.md)、[逐阶段方案](plan/sillyrealms-v2/README.md)和[独立工程验收](plan/sillyrealms-v2/00-workspace.md)。

**把角色、设定和玩法，做成可以进入的 AI 互动世界。**

SillyRealms（SR）是面向多角色故事的 AI 叙事创作与游玩平台。你可以把人物、世界书、开局、剧情状态、自定义界面和素材组织为一张世界卡，交给玩家选择身份、进入故事，并用自然语言行动。

[开始体验](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/getting-started.md) · [制作第一张世界卡](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/first-world.md) · [让 Agent 辅助创作](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/agent-authoring.md) · [从酒馆迁移](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/from-sillytavern.md) · [V1 文档存档](https://github.com/huiru-wang/SillyRealms/tree/744551283b6d1c78304eba30d7cb55ea2903e82f/docs)

![《雾港来信》真实运行画面：故事正文与旅途面板](https://github.com/huiru-wang/SillyRealms/raw/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/assets/fog-harbor-session.png)

*同一份作品中，故事、银币、线索和当前目标共同构成玩家的旅途。示例界面由官方正文组件与作者面板组合而成。*

## 看一个世界如何运转

《雾港来信》里，你扮演一名携信抵港的旅人。打听收件人的下落，和守灯人交谈，找到线索，再决定下一步行动。

![雾港来信操作演示](https://github.com/huiru-wang/SillyRealms/raw/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/assets/fog-harbor-play.gif)

[查看演示录制与验证说明](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/assets/README.md)

## 你可以创作什么

| 创作想法 | 在 SR 中怎样实现 |
| --- | --- |
| 一座有不同人物和关系的城镇 | 在一个世界里组织多个角色、可扮演身份、世界书和开局 |
| 能持续记录线索、金钱与目标的冒险 | 由作品或插件显式更新会话状态，在界面显示进度 |
| 有独特阅读体验的互动作品 | 直接使用官方 `WorldStory`，或组合面板、插图、消息组件与自定义舞台 |
| 可以完整交给玩家的作品 | 用 ZIP 携带世界设定、组件和素材；导入后创建会话游玩 |

![世界介绍与角色入口](https://github.com/huiru-wang/SillyRealms/raw/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/assets/fog-harbor-detail.png)

*介绍、角色与开局属于作品的一部分。作品可按所选开局展示不同场景。*

第一张卡可以只写人物、开场和世界书。需要更丰富的玩法时，再加入状态；需要自己的视觉风格时，再学习组件。官方正文已经负责消息和历史的基础展示。

## 如果你来自酒馆社区

你熟悉的角色设定、世界书和开场白，仍然是创作的基础。SR 将这些内容组织到一份世界作品中，并为剧情状态和作者界面提供明确的结构。

| 已有素材 | 迁移方向 |
| --- | --- |
| 人物设定与玩家身份 | 世界内的角色与可扮演身份 |
| 世界书与情境资料 | 条目及其加载条件 |
| 多个开场 | 开局内容和场景选择 |
| 变量、状态栏、正则展示 | 状态定义、消息展示规则和组件 |
| 插件脚本与自动化行为 | 按行为逐项适配并记录差异 |

当前导入的是 **SR 格式的 JSON 或 ZIP**。酒馆 PNG、MVU、STscript 和插件需要分析与转换。[迁移指南](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/from-sillytavern.md)会说明哪些内容能保留、哪些需要改写，仓库也提供专门的[迁移 Skill](skills/sr-tavern-migrate/SKILL.md)。

## 开始体验

Android 内测版可构建为独立 arm64 APK，手机端的安装和验收见 [Android 客户端](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/runtime/android.md)。

需要 **Node.js 22.19+** 和 **pnpm 10.12.1**。在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://127.0.0.1:5176](http://127.0.0.1:5176)，配置模型，在世界库进入内置作品《小饭馆》，选择「掌柜的」和「小馆开门」即可开始会话。[完整体验步骤](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/getting-started.md) · [内置世界卡](data/initial/worlds/)

[Windows 与 macOS 桌面客户端](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/runtime/desktop.md) · [Linux 单机部署](deploy/README.md) · [本地运行、调试与备份](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/runtime/local-development.md)

## 开始创作

| 你现在想做的事 | 从这里开始 |
| --- | --- |
| 改出自己的第一张卡 | [第一张世界卡](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/first-world.md) |
| 设计人物、世界书和开局 | [世界内容](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/world-content.md) |
| 为故事增加金币、线索和进度 | [状态与玩法](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/state-and-rules.md) |
| 增加面板、图片和自定义舞台 | [展示与舞台](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/presentation.md) |
| 请 Agent 完成创作或迁移 | [Agent 创作指南](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/agent-authoring.md) · [仓库 Skills](skills/) |
| 检查并分享作品 | [打包与分享](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/packaging.md) |

![《雾港来信》手机界面](https://github.com/huiru-wang/SillyRealms/raw/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/assets/fog-harbor-mobile.png)

*同一张卡适配窄屏；作者可以为作品组织适合手机阅读的状态与正文布局。*

## 当前能力与发展方向

当前已提供世界卡导入导出、多角色与开局、条件加载的世界书、全局与会话状态、流式正文、最新回复重新生成、上下文裁剪/摘要，以及 React 作者组件和 SDK。

创作主要通过**文件或 Agent 制作 → 导入试玩 → 修改迭代**进行。世界详情展示作者内容，尚未提供完整的可视化世界卡编辑器。作品通过 SDK 主动管理状态。本版已移除自动状态更新及 Run 级状态。

预设来自内置定义、个人预设和插件。世界卡提供角色、开局、资料和变量。当前发行清单暂时移除了旧版行动建议插件，保留原 ZIP 待适配。查阅[V1 运行契约](docs/runtime/server-narrative.md)，或阅读 [plan](plan/) 中各方案的状态说明。

## 参与 SR

欢迎补充教程、改进示例、报告问题，或分享你完成的作品。问题反馈请附 SR 版本、复现步骤和最小世界卡；分享素材时说明来源与使用条件。

[贡献指南](CONTRIBUTING.md) · [反馈问题](https://github.com/huiru-wang/SillyRealms/issues) · [创作者文档](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/README.md) · [SDK 参考](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/sdk/README.md)
