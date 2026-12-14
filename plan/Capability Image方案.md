# Capability Image · 会话组件生图

待实施，按工作区提交 `5009328` 核对。世界组件或已启用的插件可以请求一批图片，马上显示其中任意一张，并把返回的路径用于下一次生图。实施顺序见[任务清单](Capability%20Image任务.md)。

## 当前能力和缺口

- 模型域已经按配置 ID 取得型号、凭据和项目代理。`prepare('image')` 负责校验并解析参考图，`generateImages` 通过 Pi 返回有序图片字节和可选文本。项目型号检查专属选项，其他 Pi 型号拒绝未声明的额外选项及 mask。[模型实现](../apps/server/src/domains/models/operations/media.ts)
- 舞台已有模型筛选、组件 scope、取消与超时传递。Capability 路由目前提供 agent 和 tts。资源服务能按世界或插件读取参考文件、发布单个文件。单个文件的原子替换无法保证多张图同时可见。[舞台 SDK](../packages/sr-sdk/src/stage/capabilities.ts) · [能力路由](../apps/server/src/domains/capabilities/routes.ts) · [资源服务](../apps/server/src/module/assets/service.ts)
- 这次补齐图像调用契约、组件到服务端的桥接和一次调用的整批发布。TTS、文本 Agent、平台资源读写及叙事结算沿用已交付入口。

## 作者接口与结果

沿用前案的公开命名 `useSRCapabilities().generateImage(input, controls?)`。通过 `models.list({task})` 选择配置，文生图用 `text-to-image`，带图输入用 `image-text-to-image`。图像参数以型号约定为准，目前参数发现接口只描述 TTS。

~~~ts
type ImageInput = {
  modelConfigId: string;
  prompt?: string;
  references?: {role: 'source' | 'reference' | 'mask'; assetPath: string}[];
  options?: Record<string, Json>;
  providerOptions?: Record<string, Json>;
  directory?: string;
};
type ImageResult = {
  invocationId: string;
  model: {modelConfigId: string; providerId: string; modelId: string};
  result: {images: string[]; text?: string};
};
~~~

`controls` 支持 `signal` 和 `timeoutMs`。每次调用使用自己的 Promise 与 invocationId。宿主调用 `POST /api/v1/capabilities/image`，从有效组件 scope 注入 sessionId 和 binding。路由沿用会话访问检查、严格字段校验和标准响应信封。组件不能指定写入属主。世界输出路径为 `sr-asset://assets/<directory>/<invocationId>/1.png`，插件输出为 `sr-asset://plugins/<packageId>/<directory>/<invocationId>/1.png`，directory 默认为 generated。扩展名取决于实际校验后的 MIME，数组顺序与供应商输出一致。组件使用现有 useSRAssetUrl 展示资源。

## 执行与提交

1. 在准入阶段解析组件归属、捕获世界版本或插件实例，验证目标相对目录及最终路径。合并请求取消、组件卸载、超时和服务关闭信号。每次请求都独立，客户端断线后重新连接不自动重发付费调用。
2. 至少有非空提示词或参考图。沿用前案产品限额，提示词最多 8,000 字符，参考和输出各最多 4 图，每文件 10 MiB，每批输入、输出各 32 MiB，默认 120 秒、上限 180 秒。模型域另有较宽的通用保护和各型号约束，两者均须满足。以实际读取字节数计量，越限取消流。对外只接受平台资源路径，按顺序把 assetPath 映射到模型域已有的 `asset:{kind:'worldAsset',uri:assetPath}`，用 openReference 解析。内部历史类型名不改变路径允许的实际归属。
3. 由模型域 prepare 完成所有可提前执行的校验。检查绑定仍有效后发布 created，执行 generateImages。原样传递 source、reference、mask 的顺序及合法选项。检查输出张数、大小、图像 MIME 与文件签名，保留模型返回的 text。遇到音频、空批次或坏图按整批失败处理。
4. 在资源属主所在卷的非公开 staging 中建一次调用的目录，按顺序写入全部文件。由 worlds / plugins 各自沿用目录名解析、路径防护及属主生命周期检查。提交前再次检查取消、世界修订或插件实例、目标路径和目录冲突，在属主保护范围内将整目录一次 rename 到全新目标。提交点前异常清理本次暂存，读者始终看不到半批；提交点后断线保留已发布结果。启动清理只处理可确认废弃的私有暂存。世界导出、整包覆盖和插件运行时媒体的生命周期与现有资源一致。
5. 会话事件名使用 `world.image.<phase>` 或 `<packageId>.image.<phase>`。载荷含 sessionId、invocationId、ownerKind、ownerId、componentId、单次递增 seq 和 timestamp。正常顺序为 created → persisted（assets）→ completed（result），HTTP.result 与 completed.result 相同。准入拒绝没有 created；已受理且提交前失败只有一个 stopped，携带标准 code 和取消、超时、供应商、无效输出、绑定或存储原因。会话内可并发生图，历史消息的展示由组件在点击时捕获的 runId 关联。生图事件不会推进主叙事。

## 实施边界

| 项目 | 判定 | 决策 |
| --- | --- | --- |
| 数据库 | 不涉及 | 采用已有文件归属和会话事件，无任务表 |
| 架构 | 涉及 | capabilities 编排，models 负责上游，assets 协调两种属主的文件发布 |
| 接口 | 涉及 | 新增 SDK、桥接、HTTP 与 image 事件 |
| 依赖 | 不涉及 | 复用 Pi、现有文件系统和资源 Hook |
| 安全 | 涉及 | 会话与组件校验、引用和输出限额、拒绝越界路径及符号链接、重验属主 |
| 兼容策略 | 涉及 | 增量接口；现有单文件写入、TTS、模型域调用方可继续工作 |

拟采用前案限额和公开命名；实施中可决定批量写入函数签名及测试夹具。验证使用临时目录和模拟供应商；真实型号、代理和计费联调单列结果。回退新增入口后，已发布图片仍可由原资源 API 读取。上线部署、真实模型费用及用户文件清理另行授权。

## 计划文件树

~~~text
packages/sr-sdk/
  src/image-contract.ts                       新增 · 输入、结果、事件与限额
  package.json、src/stage/capabilities.ts       修改 · 类型导出与组件调用
apps/web/src/
  stage-host/commands.ts                      修改 · scope 和 HTTP 映射
  frame.tsx、stage-frame-protocol.ts            修改 · 启动跟踪、超时和取消
apps/server/src/
  domains/capabilities/{image,image-request}.ts 新增 · 准入、执行与事件
  domains/capabilities/{routes,index}.ts、app/usecases.ts  修改 · 路由与装配
  module/assets/service.ts、platform/asset-file-write.ts  修改 · 批次暂存与发布
  domains/worlds/{service,files}.ts、domains/plugins/{service,media-files}.ts
                                               修改 · 属主内整目录提交
  domains/capabilities/image.test.ts           新增 · 付费边界、文件与事件
  platform/asset-file-write.test.ts、module/assets/routes.test.ts
                                               修改 · 中断、恢复与读取
apps/web/tests/                                增加舞台调用、取消与图片复用测试
docs/runtime/{server-http,server-events}.md、docs/sdk/{03-events,07-components}.md
                                               修改 · 参数、事件与作者示例
~~~
