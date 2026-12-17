# SillyRealms V2

M1–M3 提供通用 Agent 控制台与可独立启动的 Agent Server。使用 Node 22.23.2、pnpm 10.12.1，在本目录执行命令。无需启动其他工程。

## 第一次使用

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [Web 控制台](http://127.0.0.1:5273)，点「体验本地演示」，先发送「看看菜单」，再问「两份多少钱？」。本地演示只使用固定响应，执行真实的 Pi Agent 循环和查询工具。两轮共 375 Token，均为测试计数。输入「查询列车行程」会连续查询两次。生成时可以停止、刷新或切换对话。

也可以从空库自行建配置。进入「模型配置」，输入名称，选择模型及匹配的服务端凭据，保存。再到「Agent 管理」编辑节点和工具。新建对话后明确选定两项，或分别将其设为默认。选择「运行测试」会执行未保存的定义，独立记录费用和工具副作用。查看「运行记录」可回查临时执行、失败、取消与历史分支。

## 连接外部模型

首版提供本地演示，以及一个由服务端登记的 OpenAI Chat Completions 兼容端点。向启动 Server 的进程提供下列环境变量，修改后重启。不会自动读取父工程的环境文件。

| 变量 | 用途 |
| --- | --- |
| SR_V2_MODEL | 服务商给出的模型 ID。省略时只提供演示 |
| SR_V2_API_KEY | 由服务端进程读取。页面只显示 server-openai 引用与配置状态 |
| SR_V2_BASE_URL | 默认 https://api.openai.com/v1。其他兼容端点需指定其 API 根地址，明文 HTTP 仅用于本机回环 |
| SR_V2_WINDOW、SR_V2_OUTPUT | 按服务商能力设置上下文窗口和输出上限。缺省为 8192、2048 |
| SR_V2_REASONING | 端点支持推理等级时显式设为 1。未开启时只允许 off |

在 Web 创建对应的模型配置，设置温度、思考等级和最大输出。只有实际运行才会访问模型。真实调用可能收费。默认不推断外部模型价格。未提供可靠计价依据时仅显示已知用量，不能把估价零当作免费。

## 开发与运行

| 命令 | 效果 |
| --- | --- |
| pnpm dev | 一起启动 Server 和 Vite。等待对应 Server 进程就绪后再启动 Web。Web 支持热重载，修改服务端源码后重启 |
| pnpm dev:server | 只启动本地 HTTP 和 SSE，默认为 127.0.0.1:5321 |
| pnpm dev:web | 只启动 Web，默认将请求代理到本机 Server |
| pnpm debug | 构建 Server 后暂停在入口。在 IDE 连接 127.0.0.1:9321，按源码映射调试 |
| pnpm demo:memory、pnpm demo:storage | 分别运行内存与 SQLite 的三次连续调用。后者重开示例库确认历史 |
| pnpm dev:agent | 交互式本地示例，打印实际进度、工具和结算事件。Ctrl+D 结束 |
| pnpm typecheck、pnpm test | 静态检查与服务端测试。测试仅用本地模型流或回环协议服务 |
| pnpm verify:core | 临时目录白名单复制，移除 Web 后独立安装、构建和回归 |
| pnpm test:e2e | 仅此命令启动自动化测试浏览器，需要已安装 Chrome。使用独立临时库、空闲端口和无密钥测试环境 |
| pnpm build && pnpm start | 启动正式产物，由同一端口提供 Web 和 API，打开 http://127.0.0.1:5321 |

可用 SR_V2_PORT 和 SR_V2_WEB_PORT 修改服务端和开发页面端口。默认数据库在本工程的 `.local/data/agent.sqlite`，示例库为 `.local/demo.sqlite`。SR_V2_DATA 可指定单独目录，建议用绝对路径。SR_V2_DEMO=1 可显式初始化菜单助手和本地模型配置。多个实例必须使用不同数据目录和端口。备份前完整停机，保留整个数据目录。切勿将现有业务库指向本服务。

仅用于本机开发。此版本没有身份认证或授权，不对公网开放。运行快照含输入与模型回复，请保护本机数据。此工程不含世界卡、Session、Stage 或插件。

[架构与契约](docs/README.md) · [验证范围与限制](docs/acceptance.md)
