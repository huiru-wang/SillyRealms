# 在通用生图接口使用 NovelAI

[公共接口](README.md) · [适配器](../../apps/server/src/platform/models/providers/pi/novelai.ts)

| 系列 | 文生图、图生图 | 局部重绘 | 支持情况与限制 |
| --- | --- | --- | --- |
| V5 Full | `nai-diffusion-5-full` | `nai-diffusion-5-full-inpainting` | 角色坐标、精确参考，重绘不能组合精确参考 |
| V5 Full (Medium Effort) | `nai-diffusion-5-full-medium` | `nai-diffusion-5-full-medium-inpainting` | 角色坐标、精确参考，重绘不能组合精确参考 |
| V5 Curated | `nai-diffusion-5-curated` | 未接入 | 角色坐标、精确参考 |
| V4.5 Full | `nai-diffusion-4-5-full` | `nai-diffusion-4-5-full-inpainting` | 角色坐标、精确参考 |
| V4.5 Curated | `nai-diffusion-4-5-curated` | `nai-diffusion-4-5-curated-inpainting` | 角色坐标、精确参考 |
| V4 Full | `nai-diffusion-4-full` | `nai-diffusion-4-full-inpainting` | 角色坐标，无精确参考 |
| V4 Curated | `nai-diffusion-4-curated-preview` | `nai-diffusion-4-curated-inpainting` | 角色坐标，无精确参考 |
| Anime V3 | `nai-diffusion-3` | `nai-diffusion-3-inpainting` | 图片氛围参考，无 V4 角色坐标 |
| Furry V3 | `nai-diffusion-furry-3` | `nai-diffusion-furry-3-inpainting` | 图片氛围参考，无 V4 角色坐标 |

全系待支持项包括自动 Vibe 编码、独立放大、流式预览和通用分辨率档位。

插件和世界组件用 `capabilities.generateImages(input, controls?)`。先从 `models.list()` 选择 `providerId === 'novelai'` 的连接，传入连接的 `id`。调用返回 `result.images`，其中是归调用方所有的资源 URI。

下例用 V5 Full 生成人物和雪豹同框的新画面。插件需要已拥有示例中的图片，且按[精确参考图要求](https://docs.novelai.net/en/image/precisereference/)准备好尺寸。

```ts
const { result } = await capabilities.generateImages({
  modelConfigId: connection.id,
  prompt: '黑白漫画，雪山山脊，远景，风卷起雪粒',
  references: [{ role: 'reference', assetPath: 'sr-asset://assets/hero.png' }],
  options: {
    size: { width: 1216, height: 832 },
    negativePrompt: 'blurry',
    seed: 42
  },
  providerOptions: {
    steps: 28, scale: 5, sampler: 'k_euler_ancestral', noise_schedule: 'karras',
    v4_prompt: {
      use_coords: true,
      caption: { char_captions: [
        { char_caption: '黑发摄影师，手持相机', centers: [{ x: 0.25, y: 0.5 }] },
        { char_caption: '雪豹，站在岩石上', centers: [{ x: 0.75, y: 0.5 }] }
      ] }
    },
    v4_negative_prompt: {
      use_coords: true,
      caption: { char_captions: [
        { char_caption: 'hat', centers: [{ x: 0.25, y: 0.5 }] },
        { char_caption: 'collar', centers: [{ x: 0.75, y: 0.5 }] }
      ] }
    },
    director_reference_images: [0],
    director_reference_descriptions: [{ caption: { base_caption: 'character' } }],
    director_reference_information_extracted: [1],
    director_reference_strength_values: [1]
  }
})
```

## 请求映射

对应 [NovelAI API 的 image.ImageGenerationRequest 和 image.RequestParameters](https://image.novelai.net/docs/)。同步生成调用 `POST /ai/generate-image`。连接决定 `model`，顶层 `prompt` 决定 `input`，模型及原图、蒙版决定 `action`。不能通过 `providerOptions` 传入请求外壳、目标 URL、密钥或重复指定通用字段。未知字段、参数类型错误、未绑定的索引在发送前失败。

| SR 字段 | 原生 parameters 字段 | 约束和默认值 |
| --- | --- | --- |
| `options.size` | `width`、`height` | 每边 64–2048，64 的倍数，默认 832×1216 |
| `options.count` | `n_samples` | 1–4，默认 1 |
| `options.negativePrompt` | `negative_prompt` | 默认空字符串 |
| `options.seed` | `seed` | 32 位无符号整数，省略时随机 |
| `options.outputMimeType` | `image_format` | `image/png` 或 `image/webp`，默认 PNG |
| `references` 中的 `source`、`mask` | `image`、`mask` | 从已授权图片读取 |

其余字段平铺在 `providerOptions`，名称和大小写沿用原生接口。下表覆盖不同版本的参数并集，具体模型对参数组合的支持以供应商为准。

| 用途 | 字段 |
| --- | --- |
| 采样 | `steps`（1–50，默认 28）、`scale`（大于 0 且不超过 30，默认 5）、`sampler`（默认 `k_euler_ancestral`）、`noise_schedule`（默认 `karras`）、`cfg_rescale`、`dynamic_thresholding`、`sm`、`sm_dyn`、`prefer_brownian`、`deliberate_euler_ancestral_bug`、`skip_cfg_above_sigma` |
| 版本与提示词 | `params_version`、`legacy`、`legacy_v3_extend`、`prompt`（原生内层字段）、`qualityToggle`、`ucPreset`、`v4_prompt`、`v4_negative_prompt` |
| 图生图和重绘 | `strength`、`noise`、`extra_noise_seed`、`color_correct`、`add_original_image`、`img2img` |
| 氛围参考 | `reference_image`、`reference_information_extracted`、`reference_strength`、`reference_image_multiple`、`reference_information_extracted_multiple`、`reference_strength_multiple` |
| 精确参考 | `director_reference_images`、`director_reference_descriptions`、`director_reference_information_extracted`、`director_reference_strength_values`、`director_reference_secondary_strength_values` |
| ControlNet | `controlnet_condition`、`controlnet_model`、`controlnet_strength` |
| 输出与其他 | `upscale`（含 `declared_blur_sigma`）、`upscaled_enhance`、`straight_alpha`、`tag_hint_transparent_background`、`tag_hint_uc_preset`、`tag_hint_qt`、`stream` |

`stream` 可传原生格式标记 `sse` 或 `msgpack`，同步端点仍按 JSON 收取最终图片。此字段不切换到 `/ai/generate-image-stream`，也不会向插件发送预览帧。生成参数中的 `upscale` 不触发单独的放大请求。

## 角色和图片绑定

- [多角色提示词](https://docs.novelai.net/en/image/multiplecharacters/)用于 V4 及以上。两个条件对象都接受 `caption`、`use_coords`、`use_order`、`legacy_uc`。省略 `caption.base_caption` 时分别继承顶层提示词和通用负面提示词。位置在 0–1 之间，手动定位请启用 `use_coords`。不同版本的角色数量、采样器及[推理档位](https://docs.novelai.net/en/image/effort/)限制不同。
- 普通模型无原图时用 `generate`，有一张 `source` 时用 `img2img`。重绘模型必须同时有一张原图和一张 `mask`，使用 `infill`。原有单张 `reference` 且没有指定参考用途时仍按原图处理。原图默认 `strength: 0.7`、`noise: 0`。重绘可以提供嵌套 `img2img` 对象，包含 `strength`、`noise`、`extra_noise_seed`、`color_correct`，此时不补顶层强度和噪声默认值。
- `reference_image`、`controlnet_condition` 是从 0 开始的 **整个 references 数组** 的索引，`director_reference_images` 是索引列表。索引只能指向 `role: 'reference'` 的图片，每张参考图绑定一次。各组描述、权重列表与对应的图片列表等长且顺序一致。例如 `[source, mask, reference]` 中的精确参考图用 `[2]`。
- 精确参考适用于 V4.5、V5，与局部重绘组合时仅支持 V4.5，不与氛围参考混用。SR 按原样发送图片，不自动缩放或补边。
- [Vibe Transfer](https://docs.novelai.net/en/image/vibetransfer/) 的 `reference_image_multiple` 在 V3 使用图片索引列表，V4 及以上使用与模型匹配、已编码的 Vibe 特征的 Base64 字符串列表。SR 不自动调用可能计费的 `/ai/encode-vibe`。通用 `references` 最多 16 张，预编码 Vibe 最多 16 份，超过 4 份可能产生额外费用。参考图和 Vibe 解码后总计不超过 64 MiB。
