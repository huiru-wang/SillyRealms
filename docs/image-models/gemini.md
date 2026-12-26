# Google Gemini

[公共接口](README.md) · [适配器](../../apps/server/src/platform/models/providers/pi/gemini.ts) · [图片指南](https://ai.google.dev/gemini-api/docs/image-generation) · [generateContent](https://ai.google.dev/api/generate-content) · [Nano Banana 3](https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3)

使用 `google` 连接，调用 Gemini Developer API `v1beta/models/{model}:generateContent`。全部支持文生图和图文编辑。每次仅一次候选生成，`count` 只接受 1。输出按响应中的可见部分保存，思考内容不返回。

| 模型 ID | SR 开放档位 | 参考上限 | 额外支持及缺口 |
| --- | --- | ---: | --- |
| gemini-nano-banana-3 | 1K、2K、4K、8K | 14 | 透明背景、蒙版、放大、位图与 SVG 拆层，未接多轮签名 |
| gemini-nano-banana-2.1 | 512、1K、2K、4K | 14 | 扩展比例，无专用蒙版和拆层 |
| gemini-3.1-flash-lite-image | 512、1K、2K、4K | 14 | 扩展比例，无专用蒙版和拆层 |
| gemini-3.1-flash-image | 512、1K、2K、4K | 14 | 扩展比例，无专用蒙版和拆层 |
| gemini-3-pro-image | 1K、2K、4K | 14 | 常规比例，无专用蒙版和拆层 |
| gemini-2.5-flash-image | 默认 | 3 | 常规比例，无思考设置、专用蒙版和拆层 |

`options.resolution` 映射 `imageConfig.imageSize`，`options.aspectRatio` 映射 `imageConfig.aspectRatio`。常规比例为 1:1、2:3、3:2、3:4、4:3、4:5、5:4、9:16、16:9、21:9，扩展比例增加 1:4、4:1、1:8、8:1。Nano Banana 3 也开放扩展比例。`seed` 为有符号 32 位整数。指定 PNG、JPEG 使用 `responseFormat.image` 和内联交付。SVG 使用 `SVG_LAYERING`，返回可用的预览和向量成品。没有精确像素或负面提示词映射。

`providerOptions` 采用以下原生结构。

- `generationConfig` 可传 `responseModalities`（默认 IMAGE，可加 TEXT）、`temperature`、`topP`、`topK`、`maxOutputTokens`、`stopSequences`、`presencePenalty`、`frequencyPenalty`、`mediaResolution`、`thinkingConfig`。思考配置允许 `includeThoughts`，`thinkingLevel` 与 `thinkingBudget` 互斥。模型可进一步限制取值。
- `generationConfig.imageConfig.background` 支持 AUTO、TRANSPARENT、OPAQUE。透明背景与 JPEG 互斥。`task` 可为 UPSCALE 或 SVG_LAYERING。放大需要输入图片和 2K、4K 或 8K，按输入顺序逐张返回，不能改变比例。
- `systemInstruction.parts` 仅接收文本，`safetySettings` 为不重复的 `{category,threshold}` 数组。Google 搜索需要展示来源，当前未开放 `tools`。多轮签名、远程文件、预览流也未接入。

```ts
const {result} = await capabilities.generateImages({
  modelConfigId: connection.id,
  prompt: '把原图拆成三张相同画布的透明 PNG，按背景、角色、前景的顺序返回。',
  references: [{role: 'source', assetPath: 'sr-asset://assets/panel.png'}],
  options: {resolution: '2K', outputMimeType: 'image/png'},
  providerOptions: {generationConfig: {imageConfig: {background: 'TRANSPARENT'}}}
})
```

位图拆层依赖提示词，实际层数由模型决定，SR 最多接收 6 张，按返回顺序标记 `zIndex`。蒙版编辑使用首张 `source` 和一张同尺寸黑白 PNG `mask`，分别发送 BASE_IMAGE、MASK。白色修改、黑色保留。底图应预先转正，总像素 512²–2048²，比例不超过 8:1。
