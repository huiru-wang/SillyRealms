# 教妹妹开车

`components/DrivingStage.tsx` 把当前叙事中新识别的 `say` 指令交给 `game/speech.js`。每个舞台实例独立排队播放，朗读读取会话授权的模型和音色。播放器用音频事件和播放位置控制嘴型，浏览器限制自动播放时可点击台词卡上的播放按钮。载入历史驾驶状态时保留字幕。

`game/release-engine.cjs` 是 2.2.4 发行包随附的驾驶模拟与渲染依赖。许可证位于 assets 中。`game/engine.js` 向渲染器提供独立的嘴型状态，驾驶存档沿用原格式。使用根目录的 `pnpm world:check data/initial/worlds/driving-lesson` 检查源码，再用 `pnpm world:pack` 输出发行 ZIP。
