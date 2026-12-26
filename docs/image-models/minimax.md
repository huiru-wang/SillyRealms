# MiniMax 国内

[公共接口](README.md) · [适配器](../../apps/server/src/platform/models/providers/pi/minimax-cn.ts)

| 连接和型号 | 已支持 | 待支持或受限 |
| --- | --- | --- |
| minimax-cn / MiniMax-H3-Image | 文生图、编辑，最多 16 张参考图，1–10 张结果 | mask、seed、negativePrompt、通用 resolution |

需要非空提示词。`options.outputMimeType` 可为 PNG（默认）、JPEG 或 WebP。`size` 总像素 655360–20000000，与 `aspectRatio`、`providerOptions.area` 互斥。比例 1:3–3:1，档位为 1K、2K、4K。省略尺寸和档位时按 4K 估算。总面积预算 PNG 为 2000 万，其他格式为 8000 万。

```ts
await capabilities.generateImages({
  modelConfigId: connection.id, prompt: '雪峰之上的晨光',
  options: {count: 5, aspectRatio: '16:9'}, providerOptions: {area: '1K'}
})
```
