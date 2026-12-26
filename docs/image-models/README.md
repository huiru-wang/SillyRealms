# SR 图片模型

在「模型」中新建连接，选供应商、型号，填写该服务的密钥。需要代理时沿用连接的代理设置。模型页和插件使用同一份目录，模型连接的 `id` 才是调用时的 `modelConfigId`。同名模型的原生连接和 OpenRouter 连接分别配置，参数能力各自独立。已有连接无需迁移。

| 供应商与参数文档 | providerId | 型号数 | 主要能力 | 当前缺口 |
| --- | --- | ---: | --- | --- |
| [OpenAI Images](openai.md) | openai | 5 | 文生图、编辑、涂鸦、GIF、SVG | 连续编辑状态、预览 |
| [Google Gemini](gemini.md) | google | 6 | 图文输出、遮罩、拆层、放大 | 搜索来源展示、多轮签名 |
| [火山方舟 Seedream](volcengine.md) | volcengine | 6 | 文生图、编辑、组图、透明图层 | OCR、流式预览 |
| [NovelAI](novelai.md) | novelai | 17 | 角色坐标、参考控制、重绘 | 自动 Vibe 编码、独立放大 |
| [MiniMax 国内](minimax.md) | minimax-cn | 1 | 多参考图、批量输出 | mask |
| [MOSI](mosi.md) | mosi | 1 | 单张文生图 | 参考图 |
| [OpenRouter 经 Pi](openrouter.md) | openrouter | 64 | 按目录声明的文生图或图文生图 | 自定义参数、mask |

这里的支持指 SR 接受、映射并交付结果的范围。以仓库锁定的 Pi 1.5.0 和 [SR 适配器](../../apps/server/src/platform/models/providers/pi/) 为准。可见型号不代表特定账号已开通，供应商仍会校验权限、地区、配额和参数组合。本文中的待支持项包括接口尚未开放和模型本身不具备的能力。

## 插件调用

```ts
const { result } = await capabilities.generateImages({
  modelConfigId: connection.id,
  prompt: '雪豹跃过山脊，黑白漫画，横向大远景',
  directory: 'comic/panel-01'
}, { timeoutMs: 180000 })
const first = result.images[0]
```

- 按 `models.list()` 的任务标签选择连接。纯文本需要 `text-to-image`，带图需要 `image-text-to-image`。参数查询目前仅支持 TTS。图片接口以[公共类型](../../packages/contracts/src/media.ts)和各页字段表为准。
- `prompt` 最多 8000 个 Unicode 码点。图片只能用调用方有权读取的 `sr-asset://assets/…`，输入为 PNG、JPEG、WebP。`references` 总计最多 16 份、64 MiB，含 `source` 原图、`reference` 参考图、`mask` 蒙版。各型号可收紧限制。
- `options` 承载跨模型字段。`size` 是 `{width,height}` 像素尺寸，`resolution` 是型号定义的档位，两者互斥。`aspectRatio` 表示比例。`count` 为明确张数 1–10。方舟组图上限、拆层上限和 Gemini 放大输入数独立计算。不会自动循环调用来凑张数。
- `providerOptions` 使用对应页的字段，未知字段或冲突组合在出站前拒绝。连接管理凭据、请求地址和代理。用户素材不得用外链或任意文件 ID 代替。
- 成品按批次发布到调用方目录，返回 `result.images` 资源 URI 列表及可选 `text`。单图和整批解码后均以 64 MiB 为上限。SVG 限 8 MiB 的静态图形子集，禁止脚本、样式、外链及嵌入文档，读取时提供下载与沙箱响应头。GIF 按画布累计最多 64 × 1024² 像素、16 帧。实际字节数与分辨率有关，8K 或大量图层也可能超出预算。
- `result.details` 可选，`imageIndex` 从零索引 `images`。`kind` 为 `base`、`layer`、`preview` 或 `final`，有数据时返回 `zIndex`、`name`、`description` 和 `bounds: {x,y,width,height}`。详情仅返回调用者，完成事件保留图片 URI 和可选正文。需要跨会话复原图层时由插件保存详情。
- 默认超时 120 秒，最长 180 秒。失败时不发布半批文件。上游可能已经计费，调用者应避免失败后自动重复生成。

[公开接口测试](../../tests/native-images.test.ts)使用真实 SR 连接、组件绑定和文件存储，上游响应由测试替身提供。[适配器测试](../../apps/server/src/platform/models/providers/pi/native-image.test.ts)覆盖出站字段及非法组合。尚未进行三家付费账号实测。
