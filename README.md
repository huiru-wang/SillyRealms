# SillyRealms

社区版永久免费，支持自选模型和本地存档。核心源码采用 [SillyRealms Community License 1.0](LICENSE)（SRCL-1.0）。可以用 SR 开发和销售独立游戏及应用。将 SR 或其修改版作为通用软件平台商业发行或运营，须事先取得书面授权。

SDK、插件 SDK 和 Contracts 采用 Apache-2.0。作品与素材另行授权。分发前请核对[授权范围](LICENSING.md)和[第三方声明](THIRD-PARTY-NOTICES.md)。当前发行输入含待核实和受限内容，请勿直接对外发布整包或完整源码快照。

[社区承诺](docs/community-promise.md) · [创作者权益](docs/creator-rights.md) · [许可问答](docs/licensing-faq.md) · [品牌使用](TRADEMARK.md)

用 Node 22.23.2 和 pnpm 10.12.1，在仓库根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 <http://127.0.0.1:45862>。另一个端口 45863 专供舞台。首次启动安装发行内容，进入模型管理添加文本模型即可开始对话。已构建时用 `pnpm start`。停止用 Ctrl+C。

`pnpm dev` 显示构建进度、警告摘要和启动结果。只构建用 `pnpm build`。三条命令都可追加 `--verbose` 查看详细日志，例如 `pnpm dev --verbose`。CI 和重定向输出使用静态纯文本。

Web 默认数据目录为 `~/.sillyrealms/data/`，可用 `SR_DATA_ROOT` 指定其他绝对路径。首次启动不会自动迁移旧目录。Web 入口面向本机单用户，持久化密钥使用 macOS 钥匙串。数据库版本要求与重置步骤见[存储与身份](docs/release/cutover.md#存储与身份)。

- [玩家流程](docs/product.md) · [维护与模块边界](docs/architecture.md) · [插件与世界卡](docs/authoring.md)
- [验证矩阵](docs/release/matrix.md) · [限制](docs/release/limitations.md) · [构建与交付](docs/release/cutover.md) · [恢复](docs/recovery.md)
- [参与项目](CONTRIBUTING.md) · [测试索引](tests/scenarios.md) · [发行内容来源](distribution/README.md)

完整本地检查按顺序运行。页面用例需要本机 Chrome 或 Playwright Chromium。验收前先关闭占用测试端口的 SillyRealms 实例。

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm smoke
pnpm test:stage
pnpm test:product
pnpm test:release
```

架构检查报告源文件、行、违规目标和规则。smoke 使用临时 SQLite。test:release 在临时数据根启动真实 Web 进程并模拟故障，校验产物后输出 dist/release/inventory.json。原生验证另见交付说明。
