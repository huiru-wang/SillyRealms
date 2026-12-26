# 第三方与独立作品声明

SillyRealms 的项目许可仅覆盖有权按该许可发布的材料。随附的第三方代码、依赖及作品由原权利人授权。分发时请保留原署名、许可、免责声明与适用的 NOTICE。

## 运行依赖

- Web、服务端与 SDK 使用 React、CodeMirror、Lucide、Pi、QuickJS、Hono、esbuild-wasm 等依赖。构建时从已安装的生产依赖中汇集包名、版本、许可与声明全文，追加到 host/assets/licenses.txt。相同正文合并列出适用包。清单可能包含当前平台未调用的组件。
- Android 的 Node.js 和 libc++ 声明位于应用 assets 内的 NOTICE-node.txt 与 NOTICE-libcxx.txt。另需核对 AndroidX、NDK 和实际交付的原生库。
- 桌面安装包保留 Electron 和 Chromium 的许可、第三方声明。打包后按目标系统复核。Gradle Wrapper、构建工具和测试工具保留各自上游条款，不因位于源码仓库改用 SR 许可。

## 独立发行内容

发行清单与 distribution/rights.json 一起核对。待核实或受限的内容只保留在本地验收流程中。声明本身不授予转载、改编或商用权。内置不代表官方持有全部版权。

- 《小饭馆》署名 s1nked，原卡明确禁止商用。整理与适配不改变原作条款。
- 《教妹妹开车》署名 SR 世界创作组。THREE 与 CANNON 的声明分别位于包内 assets/THREE-LICENSE.txt 和 assets/CANNON-LICENSE.txt。图片、文本和其他脚本单独核实。
- 预装插件以锁定的原始 ZIP 为准。编辑器和图标声明在归档的 licenses/editor-licenses.txt 与 licenses/icon-license.txt。
- 主题和预设按各自来源核查。不得由作者名称推定许可。

以上清单用于追踪已识别材料，不能替代对最终安装包、动态下载内容及对应源码的人工核查。

## 依赖包补充材料

- @earendil-works/pi 的 1.5.0 系列包采用 [上游同版本 MIT 声明](https://github.com/earendil-works/pi/blob/v1.5.0/LICENSE)。pi-schema 的 LICENSES 另含 TypeBox 声明。
- data-uri-to-buffer 4.0.1 的 MIT 声明取自随包 README 的 License 段。
- [proxy-agent-negotiate 1.1.0](https://github.com/TooTallNate/proxy-agents/tree/main/packages/negotiate) 的包清单声明 MIT，作者为 Nathan Rajlich。该版本未附单独许可文件。随包补充作者信息与标准 MIT 条款，不推定其他包的版权年份或归属。
- 仅声明 Apache-2.0 而未附全文的包共享本发行包中的 Apache-2.0 全文。仍应复核上游的署名与独立通知要求。
