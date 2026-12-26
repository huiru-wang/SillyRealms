# 本地候选内容

在工作区执行 pnpm build。只读本目录 manifest.json 选中的来源。作品源码的 .txt 包装在打包时移除。ZIP 内路径排序并固定时间。dist/contents.json 记录文件与包摘要，重新构建会清空本目录的 dist。

| 输入 | 来源与适配 |
|---|---|
| inn | 《小饭馆》1.2.0，原卡 ID，新增经营账本与轮次结算。旧档不兼容，需新建存档。见[账本说明](../docs/product.md#小饭馆账本) |
| driving | 《教妹妹开车》1.2.0，练车浮层复用平台输入和听写，保留两个开局。保留 assets 中 THREE 与 CANNON 许可 |
| agents | 标准叙事 narrative 三节点，保存发行原件用于恢复 |
| interface-themes、cream | neutral-gray、warm-white 与 cream-wild-pixel-classic，保留包元数据 |

## 插件来源

世界由宿主注册。`plugins` 仅用于内置 ZIP。`preinstalledPlugins` 列出首次预装的 GitHub 插件，原始归档保存在 `sources/preinstalled/`。普通构建只核验本地输入，不联网或读取相邻仓库。安装与卸载规则见[插件管理](../docs/runtime/plugins.md#安装与更新)。

在主项目根目录先运行 `pnpm build`，再用 `node distribution/prepare-preinstalled.mjs owner/repository` 添加或更新单个预装项。该命令联网读取最新正式 Release，解析标签对应的提交，核对清单和源代码快照。核对变动的仓库身份、版本、提交、摘要和再发行许可后，将清单与 ZIP 一起交付。移除预装项时同步移除其发行输入。

更新发行输入后，在主项目根目录运行 `pnpm build`、`pnpm test:stage` 和 `pnpm test:release`，核对清单、发行 ZIP 和 `dist/contents.json`。

以上来源用于本地开发验收。仓内内容未明确授予的再发行权需在对外分发前单独核对。没有加入 VN、手机、记忆或其他测试包。

## 再发行授权

[授权记录](rights.json)按清单引用的相对来源路径登记，目录从 `distribution/sources/` 起算。每一项必须说明署名或来源、授权依据及范围。请勿提交私人合同或联系方式。

| status | 含义 |
| --- | --- |
| pending | 需要核实来源、许可或随包分发范围 |
| restricted | 已知存在限制，现有依据不足以覆盖计划的公开分发 |
| cleared | 已核准该版本随社区版公开分发。evidence 指明可复核的授权依据，sha256 固定已审内容 |

运行 `pnpm license:check` 获取当前摘要。单文件取原始字节的 SHA-256。目录按路径排序，依次将相对路径、零字节、文件 SHA-256 小写十六进制和换行送入 SHA-256。源文件变动后需重新核实，不能只刷新摘要。归档另按发行清单核对版本、提交及文件哈希。

公开前须获得覆盖相关用途的授权，或将未核准内容及其源文件移出公开发行范围，调整清单和相关验收。避免在公开源码快照中遗留无权分发的材料。社区版发行核准不自动涵盖会员运营、二创或模型训练。
