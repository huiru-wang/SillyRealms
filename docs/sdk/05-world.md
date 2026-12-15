# 05 世界与资源

`useSRWorld()` 在世界详情预览和会话舞台中提供当前世界的 `id`、`name`、人物简表 `characters` 和资源分组 `resources`。组件从 `@sillyrealms/sdk` 导入 `useSRAssetUrl(assetPath)`，在组件顶层取得图片、音频或其他文件的 URL。

| 传给 Hook 的值 | 浏览器读取的位置 |
| --- | --- |
| `sr-asset://assets/角色/林.png` | 当前世界包里的 `assets/角色/林.png` |
| `sr-asset://worlds/harbor/assets/port.webp` | 指定世界 harbor 的文件，任何会话均可读取 |
| `sr-asset://plugins/acme/reader/voices/intro.wav` | 插件 acme/reader 运行时媒体目录中的 `voices/intro.wav` |
| 绝对 HTTP(S) URL | 原网址 |
| `null` | 返回 null |

Hook 同步计算地址，浏览器加载时才检查文件。缺少文件返回 HTTP 404。包内相对路径需要所属世界的基址；带归属的路径可在只有宿主资源 origin 的插件组件中使用。每层目录和文件名按段编码。路径中的 `generated/` 和 `voices/` 都是普通子目录。

~~~tsx
import { useSRAssetUrl } from '@sillyrealms/sdk';

export default function Portrait({ assetPath }: { assetPath: string | null }) {
  const src = useSRAssetUrl(assetPath);
  return src ? <img src={src} alt="人物立绘" /> : null;
}
~~~

## 写入资源文件

在世界预览、会话舞台或插件设置页的 React 组件中调用 `useSRAssets()`。它的 `write(relativePath: string, file: Blob): Promise<string>` 接受 Blob 或 File。传入完整相对路径和文件名，缺少的目录会自动创建。写入完成后返回可交给 `useSRAssetUrl` 的逻辑路径。

~~~tsx
import { useState } from 'react';
import { useSRAssets, useSRAssetUrl } from '@sillyrealms/sdk';

export default function Portrait() {
  const assets = useSRAssets();
  const [path, setPath] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const src = useSRAssetUrl(path);

  return <>
    <input type="file" accept="image/*" onChange={async event => {
      const file = event.currentTarget.files?.[0];
      if (!file) return;
      try {
        setPath(await assets.write('portraits/' + file.name, file));
        setRevision(value => value + 1);
        setError('');
      } catch (e) {
        setError(e instanceof Error ? e.message : '保存失败');
      }
    }} />
    {error && <p role="alert">{error}</p>}
    {src && <img key={revision} src={src} alt="人物立绘" />}
  </>;
}
~~~

- 世界组件写入 `portraits/hero.png` 会得到 `sr-asset://assets/portraits/hero.png`。在其他世界显示时使用带来源的 `sr-asset://worlds/<worldId>/assets/portraits/hero.png`。
- 插件 `acme/reader` 写入 `voice.wav` 会得到 `sr-asset://plugins/acme/reader/voice.wav`。设置页可以直接写入。引用另一个插件的组件时，各组件写入自己的插件目录。
- 同名直接覆盖。单文件最大 100,000,000 字节，可写空文件。路径固定时，重新加载图片或调用音频元素的 `load()` 可展示新内容。组件卸载会取消进行中的写入。写入沿用宿主命令默认的 30 秒超时。若请求在文件提交前中断，已发布的旧内容仍可读。
- `generated/` 是可选子目录。世界文件随完整世界包导出，插件文件在插件运行时媒体目录中保留。

世界卡与插件的源码迁移独立进行。仍调用旧版 `world.assetUrl()` 的组件需要由作者改用上述 Hook。

下一章：[06 文档、正文与消息组件](06-rendering.md)

TTS 返回的 `result.audio` 可直接传给 `useSRAssetUrl()`。默认相对目录是 `generated/<invocationId>/`，文件名按实际格式为 `1.mp3` 或 `1.wav`。指定 directory 会替换 generated。世界素材随世界导出，插件媒体保存在所属插件的运行时目录。

生图返回的 `result.images` 每项都能传给 `useSRAssetUrl` 或下一次生成的 `references[].assetPath`。世界路径形如 `sr-asset://assets/generated/<invocationId>/1.png`，插件路径形如 `sr-asset://plugins/acme/reader/generated/<invocationId>/1.png`。参考图可以使用当前世界简写或带属主的完整平台路径；新文件归发起调用的组件所有。世界包导出包含世界图片。[图像生成参数](02-session.md#会话组件生图)
