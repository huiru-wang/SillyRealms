---
name: sr-tavern-migrate
description: 解析 SillyTavern PNG 或 JSON 角色卡的原生机制，介绍 SillyRealms 世界卡包和组件 SDK，或按原作构建并验收 SR 世界卡。
---

# 酒馆角色卡迁移

## 工作原则

- 以迁移为目的，尽量保留原作的措辞、视角、关系、人物知情范围、默认开关和玩家选择。按作品自身设定说明其行为，避免以迁移者的普世价值观评判、纠正或改写作品。
- 保留原件、作者署名和素材来源。区分明示设定、实际运行行为与推断。格式适配、原卡损坏、平台差异或经授权的改编均记录来源、处理理由和影响。
- 将原卡解析报告、迁移对应表、世界卡源码和验收结果写在当前作品的工作目录。按目标选择阶段；复用报告前核对原件 SHA-256，原件变化时重建索引并复核受影响项。

## 第一阶段 · 分解原卡

先用[原卡索引脚本](scripts/inspect_card.py)的 `--export-index <作品目录>/结构索引` 登记所有封装与字段。由 manifest 选择来源，按 fields、segments、resources、records、links 和 diagnostics 定位原文；用 `--document --read <指针> --range 起:止` 核查跨字段证据。按[解析方法与报告字段](references/source-report.md)完成世界书、开局、角色、变量、状态栏和正则六项清单。在报告中保留源指针、启用情况、数量与未知项。用户只要求解析时在此交付。

## 第二阶段 · 理解 SR 运行方式

| 阅读顺序 | 要掌握的内容 |
|---|---|
| [2.1 卡包与组件目录](references/package-layout.md) | 区分源码、安装包、组件和资源文件，了解组件如何构建和挂载。 |
| [2.2 world.json 字段](references/world-format.md) | 识别作品身份、作者和发行说明，以及模型材料、公开首消息、玩家展示和状态的边界。 |
| [2.3 组件 SDK](references/component-sdk.md) | 按运行环境查 Hook、API 和渲染组件，确认哪些能力需要世界、会话或插件身份。 |

## 第三阶段 · 按原卡构建世界卡

以第一阶段报告为索引，按源指针回读原文。在作品工作目录建立一份迁移对应表，每行记录源指针、职责、目标 ID 或文件、处理结果及验证证据。一处原文承担多项职责时拆行，跨步引用沿用同一 ID。

| 顺序与操作指南 | 本步产出 |
|---|---|
| [3.1 建立 world.json 并填写基本信息](references/construction/01-metadata.md) | 从[空白模板](templates/world.json)建立作品骨架，核对身份、署名、版本、标签和封面。 |
| [3.2 构建 lorebook](references/construction/02-lorebook.md) | 逐条核对世界书清单，迁移基本事实和加载行为，为其余职责登记去向。 |
| [3.3 迁移开局](references/construction/03-openings.md) | 写入每个可玩起点的公开首消息，列出待绑定的玩家身份、初值和展示入口。 |
| [3.4 迁移角色](references/construction/04-characters.md) | 落实玩家身份、主要角色与正文中的配角，回填各开局的可选名单。 |
| [3.5 构建状态](references/construction/05-state.md) | 逐根落实作用域、初值、更新主体与触发点，回填每个开局的状态覆盖。 |
| [3.6 构建 UI、状态栏与正则效果](references/construction/06-ui-regex.md) | 还原各入口和状态页面、消息展示、资源查找与交互，分别核验显示、送模和写回。 |

依[打包与验收](references/verification.md)核对迁移对应表并交付。分别报告静态检查、实际导入、交互与模型试玩结果，写清未验证项。
