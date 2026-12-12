# Pi 图像模型接入与 TTS 模型目录聚合方案

## 交付范围

本期让项目新增的图像模型进入服务端 Pi registry，公开一个模型域内部可调用的 TTS 列表出口，并让前端通过现有 API 一次取得完整配置目录。保存配置时，服务端按模型实际用途写入标签。聊天继续由已有 Agent 使用。图像接入通过 Pi 直接调用验收。语音合成的运行接口属于后续阶段。

| 模型 | 定义与发现 | 执行入口 |
| --- | --- | --- |
| 聊天 | Pi Provider，Pi 的 `getModels()` 和项目目录均可查 | 既有 Agent 使用同一个 registry 的 `streamSimple` |
| 图像 | Pi Provider 的 `ImageModel`，用 `getModelOfType('image', providerId, modelId)` 精确查找 | 直接调用 `registry.generateImages()`，得到标准 `AssistantImages` |
| TTS | 模型域的 `listTtsModels()`，由服务端聚合进项目目录 | 后续专用 capability 按已保存的模型配置选择语音适配器 |

首批生产服务商和模型 ID 尚未指定。实施时以明确选定的供应商清单填写定义；历史上移除的模型数量不作为验收目标。

```mermaid
flowchart LR
    P["Pi 内置和项目 Provider"] --> R["Pi registry"]
    R -->|"getAllModels"| C["ModelCatalog"]
    T["listTtsModels()"] --> C
    C -->|"GET /api/v1/providers/models"| W["前端模型配置"]
    W -->|"提交连接名、模型标识和密钥"| S["创建或更新配置"]
    C -->|"解析 taskTags"| S
    S --> D["配置 ID、模型标识、标签、凭据引用"]
    R -->|"streamSimple"| A["聊天 Agent"]
    R -->|"generateImages"| I["图像调用方"]
    D -.-> F["后续 TTS capability"]
    F -.-> V["按 providerId / modelId 调用语音适配器"]
```

## 注册与目录

**Pi 图像注册。** 在 `apps/server/src/domains/models/providers/pi/` 定义项目 Provider，由工厂在 `builtinModels()` 创建的实例上注册，组合根继续允许测试注入独立 registry。对已内置的模型和协议直接复用；新增协议用 `createProvider({ ..., models, images })` 将 `ImageModel.api` 映射到对应的 `generateImages` 实现。适配器负责组装上游请求、传播密钥和取消信号、解析供应商结果，返回 `output` 中的图片块及 `stopReason`。验收既检查正常完成，也检查至少有一个 MIME 类型和数据有效的图片块。项目生图协议差异收在该 provider 内。Pi 的 `setProvider` 会整体替换同 ID 提供方。注册新 provider 时检查冲突；如需共用某个 Pi 内置 provider ID，须保留其现有模型与分发能力再追加，或采用独立稳定的 provider ID。

**TTS 列表出口。** 在 `domains/models/providers/tts/` 按服务商声明静态目录，经 `listTtsModels()` 返回只读条目。每条包含 `providerId`、`providerName`、`modelId`、`name`、`api`（稳定协议标识）。TTS 目录统一投影为 `input: ['text']`、`taskTags: ['text-to-speech']`。列目录无需 API Key，也不会加载语音 SDK 或调用上游。此出口是服务端函数，前端继续只访问统一的 HTTP 路由。

**聚合规则。** 扩展 `domains/models/catalog.ts`，让列表投影和 `resolveTaskTags` 共用同一归并逻辑。保留 Pi 按实例查询的行为，读取时以当前 Pi 目录为准，避免初始化缓存遗漏动态更新。列表只遍历一次每个来源；单条查找可限定到对应 provider。键使用 `(providerId, modelId)`，与现有配置记录和前端选择值一致。

- 同一 provider 只展示一组，保留 Pi 已有显示名和顺序，按 TTS 声明顺序追加新条目和纯 TTS 分组。使用相同 provider ID 的声明应指向同一服务和凭据体系。
- 一个上游模型确实同时支持多种操作时，只展示一行，各操作贡献的标签取并集，按 `modelTaskTags` 固定顺序去重。同一行保留聊天元数据优先的现有规则，其次沿用 Pi 图像等条目的展示元数据。实际执行按操作类型和模型身份查找实现，不能用展示行的单一 `api` 字段分发多种操作。
- TTS 来源内重复声明同一键视为配置错误。跨来源相同键须核实为同一上游模型才合并；实际不同的服务或模型应修正注册标识。Pi 自身的 chat/image 同 ID 行为继续保留。
- `GET /api/v1/providers/models` 沿用 `data.items → provider.models[]` 响应结构，在每个公开模型上增加只读 `taskTags`。已列出的 Pi 分类器等条目沿用当前投影与能力规则。公开条目仅包含可展示的元数据。

## 标签、保存和选择器

| 模型能力 | 服务端写入的标签 |
| --- | --- |
| 文本聊天 | `text-generation`；支持读图时再加 `image-text-to-text` |
| 纯文本提示可生图 | `text-to-image` |
| 参考图加文本可生图 | `image-text-to-image`；可省略参考图时同时加 `text-to-image` |
| 文本转语音 | `text-to-speech` |

对新增图像模型，在对应 provider 旁声明经协议确认的两种生图用途。Pi 的 `input: ['text', 'image']` 只说明可接受哪些输入，无法判断参考图是否必填。合并用途时复用现有内置模型推导规则，避免把支持读图的聊天模型标为生图。

1. 前端沿用 `GET /api/v1/providers/models`，在添加、编辑草稿中展示目录返回的用途标签。保存仍提交 `name/providerId/modelId/apiKey`；已保存列表和详情继续使用配置记录的标签。
2. 创建及切换模型时，用服务端目录重新解析标签，按现有逻辑持久化到 `task_tags_json`。同一配置从聊天改成纯 TTS，标签整体替换为 `['text-to-speech']`。拒绝客户端写标签或选择未知新模型。沿用既有换服务商须提供新密钥、下架模型仅改名或密钥可保留原标签等行为。
3. `text-to-speech` 已在存储枚举内，SQLite 已支持标签数组，预计无需迁移。解除 `modelTaskSchema` 的 TTS 查询排除，让 `GET /api/v1/api-model-configs?task=text-to-speech` 返回已保存的语音配置，供后续语音选择器使用。历史配置保留原记录；旧标签供检索，运行时再确认当前模型可执行。
4. 会话模型、默认模型和 Agent 继续沿用文本能力检查。纯图像与纯 TTS 配置不进入文本选项；历史空标签记录维持原有兼容路径。现有连接测试只实现聊天探测，前端按文本能力控制入口，服务端同样先校验能力；多用途模型有聊天能力时可测聊天。图像接入用 Pi 层验证，TTS 目录登记只代表可以选择和保存。

## 模型配置页签

配置页默认展示「模型详情」，将只读能力标为「模型规格」；「模型参数」页签读取所选连接的参数规格与覆盖值。Pi 聊天复用协议规则，图像字段由对应 Provider 声明和消费。TTS 在仅目录阶段展示空态。参数值按连接保存，涉及独立的数据库迁移；上文目录聚合本身仍可沿用现有存储。参数 API、执行链路、文件树与验收见 [模型连接参数技术方案](./模型连接参数技术方案.md)。

## 后续 TTS capability 契约草案

建议在需要实际合成时增加 `POST /api/v1/capabilities/tts`。以下是未来接口约定，本期不挂载路由。

| 项目 | 约定 |
| --- | --- |
| 选择模型 | 调用方显式传 `modelConfigId`、`text`，可选 `voiceId`。若从舞台或插件发起，沿用现有 capability 的 `sessionId`、`binding` 和会话访问校验 |
| 服务端分发 | 读取已保存配置，严格校验 `text-to-speech` 标签，再按 `providerId/modelId` 查当前 TTS 实现，并从 `credentialRef` 读取该配置的密钥。空标签、已下架或仅有目录声明的模型均不发起合成 |
| 响应 | 首版建议成功返回音频二进制和实际 `Content-Type`。供应商返回 URL、Base64 或音频流的差异由其适配器处理。错误沿用项目错误响应，断连、服务关闭及超时信号传递给上游 |
| 所属目录 | `domains/capabilities/tts.ts` 编排访问、配置与执行；语音供应商协议实现放在 `domains/models/providers/tts/`，由组合根注入。聊天 Agent 不参与 |

## 本期计划文件树

```text
apps/server/
└── src/
    ├── app/usecases.ts                            修改，装配 Pi 实例和 TTS 列表出口
    ├── domains/models/
    │   ├── providers/pi/index.ts                 新增，构造内置和项目共享的 Pi registry
    │   ├── providers/pi/<provider-id>.ts         新增，图像模型、执行协议和生图用途声明
    │   ├── providers/pi/<provider-id>.test.ts    新增，验证 Pi 直接分发、图片输出及错误或取消
    │   ├── providers/tts/index.ts                新增，导出 listTtsModels()
    │   ├── providers/tts/<provider-id>.ts        新增，选定服务商的 TTS 模型清单
    │   ├── index.ts                              修改，显式导出组合根所需入口
    │   ├── catalog.ts                            修改，聚合目录、解析标签并保留 chat 查询
    │   ├── catalog.test.ts                       新增，覆盖同服务商、多用途和冲突
    │   ├── operations/test-model.ts              修改，聊天探测前校验配置能力
    │   └── routes.test.ts                        修改，验证目录、创建更新、筛选和文本边界
    └── shared/model-task-tags.ts                 修改，开放 TTS 任务过滤
apps/web/
├── src/features/models/types.ts                   修改，声明目录模型的只读用途标签
├── src/features/models/ModelsPage.tsx             修改，草稿显示用途，按能力显示连接测试
└── tests/models.test.mjs                          修改，覆盖统一目录与非聊天模型的操作入口
docs/
├── runtime/server-http.md                         修改，记录聚合响应、只读标签与查询契约
└── creator/presets-and-models.md                  修改，解释三类模型的配置及可用操作
```

现有配置写入用例通过 `catalog.resolveTaskTags` 获取标签，仓储及前端提交结构可直接复用。删除文件为零。现有 AGENTS.md 已覆盖领域归属和组合根装配原则。具体任务与验收见 [实施任务清单](./Pi原生模型适配任务.md)。
