# 参与 SillyRealms

欢迎提交世界卡、插件、问题反馈和代码改进。

- 分享作品请参考[作者文档](docs/authoring.md)与[发行内容](distribution/README.md)，说明体验入口、版本、所需能力和素材授权。
- [反馈问题](https://github.com/SillyRealms/SillyRealms/issues)时请说明系统、应用版本、复现步骤、预期与实际结果。请先清除密钥、个人存档和观测正文中的敏感内容。
- 代码开发从[仓库根目录](README.md)开始。修改前了解[模块边界](docs/architecture.md)，为行为变化增加回归测试，按[检查命令](README.md)验证。涉及平台构建时另见[原生验收](docs/release/cutover.md)。

## 代码贡献与签署

提交前阅读 [DCO 1.1](https://developercertificate.org/) 和[模块授权范围](LICENSING.md)。使用 `git commit -s` 为自己的每个提交添加 Signed-off-by 行，确认具备提交权。姓名、邮箱及贡献记录会公开。只为自己有权确认的贡献签署。

贡献者保留自己的权利，按目标模块的许可提交原创代码。

- 向核心提交代码时，请在合并请求或提交说明中明确确认“我同意 [SRCL-1.0](LICENSE) 第 2 条，允许项目维护主体按调整后的许可发布我的贡献，并将其用于 SillyRealms 商业版本及云服务。”DCO 签署仅确认提交资格，不能替代这项授权。
- 向 SDK、插件 SDK 和 Contracts 提交代码适用 Apache-2.0。仅对这些包的贡献无需确认 SRCL 条款。
- 作品投稿按作者单独授予的权限处理。

请勿把无权按上述条件授权的实现直接并入核心。引入外部组件请注明来源、版本、许可和改动，保留原声明。作品投稿单独说明作者、素材权利和允许的用途，按[发行内容说明](distribution/README.md)记录。维护者在合并前核对签署行、模块范围及相应的授权确认。
