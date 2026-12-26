# SR 全局资源实施任务

[技术方案](design.md) · 待评审，以下均未实施。任务编号表示依赖关系，代码路径以 SillyRealms 为根。建议先交付公开包互读，再切换运行时写入，最后按确认的窗口收口旧接口。不能把新增协议和删除旧数据合并为一次上线。

## 阶段 A · 公开声明与互读

- [ ] **R01 · 冻结契约和兼容基线**　无依赖。逐项确认[评审决策](design.md#十需要评审的取舍)，记录协议支持集和旧 HTTP 客户端清单。实现共享声明、引用、技术路径和访问请求守卫。基线包含 0.9 世界、已有 0.8 安装、0.1 插件、旧模板、同名上传、旧媒体事件与客户端。验收时，混合媒体、纯数据、任意业务键和嵌套 JSON 可往返，空声明条目、冲突 ID、越界路径和超额输入在两个包入口报出同一字段错误。
- [ ] **R02 · 世界卡新旧格式分离**　依赖 R01。把原分组校验和旧变量投影集中到旧解码入口，新版只使用公开声明。补齐本地、远程、打包、替换、重导出、展示和模板路径。验收时，小饭馆原 23 个条目、变量顺序和原件不变，新卡无需业务分组和提示词。新卡打开舞台不发送整个目录，未使用资源变量时推理路径不额外读取文件。旧说明未经确认不能跨世界发现。
- [ ] **R03 · 插件声明与纯资源包**　依赖 R01。支持根清单、包文件校验、离线 ZIP、GitHub 预检、预装、更新、同版本替换和启停。纯资源包不要求 UI、技能或脚本，不注册空推理能力。验收时，只有合法非空资源声明的包能独立安装，空包仍拒绝。禁用或卸载后从公开目录撤出，读取失败不得回退本包。
- [ ] **R04 · 资源服务和持久身份**　依赖 R02、R03。接入来源目录与修订、精确解析、模块边界、索引表、建库和逐版迁移。用来源公开入口处理安装、升级和世代变更。核对合并后的迁移基线，先做临时库升级演练。验收时，重启保持引用，同 ID 重装不能继承旧归属，旧版本文件流不混入新内容。新增模块依赖具备正反例。
- [ ] **R05 · 双端只读能力**　依赖 R04。完成具名 HTTP 请求、Host 绑定、公开包读取、SDK、QuickJS 有界只读端口、缓存失效和相对文件解析。覆盖会话、命令、介绍和设置四种上下文。使用两个世界、两个插件和一个无世界会话经公开接口验证全部互读方向，包含无 UI 的被读来源。验证非声明文件无法通过 FileRef 取到，包内展示、外链、技能和组件原有边界保持。不同来源同名文件要用不同字节作断言。

**A 阶段出口**　用一个自定义数据协议和一套多文件模型包证明新增业务无需修改核心。允许单独评审只读阶段，禁止将旧写入能力误标为已有私有存储。

## 阶段 B · 受管写入、媒体和清理

- [ ] **R06 · 批量写入与受限下载**　依赖 R04、R05。实现预留、分块、校验、提交、请求键恢复、可见性版本检查、内容票据、过期、配额和损坏报告。验收覆盖并发同键、同名文件、零文件数据、半批失败、流取消、写满、重启和 Range。无票据、过期、撤销、错来源和会话越权均拒绝。旧 GET/HEAD、纯包路由、猜测物理路径和 304 均不得读取新私有内容。
- [ ] **R07 · 精确归属及生命周期**　依赖 R06。接入会话、线程、轮次和安装生命周期。在业务提交中撤销索引可见性，事务外释放字节。覆盖删除回滚、正在播放、删除后迟到写入、切换分支、重生成、禁用更新、换仓库和重装。验收要求归属不漂移，临时文件可回收，已另存的独立副本不被连带删除。模拟清理失败后重启重试，无法归属的历史文件保持原状。
- [ ] **R08 · 生成结果和模型参考统一**　依赖 R06、R07。图片和 TTS 共用 FileRef、存储提交、授权和结果找回。更新媒体适配器、SDK 类型和事件守卫。以模拟供应商验证双向跨来源参考、遮罩、多张图、分层、参考语音、重复请求、模型输出不合法、断线与超时。拒绝授权时供应商请求数为零。私有事件不能暴露文件或地址。只给业务调用方逐图信息。明确有费用的真实服务测试另行授权。
- [ ] **R09 · 玩家管理和展示接入**　依赖 R07、R08。提供按来源与存档查看占用、预览、确认发送参考文件、另存为来源自用或进入共享库、撤销、删除和历史文件盘点。新版正文、封面、头像、CSS 和组件走纯包或精确文件引用。验证多语言、深浅色、桌面及窄屏、键盘、失效提示、取消和播放释放。旧 TTS 播放和临时音频清理分别验证。不得从作者组件调用管理操作。

**B 阶段出口**　同一批图从生成、存储、共享、刷新、重启、按轮回看直至删除全程可验证。故障注入至少覆盖供应商返回后、文件改名后、数据库提交后、事件发送前、业务指针写入失败和清理中断。

## 阶段 C · 兼容与交付

- [ ] **R10 · 旧数据迁移与客户端切换**　依赖 R09。按评审结论落地适配期、退出版本、迁移预览、可重入复制、校验和冲突报告。旧包原件、公开历史路径和无法判定归属的文件应有独立夹具。支持中断续做、同 ID 替换隔离、升级失败和完整数据根回退。写迁移程序、在用户库执行、删除旧文件和停用旧端点分别确认。未完成调用方盘点前不得关闭旧接口。
- [ ] **R11 · 性能、跨端与文档验收**　依赖 R10。按下方矩阵执行，交付分端证据、容量建议、遗留调用方、兼容退出责任人和回退演练结果。同步作者指南、SDK 样例、媒体参数、架构、恢复、交付文档和相应 AGENTS.md。平台只验证通用契约和发行输入。插件业务测试在独立插件仓库完成。

## 计划文件树

下列是实施时的预期路径。`+` 新增，`~` 修改，`-` 删除。花括号表示同目录多个文件。仅列计划，本次方案交付不操作这些源码。

```text
SillyRealms/
  packages/
    contracts/
      ~ package.json                                 导出 resources 公共子路径
      + src/resources.ts                             声明、引用、预算、请求和结果守卫
      ~ src/{plugin,frame,media,session-events}.ts    双包接入、具名桥、媒体协商与事件
    sr-sdk/src/
      + resources.ts                                 有界读取、引用、上传和释放
      ~ {index,types,hooks,services,runtime}.ts        公共 API 与旧调用适配
      ~ document.tsx                                 正文资源解析，保留 HTML 安全清理
    sr-plugin-sdk/src/
      ~ {runtime,index}.ts                           暴露被授权的只读端口
  apps/server/
    ~ AGENTS.md                                      资源归属、SQL 及事务边界
    src/
      world/
        + content/legacy-resources.ts                旧协议解码、校验和兼容投影
        - content/world-resources.ts                 原规则迁入旧入口后移除重复定义
        ~ content/{validation,assets,world-card-version,index,archive}.ts
                                                      新版声明、引用检查和打包
        ~ library/{index,install,versions}.ts          安装世代、版本支持及更新
        ~ store/worlds.ts                            按修订读取声明，分离舞台摘要
        ~ read/index.ts                              公开只读包查询
        ~ sessions/{index,replacement}.ts             替换、删除与归属联动
      ~ world-provider/{ui,variables,index}.ts        新旧展示及变量隔离
      platform/
        + resources/{index,catalog,access}.ts         公开入口、来源定位、读取和授权
        + resources/{schema,store,migrations}.ts      索引、幂等和模块迁移
        + resources/{publish,lifecycle,legacy}.ts     提交、清理、历史盘点和复制
        + resources/{catalog,publish,lifecycle}.test.ts
                                                      版本、并发和故障测试
        ~ plugins/{manifest,files,index,installation,github,preinstall}.ts
                                                      纯资源包、安装身份和更新预检
        ~ plugin-runtime/{provider,ports}.ts          按绑定发放只读能力
        ~ sessions/index.ts                          会话删除通知
        ~ threads/{index,store/index}.ts              原轮有效性与删除通知
        ~ media/{index,image,tts}.ts                 引用输入、输出和批次提交
        ~ models/providers/{media,operations,tts/definition,tts/xiaomi}.ts
                                                      适配器只取授权字节
      infra/
        + files/resource-objects.ts                  不可变批次、句柄、摘要及恢复
        ~ files/{assets,staging,response,media-type,validate,package-path}.ts
                                                      旧路径隔离、流式交付与校验
        ~ script/worker.mjs                          只在已授权脚本上下文暴露端口
      api/
        + routes/resources.ts                        目录、内容票据、写入和管理请求
        ~ {app,binding,response,routes/media}.ts      来源凭证、跨域、错误及兼容
      ~ main/{compose,bootstrap,migrations,surfaces}.ts
                                                      模块装配、版本登记和原生入口
  apps/web/
    ~ AGENTS.md                                      Host 决策与 Frame 使用边界
    src/
      + host/client/resources.ts                     管理操作与受限资源请求
      ~ host/client/{index,sdk,world}.ts              分派、绑定及地址适配
      ~ host/stage/{providers,channel}.ts             取消、分块与读取票据释放
      ~ host/stage/PackageView.tsx                   非会话只读来源
      + host/pages/settings/ResourceStorage.tsx      空间和共享管理
      ~ host/pages/settings/index.tsx                接入管理入口
      - host/pages/worlds/world-resources.ts         移除 Web 侧旧枚举副本
      ~ host/pages/worlds/api/worlds.ts              引用公共类型
      ~ frame/{layout.tsx,channel.ts,commands.ts}     样式、命令和桥协议
      ~ ui/{asset-url,resource-url}.ts                纯包地址与旧地址分流
      ~ ui/i18n/locales/{errors,settings,stage}.ts    可见性、操作与失败文案
  ~ tools/architecture/{modules,check.test}.mjs      声明模块、表归属、允许及禁止的依赖
  ~ distribution/build.mjs                          新旧协议发行输入核验
  tests/
    + resources.test.ts                              双向互读、授权和版本隔离
    + resource-recovery.test.ts                      故障恢复及旧数据演练
    + stage/resources.spec.ts                        双来源浏览器与媒体交互
    ~ {world-library,server-media,native-images,database-migrations}.test.ts
                                                      旧行为、模型和跨版本回归
  + docs/runtime/resources.md                        唯一资源契约与生命周期说明
  ~ docs/{architecture,authoring,recovery}.md         架构、创作、备份与恢复
  ~ docs/runtime/{server,world,world-provider,plugins,stage}.md
                                                      对应入口与兼容边界
  ~ docs/image-models/README.md                      引用及出站授权
  ~ docs/release/{cutover,matrix,limitations}.md      版本切换、验收及限制
  ~ skills/sr-plugin-builder/references/{media,delivery}.md
                                                      插件声明与公开 SDK 示例
```

模块新增依赖只开放必要入口。World 和 Plugins 依赖 contracts 的声明守卫，Resources 接受组合根注入的来源和目标操作，不导入各业务 store。Media 使用 Resources 已绑定端口。API 和 main 通过模块公开入口装配。Web 的管理操作只在 Host，SDK 不得导入 Host 客户端。架构检查需拒绝 Resources 访问其他业务表、Models 打开任意路径以及 Frame 获取管理凭证。现有工作区的数据库迁移文件尚有未提交改动，实施时以最终整合路径为准，禁止重写已发布迁移和基线夹具。

## 验收记录要求

| 检查 | 最低证据 |
|---|---|
| 构建、测试与模块边界 | 根目录按顺序运行 `pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm test`、`pnpm smoke`，保留失败项和复现条件 |
| 浏览器和产品 | `pnpm test:stage`、`pnpm test:product`。真实 Host/Frame 双来源，记录预检、HEAD、Range、续播、取消、撤销、缓存和重新加载的网络结果 |
| 发行和原生 | `pnpm test:release`、`pnpm test:native`。另在桌面与 Android 真机验证音视频解码、授权、分段拖动和磁盘不足。脚本模型不代替真机结果 |
| 性能 | 临时数据根造 100 个来源、1 万条历史和大媒体。记录列表 SQL 计划、打开会话增量查询与传输量、翻页延迟、并发占用和峰值内存。首屏无媒体正文、无逐包文件扫描，单页查询使用相应索引 |
| 数据恢复 | 独立临时数据根演练全新库、旧库、跨版及异常恢复。比较声明、引用、文件数、字节和抽样摘要。备份与恢复不得只复制 SQLite |
| 业务扩展性 | 用合成包演示新增作者协议，核心资源模块、模型循环、数据库列和公共资源类型均无新增业务判断 |

未完成验证的端、设备、格式与供应商分别列为未验证。方案文件通过审阅不表示功能已实现或测试已通过。
