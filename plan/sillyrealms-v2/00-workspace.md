# 00　独立 V2 工程与构建验证

[总览](README.md) · [实施任务](00-tasks.md) · [下一阶段](01-foundation.md)

**本阶段只解决工程能否独立存在、构建、运行和调试。** 实施后，将仓库中的 `v2/` 单独复制到一个没有 V1 的目录，使用同一份锁文件完成安装、类型检查、测试、构建和启动。V1 的配置、锁文件、应用和数据保持原样。

本文保留最初的工程引导设计。M1 已将引导程序替换为实际内存演示，M2 和 M3 提供常驻服务与 Web。现行命令见 [V2 启动说明](../../v2/README.md)。

## 一、完成后能做什么

开发者进入 `v2/` 后只需要了解以下入口。第一次生成锁文件和日常复现安装的区别见第四节。

```bash
cd v2
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm start
```

最后一步运行编译出的 Node 入口，输出一行可断言的 JSON，进程正常退出。示例输出如下。

```json
{"app":"@sr/agent-server","stage":"bootstrap","runtime":"node"}
```

此时没有 HTTP 端口、模型、对话、SQLite 或常驻服务。`bootstrap` 只证明编译产物可执行。01 提供真实 Pi 内存示例，06 提供常驻 HTTP 服务，07 提供浏览器入口。不要用常驻空进程、固定回复或伪健康检查伪装业务可用。

| 操作 | 阶段 00 的行为 | 验收观察 |
| --- | --- | --- |
| `pnpm typecheck` | 只做静态检查 | 类型错误返回非零，不生成或更新 dist |
| `pnpm test` | 构建后用 Node 测试运行器启动真实产物 | 断言进程状态、标准输出、错误输出、未创建业务数据 |
| `pnpm build` | 只重建 V2 Server 的产物与 source map | 可以从没有 dist 的状态构建，可重复执行 |
| `pnpm start` | 只执行已构建的入口 | 缺产物则失败，不自动编译、不启动 V1 |
| `pnpm dev` | 构建并运行一次上述入口 | 修改源码后重跑可以观察变化。不引入监听器 |
| `pnpm debug` | 先构建，再以本地 Node Inspector 暂停在入口 | 可在 TypeScript 源码断点观察执行，继续后正常退出 |

## 二、工程边界与选型

### 2.1 目录隔离

同一 Git 仓库保留两套工程。根目录原有 `apps/`、`packages/`、`package.json`、`pnpm-workspace.yaml` 和 `pnpm-lock.yaml` 继续服务 V1。V2 所有工程路径都从自己的工程根解析。禁止代码依赖父工程的文件、依赖解析、编译配置和数据。

```mermaid
flowchart LR
  subgraph Repo[同一 Git 仓库]
    V1[根目录 V1] --> Old[原应用、锁文件与数据]
    V2[v2 独立工程] --> Own[自己的 workspace 与锁文件]
    Own --> Server[apps/agent-server]
    Server --> Dist[本包 dist]
  end
  V2 -->|只带源码、配置、锁文件| Clean[仓库外临时目录]
  Clean --> Check[冻结安装、检查、构建与启动]
```

已核对根工作区当前只枚举现有应用目录和 `packages/*`，无需将 `v2` 加入根 workspace。实施时再用两个目录各自的项目列表验证。根目录的 `pnpm dev` 继续启动 V1。任何指向 V2 的根转发脚本、V1 别名和双写逻辑都不在 00 范围内。

### 2.2 工具链建议

| 选择 | 依据与约束 |
| --- | --- |
| Node.js 22.23.2 作为首个复现环境 | 本机只读检查得到该版本。本地 Pi AI 与 Agent Core 1.5.0 的包清单均声明 Node ≥ 22.19.0。建议 `.node-version` 记录实测版本，engines 先限定 `>=22.19.0 <23`。升级范围另验 |
| pnpm 10.12.1 | 当前可用版本，V2 自己声明 packageManager，独立维护锁文件。允许共享包缓存，禁止依赖 V1 的 node_modules |
| TypeScript 6.0.3，ESM | 采用本机已有编译器版本作为建议起点。V2 自行安装开发依赖，Node 类型选与 Node 22 对应的版本并锁定。不能通过父目录找到工具就算安装成功 |
| node:test 与 Node 子进程 | 本阶段只有启动与边界测试，直接对真实构建结果断言。暂不引入打包器、任务编排器、容器、Web 框架或第二套测试框架 |

上述版本是方案建议，实施时在隔离目录验证。Node、pnpm 与 TypeScript 版本分别记录在对应配置中。版本或原生依赖不满足时先给出错误，不改 V1 工具链来绕过。

## 三、实施文件树

下列文件均为未来新增，路径相对仓库根。无需预先创建空的 apps/web、packages、plugins 或平台目录。

```text
v2/
├── .gitignore                         V2 的依赖、构建、测试、本地数据与凭据排除规则
├── .node-version                      可复现的 Node 版本
├── AGENTS.md                          仅记录 V2 长期工程边界和命令入口
├── README.md                          开发入口、首次安装、调试与目录隔离
├── package.json                       私有 workspace 根及统一命令
├── pnpm-workspace.yaml                仅识别 v2 内的 apps/* 与 packages/*
├── pnpm-lock.yaml                     首次安装由 pnpm 生成，后续冻结复现
├── tsconfig.base.json                 工作区共享编译约束
├── docs/
│   └── README.md                      V2 运行文档索引，指向工程 README
└── apps/
    └── agent-server/
        ├── package.json               @sr/agent-server 的脚本与开发依赖
        ├── tsconfig.json              本包输入、输出与 Node 类型
        ├── src/
        │   └── main.ts                00 最小可执行入口，01 复用，06 接入服务启动
        └── test/
            └── bootstrap.test.mjs     启动构建产物并断言退出行为
```

**修改、删除**　无。V1 工程文件、根 AGENTS.md、旧文档与旧构建命令全部保留。后续阶段按实际功能增加目录。不要在 v2 内再建 Git 仓库。

### 文件职责

- 根包建议名 `@sr/workspace`，应用名 `@sr/agent-server`，均标记 private。内部名称不带 v2，根目录提升时可以继续使用。根包负责把命令转发给实际包，工具依赖在使用它的包内声明。
- `tsconfig.base.json` 建议采用 strict、ES2022、NodeNext 模块与解析、verbatimModuleSyntax、sourceMap、noEmitOnError、forceConsistentCasingInFileNames。应用声明 type=module，显式 rootDir=src、outDir=dist、types=[node]。仅编译 src。测试文件直接用 Node 执行。
- `src/main.ts` 只验证 ESM 入口与进程退出行为。不提前定义 Agent、请求类型、路由、Server 框架或空数据库。测试从模块位置定位 dist，使用 process.execPath 和参数数组启动，有超时上限。捕获退出码、信号、stdout 与 stderr。
- `.gitignore` 至少覆盖 node_modules、dist、coverage、*.tsbuildinfo、.local、环境文件与密钥，保留明确的示例文件。不得忽略 pnpm-lock.yaml。日志不打印环境变量值或凭据。

## 四、安装、工作区与命令契约

### 4.1 创建与复现要分开

实施者第一次创建清单后，在 `v2/` 内运行一次 `pnpm install` 生成新锁。检查锁文件 importers 只有根包与 apps/agent-server，检查 Git 差异确认 V1 锁文件和配置未改，再纳入版本管理。禁止复制或剪裁 V1 锁文件。后续首次检出、独立验证和自动化均使用 `pnpm install --frozen-lockfile`。

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

00 只应发现一个应用，允许根项目同时出现在列表中。后续内部包按需显式声明 `workspace:*`。禁止用 `file:../../..`、link、根路径别名或脚本借用 V1 依赖。

### 4.2 统一命令的具体映射

以下是实现参考。根包只转发，00 不需要部署脚本或进程管理器。

```json
{
  "name": "@sr/workspace",
  "private": true,
  "packageManager": "pnpm@10.12.1",
  "engines": { "node": ">=22.19.0 <23" },
  "scripts": {
    "typecheck": "pnpm --dir apps/agent-server run typecheck",
    "test": "pnpm --dir apps/agent-server run test",
    "build": "pnpm --dir apps/agent-server run build",
    "start": "pnpm --dir apps/agent-server run start",
    "dev": "pnpm --dir apps/agent-server run dev",
    "debug": "pnpm --dir apps/agent-server run debug"
  }
}
```

应用包的 scripts 建议如下。将清理范围限制在该应用自己的 dist，不接受外部路径。类型检查不清理产物，构建失败阻止 dev、debug 与 test 继续使用过期文件。

```json
{
  "typecheck": "tsc -p tsconfig.json --noEmit",
  "build": "node -e \"require('node:fs').rmSync('dist',{recursive:true,force:true})\" && tsc -p tsconfig.json",
  "start": "node --enable-source-maps dist/main.js",
  "dev": "pnpm run build && pnpm run start",
  "debug": "pnpm run build && node --enable-source-maps --inspect-brk=127.0.0.1:9321 dist/main.js",
  "test": "pnpm run build && node --test test/bootstrap.test.mjs"
}
```

### 4.3 编译与测试边界

应用的 `tsconfig.json` 只继承 V2 的共享配置，路径按应用包定位。共享配置不声明其他包的 rootDir、outDir 或依赖别名。建议应用层配置如下。

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "./src",
    "outDir": "./dist",
    "types": ["node"]
  },
  "include": ["src/**/*.ts"]
}
```

测试在独立临时工作目录启动绝对路径的 dist/main.js，避免入口只能在特定 cwd 工作。断言 stdout 去掉末尾换行后只有一条 JSON 记录，检查字段、退出码和目录内容。测试程序直接启动 Node，不将 pnpm 本身的脚本提示当作应用输出。没有调试器时使用普通启动测试，调试检查另行记录。

### 4.4 如何调试

1. 在 v2/apps/agent-server/src/main.ts 的输出语句设置断点。
2. 从 v2 执行 `pnpm debug`。默认仅监听本地回环地址，建议调试端口 9321。通过 IDE 的 Node Attach 或浏览器调试工具连接，确认目标脚本属于本次 V2 构建。
3. 继续到源码断点，检查入口变量及解析出的模块位置。再次继续，进程应按正常路径退出。调试端口冲突时关闭本次调试进程并换用空闲端口，不能终止占用端口的其他程序。
4. 故意在临时副本制造类型错误，验证失败时不启动旧构建结果。修复后重新构建，确认断点仍映射到源码。

## 五、V1 和 V2 如何同时工作

| 边界 | 00 落实 | 后续阶段沿用 |
| --- | --- | --- |
| 进程与端口 | 普通运行不监听端口，只有 debug 打开本机调试端口 | 06 建议 Server 5321，07 建议 Web 5273。允许显式配置，冲突时提示，不结束其他进程 |
| 本地数据 | 不创建数据目录，也不读取根目录已有的 data、dataV2、db.lock、环境文件或凭据 | 02 默认开发数据建议放在 `v2/.local/data/`，以 V2 工程根定位。测试每次使用独立临时目录。正式数据位置由部署配置明确指定 |
| 环境配置 | 不加载 V1 的配置模块与 dotenv 文件。避免读用继承环境中的 V1 数据路径和端口变量 | V2 显式配置集中解析，数据目录、端口分别验证。移到根后先确认实际数据路径，禁止回落到旧库 |
| 构建输出 | 应用只写自己的 dist | 包与应用各有独立产物。07 的开发启动只管理当前命令启动的子进程 |
| 文档与协作 | V2 工程说明跟随工程，阶段计划留在仓库 plan/ 下 | 最终替换前演练文档相对链接、脚本路径和全新安装。独立包不得在运行时读取 plan/ |

V1 可以正常开发，V2 的安装与启动不需要它在线。00 不为 V1 启停任何服务。已在运行的 V1 进程可以作为并行检查对象，验证执行 V2 命令后仍可使用。V1 本身存在的问题独立记录，不借机修改。

## 六、可重复验收

### 6.1 目录内检查

在仓库根记录原工作区成员、锁文件摘要以及现有未提交改动。进入 V2 后执行以下命令，核对 V2 只解析自己的应用。回到仓库根复查 V1 工作区列表及原文件摘要。已有用户改动要和操作前对照，不能用清空工作区取得“干净”的结果。

```bash
cd v2
node --version
pnpm --version
pnpm list -r --depth -1
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm start
pnpm dev
```

### 6.2 脱离父工程的检查

仅在实施后执行。示例适用于本地 macOS 或类 Unix 环境。从仓库根运行，复制明确的源码和配置白名单到新建的临时目录。不得复制任何 node_modules、dist、.local、凭据或 V1 文件。建议选择不含上级 node_modules 的目录，清除外部 NODE_PATH 注入。

```bash
set -eu
target="$(mktemp -d)"
printf 'Checking %s\n' "$target"
mkdir -p "$target/apps/agent-server"
cp v2/package.json v2/pnpm-workspace.yaml v2/pnpm-lock.yaml v2/tsconfig.base.json "$target/"
cp v2/apps/agent-server/package.json v2/apps/agent-server/tsconfig.json "$target/apps/agent-server/"
cp -R v2/apps/agent-server/src v2/apps/agent-server/test "$target/apps/agent-server/"
(
  cd "$target"
  unset NODE_PATH
  pnpm install --frozen-lockfile
  pnpm typecheck
  pnpm test
  pnpm build
  pnpm start
)
```

此检查允许下载锁定依赖或使用包缓存，不要求离线安装。检查实际解析的编译器来自临时工作区。还需在 V2 目录内检查不含跨工程引用。00 的白名单只验证初始工程，06 将它扩展为可持续执行的独立 Agent 验收。

### 6.3 验收矩阵

| ID | 场景 | 通过条件 |
| --- | --- | --- |
| B01 | 工具链和成员 | 记录 Node 与 pnpm 版本。V2 只识别自己的应用，V1 成员列表与原状一致 |
| B02 | 冻结安装 | 从没有依赖目录的副本安装成功，锁文件无漂移。仅在临时副本改动依赖声明后冻结安装必须失败 |
| B03 | 构建与启动 | 首次无 dist 时直接 start 失败。构建后主入口和 source map 存在，连续两次构建与 start 均成功，输出一致 |
| B04 | 测试确实执行产物 | 子进程退出码为 0，无意外 stderr，输出可解析且符合第一节。临时副本改变标识后测试必须失败 |
| B05 | 调试 | 使用本地 Inspector 命中 TypeScript 断点。临时类型错误阻止继续启动。退出后无残留监听 |
| B06 | 父目录隔离 | 第 6.2 节全链路通过，无 V1 包、源码、配置或父级 node_modules 依赖 |
| B07 | 数据与工程隔离 | 不生成数据库或业务文件，不修改 V1 配置、锁文件、数据与运行进程。Git 变化仅来自计划内的新工程文件 |
| B08 | 可交接 | README 覆盖首次安装、日常命令、调试、预期输出及失败定位。可从任意父目录运行同一副本，无需先启动 V1 |

### 6.4 每阶段如何复用工程检查

| 检查点 | 需要重新验证的边界 |
| --- | --- |
| 01 引入 Pi | 只安装 V2 的依赖可运行真实循环，测试不从 V1 引入同名包。开发与调试入口都可达到第一次模型调用 |
| 02 引入持久化 | 从工程根和应用目录分别启动，明确指定同一测试数据根时读取同一库。切换 cwd 不能静默创建第二个库 |
| 06 新增 protocol | 冻结安装包含通用协议，独立入口没有 Web、World 或客户端 SDK 的直接或间接导入 |
| 07、11、12 增加应用与包 | 根命令覆盖新增成员，空目录和缺失命令不能被误报为测试通过。产物按依赖顺序生成，任一必要子进程失败，根命令返回失败 |
| 13 提升目录演练 | 在临时副本去掉 v2 这个父目录名，重复 B03、B05、B06。开发目录没有被当作 API、数据库路径或包名的一部分 |

证据保留在本次验收报告。先记下 V1 工作区成员、配置文件内容摘要和已有未提交路径，再执行 V2 构建，最后比较相同集合。忽略已有运行进程产生的无关日志时注明原因。禁止把清空原目录当作准备步骤。

## 七、故障、恢复与后续阶段

| 现象 | 处理方式 |
| --- | --- |
| 安装写到父工程或解析到 V1 | 立即停止。保留前后摘要、受影响文件差异和命令。核对目录、成员与锁文件，不能整库重置或直接覆盖已有用户改动 |
| 本机能运行，复制后失败 | 先查未声明依赖、继承的 tsconfig、跨目录导入、符号链接和当前工作目录假设。补齐 V2 自身声明，复跑隔离验收 |
| 能启动但断点不命中 | 核对构建时间、source map、连接端口与目标模块路径。禁止改用 V1 的调试启动器 |
| 需要撤销 00 | 停止本次进程，仅处理此次新增且核实无用户数据的工程文件或临时副本。无数据库回滚、无旧数据迁移、无发布动作 |

**交接 01**　保持工作区、统一命令与隔离测试。首次引入 Pi 时只改 V2 的应用依赖和锁文件。`pnpm demo:memory` 增加实际 Agent 示例。00 的固定输出测试随入口演进改为验证真实的进程行为，继续保留入口可构建、可调试、能退出、无隐式 V1 依赖的断言。禁止把 bootstrap 文本当作后续 Agent 验收。

**可自主决定**　测试文件拆分、诊断措辞与临时路径可在不改变验收语义时调整。工程隔离方式、工具链大版本、额外运行依赖、数据位置和启动命令语义改变时重新评审。00 不决定 Web 框架、SDK 发布策略、生产环境与发布方式。

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 不涉及 | 涉及，独立工作区 | 涉及，工程命令，无 HTTP | 涉及，Node、pnpm、TypeScript、Node 类型 | 涉及，数据隔离与本地调试 | 不涉及 V1 兼容或迁移 |
