# 插件存储二期 · 实现 plugin_data 全链路

已在 `8beb700` 实现，起点为[一期清理已验收](插件存储一期-移除旧链路方案.md)的 SR。目标是让插件设置页与舞台组件通过同一个 `useSRPlugin().data` 读写本插件数据。用专用测试插件验收；行动建议的代码优化和重新发行排在两期之后。[二期任务](插件存储二期-plugin_data任务.md)

## 边界与责任

| 维度 | 判定 | 决策 |
|---|---|---|
| 数据库 | 涉及 | 新增 `plugin_data` 与两项索引。建议二期使用 SRV2 v45，支持新建和从一期 v44 添加空表。 |
| 架构 | 涉及 | 存储归 plugins 域。路由管传输与准入，Service 承接插件领域操作，Repository 私有持有 SQL。 |
| 接口 | 涉及 | 提供按键读取、分组列表、按键保存、删除四个操作，统一接入组件 SDK。 |
| 依赖 | 不涉及 | 使用现有 SQLite、HTTP、组件绑定和 JSON 校验。 |
| 安全 | 涉及 | 宿主绑定插件身份和调用生命周期，所有 SQL 强制限定插件命名空间。 |
| 兼容策略 | 涉及 | 支持一期产生的工作区。重构前的旧数据、接口、插件及世界卡均无适配路径。 |

平台负责基础存储和路由。插件定义 `scope`、`scope_id`、键、值、排序与清理时机。设置和舞台按同一个包 ID 共享数据。Run、会话、世界删除以及插件停用、覆盖都不会触发存储层级联。平台不解释业务 JSON，不提供统计、监控、审计、管理页、清理作业或逐条写入事件。

## 表与索引

| 字段（按建表顺序） | 定义和用途 |
|---|---|
| `id` | SQLite 整数自增主键；HTTP 与 SDK 用十进制字符串传输，避免 64 位整数失真。 |
| `plugin_id` | 非空 TEXT，来自插件路由。 |
| `scope` | 非空、非空串 TEXT，插件自行命名。 |
| `scope_id` | 非空 TEXT，无具体实例时显式传空串。 |
| `key` | 非空、非空串 TEXT，分组内按原文精确匹配。 |
| `value_json` | 非空 TEXT，校验合法 JSON，支持标量、数组、对象及 JSON null。 |
| `sort` | 非空 INTEGER，默认 0，允许有符号安全整数。 |
| `version` | 非空正 INTEGER，初始 1，每次成功保存已有记录递增。 |
| `created_at`、`updated_at` | 两列均为非空 INTEGER，由 Server 写入 Unix 毫秒。覆盖保留创建时间。 |

- 唯一索引 `(plugin_id, scope, scope_id, key)`。同插件同组同键最多一行；同名键可以出现在其他插件或分组。
- 列表索引 `(plugin_id, scope, scope_id, sort, id)`。组内按 `sort ASC, id ASC` 排序，支持稳定翻页。表没有外键、触发器和内容索引。

## 模块、HTTP 与 SDK 契约

链路为插件组件 → `useSRPlugin().data` → Web 宿主桥接 → 插件路由 → PluginService → PluginRepository → `plugin_data`。设置入口支持无会话和仅提供设置界面的插件。会话入口沿用实际会话的访问权和当前舞台插件资格。会话与 Run 的存在性不参与业务分组解释。

公开 HTTP 路径为 `POST /api/v1/plugins/:publisher/:name/data/{get,list,set,delete}`，沿用 SR 的成功与错误封装。下表 HTTP 返回列为封装内的 data。匿名示例插件可使用 `{scope:'settings', scopeId:'', key:'displayMode'}` 作为地址。

| 方法 | SDK 输入 | HTTP 返回 → SDK 结果 |
|---|---|---|
| `data.get` | `{scope, scopeId, key}` | `{item: Row 或 null}` → 行或 null。保存 JSON null 时仍返回完整行。 |
| `data.list` | `{scope, scopeId, limit?, cursor?}` | `{items, nextCursor}` → 同形分页结果，结束时游标为 null。 |
| `data.set` | 地址加 `value`，可选 `sort`、`ifMatch` | `{item: Row}` → 成功提交的行。 |
| `data.delete` | 地址，可选 `ifMatch` | `{}` → void。 |

`Row` 包含 `id, scope, scopeId, key, value, sort, version, createdAt, updatedAt`。建议三个地址字段分别限制在 256 个字符内，列表默认 50 条，最大 100 条。非法字段、JSON、游标返回 400，未登记插件返回 404，版本冲突返回 409。调用方不能覆盖路由插件身份、行 ID、版本和时间戳。

**原子写入。** 无条件 set 以唯一键执行单条 upsert，重复写保留 ID，首次默认 sort 为 0，覆盖时省略 sort 则沿用原值。可选 `ifMatch: {id, version}` 代表“只修改或删除我读到的这条记录”。在同一变更语句中匹配完整地址、ID 与版本，未命中返回冲突，条件 set 不会插入新行。这样即使同名键已删除并重建，旧页面也不能覆盖新记录。无条件删除缺失键仍成功。

**分页。** 游标绑定插件、scope、scopeId 和末项的 `(sort,id)`。查询限定当前路由并取 `limit + 1` 行判断下一页。跨组或格式错误的游标被拒绝。连续翻页反映实时数据，插件调整 sort 时记录可能移到先前页。

**组件绑定。** `component-loader` 已有按模块注入 SDK 的入口。插件模块从该绑定取得调用令牌，宿主用 `ComponentScopes.resolve` 推导包 ID 和生命周期，并生成 URL。桥接消息把内部令牌与业务 `scope` 分开；设置组件及世界引用的插件组件均以提供组件的插件身份调用。世界组件无插件绑定。舞台请求可通过宿主专用上下文传递真实 sessionId，Server 在路由准入时校验，SQL 不使用该值。管理设置请求沿用受信管理来源，支持当前已安装、已停用的插件设置。继续采用现有 HTTP 信任边界，同一 iframe 的执行环境不构成插件间进程隔离。

```ts
const { data } = useSRPlugin()
const address = { scope: 'settings', scopeId: '', key: 'displayMode' }
const saved = await data.set({ ...address, value: 'compact' })
const item = await data.get(address)
const page = await data.list({ scope: 'settings', scopeId: '' })
await data.delete({ ...address, ifMatch: { id: saved.id, version: saved.version } })
```

## 数据库切换、验收与恢复

在空工作区直接创建 v45。在一期 v44 工作区先验证其完整结构，再在同一事务中仅建表、建两项索引、校验目标结构和推进版本。保留一期写入的世界、会话和插件安装信息；中途失败回滚，重开已完成的 v45 不重复建表或清空数据。历史 v36–v43 继续执行一期的拒绝契约。可在停写的临时副本演练升级及恢复，需要回退时用一期程序与升级前的完整 v44 副本配套恢复。

验收需经过真实宿主和 Server：独立测试插件从设置页写，从舞台读、更新和删除，重启后复读持久化数据。验证跨插件同名键、分组作用域、并发首次写、条件竞争、删除重建、JSON null、64 位 ID 及同 sort 分页。验证组件令牌失效、世界直接访问被拒绝、无权会话被拒绝，以及删除 Run 后私有行仍可读。检查纯读写不产生会话事件、内容日志或统计接口。

## 计划文件树

```text
apps/server/
  AGENTS.md、eslint.config.mjs、src/testing/architecture.test.ts    修改，记录私有数据职责与表属主
  src/infrastructure/database/
    schema.ts、workspace.ts、connection.ts、connection.test.ts     修改，v45 建库、准入和升级验证
    migrate-v44.ts                                               新增，仅处理一期基线到二期的加表事务步骤
  src/domains/plugins/
    data.ts                                                      新增，领域地址、条件与记录类型
    routes.ts、service.ts、repository.ts、routes.test.ts           修改，四项操作、SQL 与契约测试
  src/app/mount.ts、src/platform/errors.ts                         修改，挂接入口准入及条件写冲突错误
packages/sr-sdk/src/
  stage-contract.ts、stage/component-api.ts、stage/index.tsx        修改，PluginView.data、方法、类型及 useSRPlugin 导出
apps/web/
  src/frame/component-loader.ts、src/stage-host/commands.ts         修改，绑定 SDK、解析令牌、转发请求
  src/i18n/locales/errors.ts、tests/stage-host.test.mjs             修改，错误翻译、身份和桥接测试
  tests/fixtures/plugin-data.tsx、tests/plugin-data.test.mjs        新增，设置页与舞台测试插件及持久化验证
docs/sdk/{README,02-session}.md、docs/runtime/{server-plugins,server-http,web-runtime,local-development,desktop,android}.md
skills/sr-tavern-migrate/references/component-sdk.md                修改，作者用法、HTTP 契约与版本说明
```

本期完成条件为测试插件通过全链路验证、平台构建和测试通过。发行插件继续按一期清单处理。后续优化行动建议时只需为 `promptTemplate` 选择一个分组地址，并验证恢复默认、保存和命令侧读取。插件版本、代码和重新上架由后续任务决定。游标内部编码、局部命名与测试拆分可在以上公开契约内自主确定。
