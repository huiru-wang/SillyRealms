# 参与 SillyRealms

欢迎通过文档、示例、世界卡、问题反馈和代码改进 SR。

[项目首页](README.md) · [创作者文档](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/README.md) · [反馈问题](https://github.com/huiru-wang/SillyRealms/issues)

## 分享世界卡与示例

先完成[打包与分享](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/creator/packaging.md)中的检查。提交作品或示例时，请说明：

- 玩家扮演谁、第一场互动怎么玩。
- 适用的 SR 版本、使用的模型与预设要求。
- 作品源码和可导入文件。
- 角色、图片、字体、音频及其他素材的来源与使用条件。
- 已完成的检查，以及仍未还原或未验证的行为。

如果作品来自酒馆迁移，附上内容与行为映射、必要的原作署名及使用授权说明。模型密钥、私人会话和用户数据库不属于可分享作品。

公开教学示例应小而完整，让读者能够理解每一部分的作用。

## 反馈问题

请提供 SR 的版本或提交号、操作系统、复现步骤、预期结果和实际结果。涉及世界卡时，优先附能重现问题的最小文件；涉及组件时，附对应的源码和浏览器报错。

日志请去掉 API Key、Token 和私人对话。没有确认完成的检查应明确写成“未验证”。

## 改进文档与 Skills

教程应包含目标效果、最小步骤、预期结果和排错入口。新增字段或能力说明要与当前代码一致；规划内容放在 plan，参考文档描述已实现的契约。

V1 历史字段参见[格式参考](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/reference/world-card.md)、[SDK](https://github.com/huiru-wang/SillyRealms/blob/744551283b6d1c78304eba30d7cb55ea2903e82f/docs/sdk/README.md)。当前行为以对应版本的实际校验器为准。V2 的提案和任务统一保存在 [V2 方案目录](plan/sillyrealms-v2/README.md)。Skills 负责工作流程，复用这些文档和示例，避免复制另一份协议。

修改教程后检查相对链接和示例命令。修改示例后重新校验最终包，并核对截图是否仍对应真实界面。

## 提交代码

先阅读根目录 [AGENTS.md](AGENTS.md) 与目标目录的约束，保持改动范围集中。新建分支，说明改动解决什么问题，以及用什么证据确认它有效。

常用验证命令：

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm world:check data/initial/worlds/xiaofanguan
pnpm world:check data/initial/worlds/小饭馆.zip
```

运行受影响范围的检查即可；交付说明记录真实结果。创建 PR 时描述问题、变化后的行为、验证结果和剩余限制。

## 使用与素材条件

项目代码、外部素材与贡献作品各自的使用条件，需要以对应的明确声明或授权为准。本页不为外部内容授予新的许可。提交素材时保留其来源与已有授权；尚未明确的许可事项在合入或对外分发前确认。
