# 卡包布局与组件装载

| 路径 | 放置内容 | SR 如何使用 |
|---|---|---|
| `world.json` | 世界定义、作者与发行信息、各内容入口 | ZIP 根直接放该文件。纯文本作品也可单独导入完整的 JSON。 |
| `components/**/*.tsx` | 世界、角色和开局的预览，以及舞台、消息等交互组件 | 在 `data.ui.components` 登记模块 ID 和 `sr-asset://components/…tsx` 路径，在目标入口引用 ID 后才会挂载。 |
| `assets/` | 封面、图像、声音、字体等素材 | 使用大小写一致、未经 URL 编码的包内路径。供 SDK 枚举的素材另在 `data.resources` 分组登记。 |
| 创作目录中的依赖与工作文档 | 浏览器 npm 依赖、锁文件、解析报告与迁移记录 | 打包器构建组件依赖。报告和开发环境留在作品工作目录，安装包只交付运行文件。 |

每个 TSX 默认导出 React 组件。组件间按登记 ID 静态导入，如 `import Panel from './Panel'`。世界组件可静态引用已安装的浏览器 npm 包，打包时编入 ZIP。在独立 frame 中运行，预览或会话宿主按入口提供上下文。源码引用本地资源或组件时交付 ZIP。

[打包器与模块约定](../../../docs/creator/packaging.md) · [组件运行环境](../../../docs/sdk/01-environments.md)
