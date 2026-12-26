# 火山方舟 Seedream

[公共接口](README.md) · [适配器](../../apps/server/src/platform/models/providers/pi/volcengine.ts) · [北京区图片 API](https://docs.volcengine.com/docs/ark/image-generation-api?lang=zh)

`volcengine` 连接固定走北京区 `/api/v3/images/generations`。全系支持文生图和有参考图的生成。输入为一张或多张 PNG、JPEG、WebP，每张最大 30 MiB，宽高均至少 15，像素总量至多 3600 万。输入和生成尺寸的宽高比都在 1:16–16:1 之间。

| 模型 ID | 档位 | 自定总像素 | 参考图上限 | 支持和限制 |
| --- | --- | --- | ---: | --- |
| doubao-seedream-5-5-261028 | 1K、1.5K、2K | 921600–8294400 | 10 | 透明、自动背景、最多 100 张拆层，无组图 |
| doubao-seedream-5-0-pro-260628 | 1K、1.5K、2K | 921600–4624220 | 10 | 透明、fast、最多 17 张拆层，不能指定层数或组图 |
| doubao-seedream-5-0-flash-260915 | 1K、1.5K、2K | 921600–4624220 | 10 | 透明、最多 17 张拆层，不能指定层数或组图 |
| doubao-seedream-5-0-lite-260128 | 2K、3K、4K | 3686400–16777216 | 14 | 组图、联网检索，无拆层 |
| doubao-seedream-4-5-251128 | 2K、4K | 3686400–16777216 | 14 | 组图，无拆层或格式选择 |
| doubao-seedream-4-0-260415 | 1K、2K、4K | 921600–16777216 | 14 | 组图、fast，无拆层或格式选择 |

`options.size` 和 `resolution` 都映射为 `size`，二选一。5.x 可指定 `outputMimeType` 为 PNG 或 JPEG。普通生图仅允许 `count: 1`。`response_format` 固定为 `b64_json`。不能自行指定接入点、URL、mask、比例、种子或负向提示词。待支持项有图层文字识别、流式预览和连续编辑状态。

## 原生选项

- `watermark` 是布尔值。`optimize_prompt_options.mode` 为 standard，表中 fast 型号也可选 fast。5.0 Lite 接受 `tools: [{type: 'web_search'}]`。
- 支持拆层的三个型号也接受 `safety_identifier`（1–64 字符）和普通生成的 `background`（transparent 或 opaque，5.5 还可为 auto）。透明输出使用 PNG。
- 组图使用 `sequential_image_generation: 'auto'`，可传 `sequential_image_generation_options.max_images`，1–15。省略时 SR 限 4 张，并保证参考图加输出上限不超过 15。实际张数可更少。也可显式传 disabled。
- 拆层使用 `layer_decomposition: true`，只传一张至少 512² 像素的 PNG 或 JPEG，提示词可省略。可指定档位或 auto，不能指定精确尺寸或背景。5.5 可传 `layer_decomposition_options.max_images`，2–100，SR 默认 4，含底图。其余支持拆层的版本最多 1 张底图和 16 张图层。多图操作不传 `count`。

```ts
const {result} = await capabilities.generateImages({
  modelConfigId: connection.id,
  references: [{role: 'source', assetPath: 'sr-asset://assets/panel.png'}],
  options: {resolution: 'auto'},
  providerOptions: {layer_decomposition: true, layer_decomposition_options: {max_images: 8}}
})
for (const layer of result.details ?? []) {
  const uri = result.images[layer.imageIndex]
  // 画布用第一张底图。后续图层按 bounds 定位，按 zIndex 递增叠放。
}
```

`z_index=0` 为底图，格式跟随输出设置。其他图层为 PNG。`bounding_box.absolute` 的左上、右下坐标转换为底图像素坐标系中的 `bounds`。重复层序、缺底图、损坏图或部分失败会拒绝整批。
