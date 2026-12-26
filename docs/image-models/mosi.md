# MOSI

[公共接口](README.md) · [适配器](../../apps/server/src/platform/models/providers/pi/mosi.ts)

| 连接和型号 | 已支持 | 待支持或受限 |
| --- | --- | --- |
| mosi / moss-image-sft-1.0 | 单张 PNG 文生图、负面提示词、种子和精确尺寸 | 图生图、mask、多图、比例、档位和其他输出格式 |

提示词和负面提示词各最多 4000 字符。`options.size` 每边 256–2048，16 的倍数，总像素不超过 2097152。`seed` 为非负整数。适配器只从已允许的供应商域名下载 HTTPS 成品，调用者获得 SR 资源 URI。

```ts
await capabilities.generateImages({
  modelConfigId: connection.id, prompt: '雪豹的脚印',
  options: {size: {width: 1024, height: 1024}, seed: 0, negativePrompt: '模糊'},
  providerOptions: {promptEnhance: true, steps: 28, guidanceScale: 5, watermark: false}
})
```

`steps` 为 1–100 的整数，`guidanceScale` 为 0–10，其他两个选项为布尔值。
