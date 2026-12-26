# OpenAI Images

[公共接口](README.md) · [适配器](../../apps/server/src/platform/models/providers/pi/openai.ts) · [生成](https://developers.openai.com/api/reference/python/resources/images/methods/generate) · [编辑](https://developers.openai.com/api/reference/python/resources/images/methods/edit) · [输出格式](https://developers.openai.com/api/docs/guides/image-generation)

| 模型 ID | 支持 | 待支持与限制 |
| --- | --- | --- |
| gpt-image-2.6-sunburst | 生成、编辑、mask、markup、最高 max | 编辑固定 store=false，未接入续编 |
| gpt-image-2.6-flare | 生成、编辑、mask、markup、最高 max | 未接入续编 |
| gpt-image-2.5-sunburst | 生成、编辑、mask、markup、最高 max | 超过 2560×1440 的尺寸属实验能力 |
| gpt-image-2.5-flare | 生成、编辑、mask、markup、最高 max | 同上 |
| gpt-image-2 | 生成、编辑、mask、最高 high | 无 markup，供应商已标记弃用 |

使用 `openai` 连接。无图请求走 `/v1/images/generations`，有图走 `/v1/images/edits`。必填非空提示词。最多 16 张输入，每张小于 50 MiB。首张可为原图，后续传参考图。普通图片编码为 `images[].image_url` 数据 URL，单独指定的蒙版和涂鸦从该数组移除。结果按 `data[].b64_json` 顺序保存。

| 字段 | SR 支持 |
| --- | --- |
| options.size | 宽高均为 16 的倍数，单边 ≤3840，比例 1:3–3:1，总像素 655360–8294400 |
| options.count | 1–10，映射到 n，默认 1 |
| options.outputMimeType | image/png（默认）、image/jpeg、image/webp、image/gif、image/svg+xml，后两项受型号及账号权限限制 |
| providerOptions.quality | auto、low、medium、high、xhigh、max，按型号限制 |
| complexity / moderation | low、medium、high / auto、low |
| background / output_compression | auto、opaque、transparent，透明限 PNG/WebP。压缩 0–100 限 JPEG/WebP |
| safety_identifier | 非空且最多 128 字符，使用不含个人信息的标识 |
| markup | 原始 references 的零基索引，必须指向 reference，不能同时传 mask |
| frame_count / frame_duration_ms | GIF 专用，2–16 帧，每帧 20–2000 毫秒，不支持 mask |
| svg | 仅单张 SVG 可用。可省略，指定时含 model 和可选 reasoning_effort，需开通作者模型选择 |

```ts
await capabilities.generateImages({
  modelConfigId: connection.id, prompt: '沿着标记位置加一道风雪',
  references: [
    {role: 'source', assetPath: 'sr-asset://assets/panel.png'},
    {role: 'reference', assetPath: 'sr-asset://assets/arrow.png'}
  ],
  options: {size: {width: 1536, height: 1024}, outputMimeType: 'image/webp'},
  providerOptions: {markup: 1, quality: 'high', output_compression: 90}
})
```

蒙版和涂鸦均需要首张 `source` 和相同尺寸、带透明通道的 PNG。蒙版小于 4 MiB，全透明区域表示修改区。请将相机图像旋转到正向后再制作蒙版。通用种子、负向提示词、比例和档位无直接映射。待支持项包括预览流、续编状态和 SVG 静态子集之外的内容。
