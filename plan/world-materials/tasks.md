# 激活资料实施清单

对应[设计稿](design.md)。目前仅完成代码调查和设计。以下均为待实施任务，实施时每项先补用例，按验收结果勾选。

## 顺序与验收

- [ ] **M1 固定现有行为与旧轮样本**。以隔离根建立常驻、关键词、按需、仅工具、未选 World 五组样本。记录当前预设的模型请求、消息顺序、使用量与资料引用。保留升级前可重新打开的副本。检查未开启 Trace、重启及缺少宿主记录的旧轮。
- [ ] **M2 采集模板读取**。仅为正式系统指令渲染收集实际读取的非空正文槽位。验证条件分支、纯元数据、空白输出、嵌套依赖、重复读取、缓存命中、读取后舍弃、循环和异常。对比 M1，模板输出、模型请求内容和 Token 预算保持一致。
- [ ] **M3 随正式受理提交**。把宿主对应的读取键和接纳后贡献来源传给记录器，原事务内写入一行私有 RunData。验证空记录、来源同名、未接纳贡献、其他来源无法访问平台命名空间、取消与事务回滚、受理后失败、停止、删尾。开局、临时执行、后台推理不得创建记录。
- [ ] **M4 实现范围查询**。Threads 限定会话、main、最末轮与本次上界，分别查询本轮和有效历史。覆盖保留输入的摘要、整段覆盖、轮中摘要、重生成、切档。用长历史和大工具结果测查询计划、语句数、扫描范围和应用层解码量。本轮查询不得随之前轮数线性加载历史，历史页不得逐轮发 SQL。
- [ ] **M5 组合 World 视图**。World Provider 识别引用，world/sessions 负责关联与元数据投影。校验同名来源、错误工具、部分成功、重复 ID、未知键、历史去重、旧轮未核验、改名与删除。新增通过会话鉴权的只读 GET，拒绝跨会话访问及非法查询参数。断言响应不含正文、工具参数、规则、状态值和其他来源的私有数据。
- [ ] **M6 恢复会话顶栏入口**。复用主线用量浮层，接入两页、分组、头像、来源标记、空态、旧档提示和重试。验证关闭时零查询、首次打开、键盘操作、触屏、窄屏和深浅主题。打开期间覆盖工具落库、摘要、停止、删尾、快速切档、迟到响应、同名非平台事件、多页签和断线重连。确认无新增 runs.get、模型请求或输入阻塞。
- [ ] **M7 联合验收与交付**。用隔离可控模型完成下表场景，观测开关两种配置分别运行。对照升级前后和旧程序重开结果。同步 World Provider 与会话运行时说明。记录命令、通过数、失败、浏览器截图和未覆盖环境，清理临时根。

## 关键场景

| 步骤 | 本轮加载 | 历史沿用 |
| --- | --- | --- |
| 开局 | 显示尚无叙事轮次 | 空 |
| 第一轮受理，模板读取 A、关键词加载 B | A 常驻、B 关键词 | 空 |
| 同轮工具读取 C 两次，D 不可用 | A、B、C 各一条 | 空 |
| 第二轮读取 A，再次提及 B，历史仍有效 | A | B、C |
| 摘要完整覆盖第一轮，仅保留第二轮 | A | 空，不从摘要猜测 B、C |
| 第三轮再次命中 B | A、B | 空 |
| 删除第三轮，再删除含摘要的第二轮 | 随最末轮变化，最终恢复第一轮 A、B、C | 空 |
| 用旧程序生成的轮次，含关键词 B、可核验工具 C | 常驻未知，B 单独注明未核验，C 正常显示 | 依有效范围判断 |

## 计划文件树

以下均为后续实施范围，无删除项。

```text
apps/server/src/
  infra/templates/{index.ts,worker.mjs,runtime.test.ts}   修改  返回按需采集的正文槽位并测试
  platform/agent/context/prepare.ts                       修改  映射来源与键
  platform/agent/{history,execute,execute.test}.ts         修改  传递已接纳贡献来源与读取事实
  platform/session-runtime/{hooks,hooks.test}.ts          修改  注册时保护宿主命名空间
  platform/threads/{record,record.test}.ts                 修改  受理原子写入及回滚测试
  platform/threads/store/entries.ts                       修改  限定范围提取引用字段
  platform/threads/history/references.ts                  新增  复用有效区间，组合内部引用投影
  platform/threads/index.ts                               修改  导出受限查询
  world-provider/{materials,index,provider.test}.ts       修改  共用资料键规则并导出识别操作
  world-provider/references.ts                            新增  识别加载途径并去重
  world/store/worlds.ts                                   修改  批量读取指定条目的展示元数据
  world/sessions/materials.ts                             新增  存档关联、资料视图与记录完整度
  world/sessions/index.ts                                 修改  导出查询
  api/routes/world-materials.ts                           新增  会话访问检查和参数校验
  main/compose.ts                                         修改  接入受限查询与路由
apps/web/src/
  host/client/world.ts                                    修改  只读查询与返回类型
  host/stage/StageHost.tsx                                修改  入口与现有事件失效处理
  host/stage/SessionMaterials.tsx                          新增  按需查询与资料浮层
  host/stage/SessionMaterials.module.css                   新增  分组、排版与窄屏适配
  ui/i18n/locales/sessions.ts                             修改  中英日文案
tests/
  world-materials.test.ts                                 新增  正式链路、历史边界、访问隔离和旧档
  product/session-materials.spec.ts                       新增  浏览器交互与刷新
docs/runtime/{world-provider,session-runtime}.md          修改  资料语义和查询边界
```

## 待执行检查

从仓库根目录运行。跨包与浏览器测试前重新构建，所有存档使用独立的临时数据根。

```sh
git status --short
pnpm build
pnpm typecheck
pnpm lint
node --test tools/architecture/check.test.mjs
pnpm exec vitest run apps/server/src/infra/templates/runtime.test.ts apps/server/src/platform/agent/execute.test.ts apps/server/src/platform/session-runtime/hooks.test.ts apps/server/src/platform/threads/record.test.ts apps/server/src/world-provider/provider.test.ts
pnpm exec vitest run tests/world-materials.test.ts tests/world-provider.test.ts tests/run-deletion.test.ts tests/world-run-state.test.ts
pnpm exec vitest run --no-file-parallelism tests/product/session-materials.spec.ts tests/product/session-panel.spec.ts tests/stage/regeneration.spec.ts
git diff --check
```

脚本模型、浏览器、真实付费服务和原生设备分别记录。功能验收无需付费模型。
