# OpenRouter 经 Pi

[公共接口](README.md) · [目录标签](../../apps/server/src/platform/models/catalog.ts) · [请求限制](../../apps/server/src/platform/models/providers/operations.ts)

下表列出锁定版 Pi 1.5.0 通过 `openrouter` 提供的图片模型。任务范围以 SR 目录的 `taskTags` 为准。只接收提示词和任务允许的授权图片，最多四张参考图，最多返回四张成品。图文生图条件要求实际传入图片。

所有行的待支持项相同。尚未映射个性化参数、通用 `options` 和 mask。传入非空设置会在发出请求前报错。需要原生能力时选择[对应供应商](README.md)的独立连接。升级 Pi 时重新核对下表。

| 模型 ID | SR 已开放的任务 |
| --- | --- |
| `black-forest-labs/flux-3-image` | 图文生图 |
| `black-forest-labs/flux-3-image-klein` | 图文生图 |
| `black-forest-labs/flux.2-flex` | 图文生图 |
| `black-forest-labs/flux.2-klein-4b` | 图文生图 |
| `black-forest-labs/flux.2-max` | 图文生图 |
| `black-forest-labs/flux.2-pro` | 图文生图 |
| `bytedance-seed/seedream-4.5` | 图文生图 |
| `bytedance-seed/seedream-5-0-flash` | 图文生图 |
| `bytedance-seed/seedream-5-0-lite` | 图文生图 |
| `bytedance-seed/seedream-5-0-pro` | 图文生图 |
| `google/gemini-2.5-flash-image` | 文生图、图文生图 |
| `google/gemini-3-pro-image` | 图文生图 |
| `google/gemini-3-pro-image-preview` | 图文生图 |
| `google/gemini-3.1-flash-image` | 图文生图 |
| `google/gemini-3.1-flash-image-preview` | 图文生图 |
| `google/gemini-3.1-flash-lite-image` | 图文生图 |
| `google/gemini-nano-banana-2.1` | 图文生图 |
| `krea/k3-edit` | 图文生图 |
| `krea/krea-2-large` | 图文生图 |
| `krea/krea-2-medium` | 图文生图 |
| `krea/krea-2-medium-turbo` | 图文生图 |
| `meta/muse-image` | 图文生图 |
| `microsoft/mai-image-2.5` | 图文生图 |
| `microsoft/mai-image-2.5-pro` | 图文生图 |
| `microsoft/mai-image-2.6` | 图文生图 |
| `microsoft/mai-image-2.6-flash` | 图文生图 |
| `openai/gpt-5-image` | 图文生图 |
| `openai/gpt-5-image-mini` | 图文生图 |
| `openai/gpt-5.4-image-2` | 图文生图 |
| `openai/gpt-image-1` | 图文生图 |
| `openai/gpt-image-1-mini` | 图文生图 |
| `openai/gpt-image-2` | 图文生图 |
| `openai/gpt-image-2.5-flare` | 图文生图 |
| `openai/gpt-image-2.5-sunburst` | 图文生图 |
| `openrouter/auto` | 图文生图 |
| `openrouter/auto-beta` | 图文生图 |
| `qwen/qwen-image-2.1-pro` | 图文生图 |
| `qwen/qwen-image-2.1-turbo` | 图文生图 |
| `qwen/qwen-image-3` | 图文生图 |
| `qwen/qwen-image-3-pro` | 图文生图 |
| `recraft/recraft-v3` | 图文生图 |
| `recraft/recraft-v4` | 图文生图 |
| `recraft/recraft-v4-pro` | 图文生图 |
| `recraft/recraft-v4-pro-vector` | 图文生图 |
| `recraft/recraft-v4-styles` | 图文生图 |
| `recraft/recraft-v4-styles-pro` | 图文生图 |
| `recraft/recraft-v4-styles-pro-vector` | 图文生图 |
| `recraft/recraft-v4-styles-vector` | 图文生图 |
| `recraft/recraft-v4-vector` | 图文生图 |
| `recraft/recraft-v4.1` | 图文生图 |
| `recraft/recraft-v4.1-flash` | 文生图 |
| `recraft/recraft-v4.1-pro` | 图文生图 |
| `recraft/recraft-v4.1-pro-vector` | 图文生图 |
| `recraft/recraft-v4.1-utility` | 图文生图 |
| `recraft/recraft-v4.1-utility-pro` | 图文生图 |
| `recraft/recraft-v4.1-vector` | 图文生图 |
| `sourceful/riverflow-v2-fast` | 图文生图 |
| `sourceful/riverflow-v2-pro` | 图文生图 |
| `sourceful/riverflow-v2.5-fast` | 图文生图 |
| `sourceful/riverflow-v2.5-pro` | 图文生图 |
| `sourceful/riverflow-v2.6-pro` | 图文生图 |
| `tencent/hy-image-v3.5-preview` | 图文生图 |
| `x-ai/grok-imagine-image-2.0` | 图文生图 |
| `x-ai/grok-imagine-image-quality` | 图文生图 |
