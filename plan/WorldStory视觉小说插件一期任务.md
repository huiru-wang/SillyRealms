# WorldStory 视觉小说插件一期任务

以下为待实施任务。本次交付调研与方案，任务 1–7 是后续实施顺序。[调研结论与协议示例](WorldStory视觉小说插件一期调研与方案.md)

| 顺序 | 工作项 | 完成条件 |
| --- | --- | --- |
| 1 | 制作可独立导入的 v6 预设与协议样本 | 保留标准叙事的系统节点、上下文和选材，在 context 前加入格式节点。提供两人交替、纯旁白、同名和临时角色例子，校验通过。提示模型只输出一次正文，保留玩家的行动决定权。 |
| 2 | 制作插件消息组件并用单世界副本验证 | 一条世界规则把完整 assistant 消息交给一个组件；本地包装组件能加载插件公开组件。用《小饭馆》测试副本验证两人切换时显示各自真实头像，回看、编辑、重生成仍各只有一条对应助手消息。缺图及同名歧义仍显示姓名和文本。 |
| 3 | 增加插件清单声明和服务端读取 | 解析包内预设与规则，复用预设域和规则校验，检查包内路径、规则及目标组件归属。旧包可安装，非法新包给出具体字段；失败覆盖保留旧包。已启用插件的规则随现有目录及版本标识下发。 |
| 4 | 接通包内预设导入和会话选择 | 插件管理页能从该包导入具名预设，刷新预设列表，现有新建和已有会话选择器可选。重启和同版覆盖不创建副本；用户改过的副本按原内容保留。两个会话可独立选择。 |
| 5 | 接通 WorldStory 规则合并、加载和热更新 | 初次加载及目录变化均编译规则目标，合并规则 ID 与组件引用时按来源隔离。打开会话中停用、启用、覆盖、重连均能重算已显示消息；救援模式和自有世界规则继续工作。 |
| 6 | 验证阅读、规则冲突和模型遵循率 | 使用下表验收；记录所测模型、预设版本、完整输出和失败类型。区分格式生成失败、正则未选中、头像缺失及组件显示失败。 |
| 7 | 编写并验证创作者接入说明 | 记录新宿主要求、预设安装与选用、角色协议、停用与恢复。按说明在未改卡的默认 WorldStory 世界中从安装走到首轮，再切回原预设并验证原文可读。 |

## 计划文件树

路径供实施定位；两个方案文件是本次实际新增，以下文件属于后续改动。无计划删除项。

```text
resource/plugins/worldstory-vn/                      新增，开发用插件源包
  manifest.json                                      新增，预设、规则及组件声明
  presets/narrative-vn.json                          新增，完整的可选叙事预设
  components/VnMessage.tsx                           新增，正文解析、角色匹配和阅读排版
packages/sr-plugin-sdk/src/index.ts                   修改，插件清单公开类型
apps/server/src/shared/message-render.ts              新增，抽取世界和插件共用的规则校验
apps/server/src/domains/worlds/validation.ts          修改，复用校验，保留卡内组件引用约束
apps/server/src/domains/presets/index.ts              修改，公开既有文档校验入口
apps/server/src/domains/plugins/package.ts            修改，校验声明与读取模板
apps/server/src/domains/plugins/service.ts            修改，导出模板目录、模板内容和规则
apps/server/src/domains/plugins/routes.ts             修改，宿主读取所选模板与目录
apps/web/src/features/plugins/{PluginsPage.tsx,catalog.ts}
                                                     修改，导入模板并复用预设库导入与刷新
apps/web/src/features/worlds/{stage-package,stage-world}.ts
                                                     修改，编译规则入口、组装有效规则
packages/sr-ui-compiler/src/index.ts                  修改，补全舞台模块载荷类型
apps/web/src/stage-host/StageHost.tsx                 修改，随目录实例同步模块、规则与权限
apps/web/src/frame/{StageRoot.tsx,frame-contract.ts}  修改，接收、校验并更新正文配置
apps/server/src/domains/plugins/{discovery,routes}.test.ts
                                                     修改，校验、模板读取及旧包兼容
apps/web/tests/{stage-package,stage-world}.test.mjs   修改，规则装配、冲突与救援
apps/web/tests/worldstory-vn.test.mjs                 新增，插件协议与会话集成回归
docs/runtime/server-plugins.md                       修改，清单与生命周期
docs/sdk/06-rendering.md                             修改，规则来源、顺序及边界
docs/creator/presets-and-models.md                   修改，导入和使用插件预设
```

任务 2 的测试卡使用临时副本。正式交付的目标是在未改动的世界上运行，可导入 ZIP 由同一套插件源文件打包。发行版预装与线上部署另行决定。

## 核心验收样例

| 场景 | 可观察结果 |
| --- | --- |
| 一条助手回复含「旁白→李鱼儿→旁白→李鸟儿」 | 一个消息主体、四个有序段落、两张对应头像；动作、台词、内心可分辨，无重复正文或额外模型调用。 |
| 唯一姓名、重名、临时角色、无头像、失效图片 | 可靠匹配才出图；ID 与显示名矛盾时只显示文字；某个角色缺图不影响其余段落及人物。 |
| 流式半截、取消、重连、用户编辑、重生成和历史重开 | 未闭合内容始终可读；完成后按当前正文重新判断；保留 WorldStory 原有操作与思考面板；滚动阅读时无重复插入或跳回页首。 |
| 旧普通开场、带方括号的普通回复、玩家仿写、两个不同预设的会话 | 只对完整协议的助手正文应用。一期无需判读无标记历史文本。 |
| 同 ID 的不同来源规则、世界规则抢先命中、保护区、规则预算满 | 命名空间隔离，世界规则优先，离开插件阅读效果时可读原文或既有世界效果；超出预算时保留世界规则。 |
| 桌面与窄屏、长名字、长段落、大字号、明暗主题 | 缩略图不挤占台词，文字完整换行；后台重新装载规则后维持可用输入框及阅读位置。 |
| 模型实际生成和会话恢复 | 用可用的目标叙事模型各跑一组多轮，记录样本数、完整命中数、角色误配数、截断数；有格式错误时留样复查。停用插件后查看原文，切回原预设后后续轮次按原格式生成。 |
