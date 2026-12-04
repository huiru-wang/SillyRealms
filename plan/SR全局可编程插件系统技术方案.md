# SR 全局可编程插件系统技术方案

设计稿，尚未实施。配套[实施任务与验收](SR全局可编程插件系统实施任务.md)。首期接入叙事发送和重新生成，覆盖现有三项官方叙事功能及官方组件包。

## 1. 插件作者面对的接口

| 入口 | 作者可以做什么 | 宿主保证什么 |
| --- | --- | --- |
| 预设节点 | 声明适用的预设类型、初始位置、角色和默认 prompt | 编辑器展示、编辑、移动和启停节点，保存作者配置 |
| `context:afterRender` | 读取本次压缩前已渲染的节点，按节点 ID 和消息下标返回渲染文本修改项 | 依序传递修改，按修改后的内容计入预算，原会话和已保存预设保持各自的存储语义 |
| `run:afterGenerate` | 省略 match 接收最终全文；声明标签规则接收所有最终命中，可选 body 正则捕获载荷字段 | 遇保留前缀暂停正文，遇同名闭标签立即恢复推送。生成结束后，宿主按权威原文确认结果；流中闭块即开始宿主匹配，最终一次交付 |
| 详情页与公开组件 | 用 `ui.setting` 指定引导和配置入口，用 `ui.components` 按名称导出供世界卡引用的组件 | 详情组件用 `usePluginState` 读写 插件 KV；世界卡按公开名称加载，沿用其所在舞台或预览的 SDK |
| Run 数据与事件 | 按 runId 读本插件的数据，组件在提交后刷新 | 助手正文、插件轮次结果、有效状态与 Run 同事务结算 |

平台保留扁平标签前缀 `sr_ext_`，插件定义自己的协议标签和内容格式。包清单用 `main` 指定后端入口，用 `presetNodes` 和 `ui` 声明预设节点和组件入口。插件在后端入口导出 Hook，宿主向上下文 Hook 传入本次实际渲染的节点。插件可替换这些节点中已有消息的文本。沙箱负责凭据、文件、KV 和网络的边界；接受插件的用户决定其对叙事的影响。调度、模型协议形状、资源回收和数据库一致性是宿主的实现责任。

## 2. 插件生命周期与管理状态

插件以完整的 `publisher/name` 标识。publisher 是发布者名称，name 是包名。工作区每个插件只有一个安装目录、一行注册记录和一个当前版本。包清单声明版本，数据库仅在 plugins.version 保存当前安装版本。工作区启停意图和本次实例状态分别展示。

| 操作 | 宿主动作 | 对运行和数据的影响 |
| --- | --- | --- |
| 发现、校验 | 安装包解入 staging，验证身份、清单、兼容范围、规范路径和内容摘要。展示静态 metadata，不运行入口 | 未校验或孤立目录不能参与注册；失败移除暂存内容 |
| 安装 | 从本地 ZIP 或 GitHub Release 取得候选包，在暂存区校验清单、组件和唯一注册描述，再发布安装目录及注册行。首次默认停用 | 相同来源、版本和摘要的重复操作幂等；拒绝同版本不同内容，失败清理暂存区 |
| 启用 | 保存启用意图，加载已验证版本并发布对应注册表 | 入口缺损或实例加载失败时报告 failed；完整性检查与实例装载不重新进行安装注册检查 |
| 运行 | 各 run 固定插件版本、注册代次、范围、顺序与执行身份，按第 4 节分发。组件挂载时创建受限桥，卸载时撤销端口 | 单次 Hook 失败局部降级。空闲插件仍是 active，不存在“当前未回调所以停用”的状态 |
| 停用、撤权 | 停止新分发，增加执行代次，撤销相关调用令牌和会话组件桥，回收 runner。提交前再次检查代次 | 丢弃该插件未提交的Run 数据与状态提议。已发到模型的请求或已完成的外部操作无法撤回；其余插件和正文继续正常结算 |
| 覆盖更新 | 同一 pluginId 串行更新。阻止新 Run 使用该包，待引用旧代码的 Run 结束，再切换文件、校验记录和注册版本，撤销旧组件端口和缓存。等待期间可继续使用其他插件 | 已开始的 Run 完整使用原包。失败恢复原目录与注册信息，成功移除临时旧包；更新完成后管理端只列当前版本 |
| 卸载、重新安装 | 撤销调用及端口，移除包、当前注册行和审计开关。宿主保留与残留数据关联的来源绑定 | 默认保留配置、私有文件、Run 结果与审计。将来可用独立的「清理插件数据」操作清除，范围见第 6 节 |
| 宿主关闭与恢复 | 撤销在途调用，独占启动时完成可能中断的目录替换，按当前注册行恢复实例。服务就绪后发起一次插件更新检查 | 重启只装载已验证的函数导出，未完成的 Run 按 interrupted 恢复。文件缺失或摘要不符时报告加载失败 |

管理页按注册表的 id 读取当前目录的包清单并核对 version，显示名称、版本、启停和顺序。enabled 表示工作区的启用意图。加载中、运行中、失败、停止中属于当次宿主进程的状态，加载失败原因来自本次诊断。进程重启后根据注册表重建实例；排序只影响新 Run。若管理者对世界或会话缩小适用范围，沿用撤权语义。作用域规则属于工作区调度配置，默认全局。安装进度和错误由管理操作返回，公开的叙事回调仍只有下列两个 Hook。

## 3. 包、预设节点和执行顺序

安装目录为 `data/plugins/<publisher>/<name>/`，含 manifest.json、可选 main.js、ui/、locales/ 和 assets/。包目录按安装版本只读，可写文件另放在应用数据根内。纯组件包可省略 main.js。示例清单如下。

```json
{
  "specVersion": 1,
  "id": "sillyrealms/action-suggestions",
  "version": "1.0.0",
  "name": "行动建议",
  "description": "提取模型给出的行动建议并按轮展示。",
  "runDataVersion": 1,
  "main": "main.js",
  "presetNodes": [{
    "id": "actions",
    "presetType": "narrative",
    "placement": { "after": "userInput" },
    "role": "system",
    "prompt": "先写完整正文，再追加 <sr_ext_actions>行动建议字符串 JSON 数组</sr_ext_actions>。"
  }],
  "ui": {
    "setting": "Setting.tsx",
    "components": ["ActionList.tsx"]
  }
}
```

### 元数据与注册信息的归属

| 来源 | 字段与规则 | 消费方 |
| --- | --- | --- |
| 包清单，必填 | specVersion 为平台协议主版本，id 为规范化 publisher/name，version 为精确 SemVer，name 为展示名称 | 安装器核对路径与身份，管理页直接展示。main、presetNodes 和 ui 各自可选。插件至少提供一个 Hook、预设节点或 UI 入口 |
| 包清单，可选 | description、author（展示用）、homepage、license、icon（包内路径）、minHostVersion、runDataVersion（正整数，缺省 1）、locales | 安装时静态校验，展示时读取所选包的 manifest.json；author 文本不授予 publisher 身份。数据版本与代码版本独立 |
| 工作区注册表 plugins | id、version、enabled、sort_order、settings_json | 保存当前安装版本、启停意图、执行顺序和逐插件审计开关 |
| 宿主安装记录 | 每个完整 pluginId 一份当前包摘要、来源绑定、验证过的 Hook 与组件导出映射 | 安装器检查身份连续性；更新服务读取 GitHub 来源，组件加载器读取当前导出映射 |
| 运行时注册表 | 以 (pluginId, hookName) 定位已绑定的 handle，记录执行代次及已验证的输出匹配规则 | 宿主按插件顺序调度。函数留在禁网隔离实例内，重启按导出名绑定 |

### Hook 注册与安装检查

插件详情从宿主安装记录展示已注册的 Hook 名称。具体修改了哪些节点，可在启用审计后查看本次调用的变更记录。

安装或覆盖更新时，宿主在隔离环境中加载清单 main 指定的入口。入口默认导出一个以 Hook 全名为键的对象，每项包含 handle，输出 Hook 可另带 match。安装器校验 Hook 名、处理函数类型和匹配规则，同一订阅内的重复标签报安装错误。检查期间不调用 handle。宿主将 Hook 名和匹配规则随包摘要写入安装记录，处理函数留在隔离实例内。入口可通过静态相对 import 引用包内 .js 文件，安装时递归检查依赖，拒绝缺失或越界引用。纯预设或 UI 包可省略 main。

注册身份由完整 pluginId 确定。启用、冷启动和 runner 更换只从已验证包加载导出并绑定已有描述。模式随 Run 传递，监听集合在本次执行开始时冻结。宿主在每次调用时核验执行身份、返回结构和可编辑范围。

### 用户入口与页面交互

**插件管理页。** 桌面侧栏和手机抽屉在「模型」之后增加一级入口「插件」。复用 [Web 管理页布局](../docs/design/UI-SPEC.md) 的 PageHeader，页头主操作为「安装插件」。桌面左列列出已安装插件，右列展示选中项详情并独立滚动。工作区变窄时先显示列表，点选进入单栏详情，返回保留原列表位置。

| 位置 | 展示与操作 |
| --- | --- |
| 已安装列表 | 每行显示名称与启停状态。纯组件包也列在这里。希望启用但启动失败时显示「加载失败」，在详情给出原因和「重试」 |
| 详情页头 | SR 展示名称、完整 ID、版本、「启用插件」开关、已注册的 Hook 和更多菜单。下方按需挂载 setting，让作者提供介绍、引导和自动保存的配置。配置读取或保存失败时，由管理宿主通过平台右下角通知提示。插件停用时仍可配置，setting 加载失败时保留宿主的重试、停用及卸载操作 |
| 执行审计 | 宿主在详情页提供「记录 Hook 执行」开关，按完整插件 ID 单独设置，默认关闭。开启前说明会保存改动消息的前后原文。每个 Run 展示最近一次已受理执行的调用记录，按时间倒序分页，可按会话、Run 筛选，展开查看调用状态、耗时和摘要。关闭后可继续查看或清除已有记录。开关、查看和清除均由宿主管理界面提供，与作者的 setting 独立 |
| 安装和更新 | 选择本地 ZIP、粘贴 GitHub 仓库链接或指定 Release 链接。显示发布者、插件 ID、来源和版本。启动检查发现新版后，详情显示当前版本、目标版本和「更新」，由用户应用 |
| 执行顺序 | 从已安装列表菜单进入「调整执行顺序」，支持上移、下移。保存后对新 Run 生效，并提示多个插件修改同一节点时，后执行者会看到先前的修改 |
| 卸载与数据清理 | 卸载确认列出保留的数据。后续管理页另设「清理插件数据」，允许按完整插件 ID 处理已安装或已卸载插件的残留数据 |

**预设编辑器。** 插件贡献的节点参与当前预设的排序，可编辑 prompt。节点旁显示「来自插件 · 行动建议」并可跳转到该插件详情。节点开关命名为「启用此提示词」，仅控制这一节点的文本是否进入上下文。详情页的「启用插件」控制插件是否参与适用的运行。关闭提示词后，启用的插件仍可处理其他来源引导模型生成的协议块。包缺失时在原位置标注「插件未安装」，保留作者编辑的节点和文本。

**会话。** 结果由世界卡在使用位置呈现。例如小饭馆的助手回复下方显示「来一碗」「问问配菜」。插件配置和提示词编辑分别留在插件详情和预设编辑器，首版会话顶栏沿用现有操作，常规插件调用成功时无需逐轮通知。

### 详情页组件与世界卡公开组件

管理页源码放在 `ui/setting/`，供世界卡导入的组件放在 `ui/components/`。清单的 `ui.setting` 相对于前者解析，`ui.components[]` 的每一项相对于后者解析。例如 `"setting": "Setting.tsx"` 指向 `ui/setting/Setting.tsx`，`"components": ["cards/ActionList.tsx"]` 指向 `ui/components/cards/ActionList.tsx`，公开名仍为 ActionList。两个字段独立可选。

| 挂载入口 | 如何选择组件 | 组件得到的 API |
| --- | --- | --- |
| 插件管理 → 插件详情 | 从该插件当前版本的 `ui.setting` 取唯一入口。打开详情时才挂载；已安装且停用时也可配置。未声明时仅展示宿主管理信息 | 详情组件的配置接口为 `usePluginState(key, defaultValue)`。宿主把隔离 iframe 的专用端口绑定到经验证的 pluginId |
| 世界卡舞台或作者预览 | 世界卡导入 `sillyrealms/action-suggestions/ActionList`，宿主将前两段当作插件 ID，最后一段当作公开名称，精确查询当前启用版本的导出映射 | 沿用挂载环境的 SDK 和现有预览边界。公开导入不会带入详情页的 KV 桥；两类入口复用的子组件也沿用各自的挂载环境 |

例如 `ui/setting/Setting.tsx` 可通过 `import SettingsForm from "./SettingsForm"` 组合私有表单。表单与根组件在同一详情 iframe 中运行，共享该插件的配置端口，均可调用 usePluginState。只有显式列在 ui.components 中的文件才向世界卡公开，入口的内部依赖不会自动公开。

#### 详情页配置 Hook

详情页 React 组件调用 `usePluginState(key, defaultValue)`，返回 `[value, setValue]`。行动建议设置页可以直接绑定建议数量。

```tsx
export default function Setting() {
  const [maxItems, setMaxItems] = usePluginState("maxItems", 3)

  return (
    <label>
      建议数量
      <select value={maxItems} onChange={event => setMaxItems(Number(event.target.value))}>
        {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
      </select>
    </label>
  )
}
```

| 时机 | 显示与保存行为 |
| --- | --- |
| 首次读取 | 先显示默认值，取得已存值后按原值显示，包括 false、0、空字符串和 JSON null。键缺失时继续显示默认值。只有显式调用 setValue 才会写入 KV |
| 用户修改 | `setValue(nextValue)` 接受 JSON 值，立即更新本页显示。初次读取和后台保存期间均可继续编辑。宿主按同一键的调用顺序保存，迟到的初读结果或较早的写入响应均不能覆盖较新的编辑 |
| 读写失败 | 宿主通过平台右下角通知提示错误。保存失败时优先显示更新的待保存值，否则回到最近确认值；尚无确认值时显示默认值 |
| 同页共享与恢复默认 | 同一挂载中，绑定同一键的控件使用相同的默认值并共享当前值。重新挂载时读取 KV。显式调用 `setValue(defaultValue)` 会保存该值，以后升级也继续使用已保存值 |

在 `main.js` 的叙事回调中，插件可用 `await api.kv.get("maxItems")` 读取已确认的配置，也可调用 `api.kv.set(key, value)`。服务端 get 对缺失键返回 undefined，对已存的 JSON null 返回 null。缺省值由插件在读取时处理。同一插件的组件和后端按同一个键取值。首版插件 SDK 的 KV 操作为读单键和写单键。

**宿主执行边界。** 详情 iframe 加载包内静态资源与宿主提供的 React 环境，禁用直接联网。该环境只向组件公开配置 Hook。宿主为本次挂载创建专用 MessagePort，只处理 `kv.get`、`kv.set`，逐次校验端口、参数和绑定的 pluginId，即使组件自行构造消息也只能操作该插件的键。宿主管理 HTTP 接口独立验证管理身份，管理凭证、原生桥、会话和文件接口均不注入。关闭详情、切换版本或卸载时撤销端口，拒绝后续写入及旧响应。停用叙事 Hook 后仍可打开详情。世界卡普通导入组件时，与该卡共用舞台或预览环境；此处调用配置 Hook 会报告缺少详情页环境，同一源码也无法取得对应插件的配置端口。

**私有依赖。** 例如公开的 `ActionList.tsx` 通过 `import ActionItem from "./items/ActionItem"` 使用私有子组件。安装和升级时，宿主从每个声明的入口出发，按发起 import 的文件位置递归解析静态相对导入，以规范包内路径标识模块。加载入口时带上它直接和间接引用的模块。世界卡可以直接导入 ActionList；若作者也要对外提供 ActionItem，可将 `items/ActionItem.tsx` 单独加入 ui.components。

**公开组件的检查时机。** 安装和升级时校验每个入口的路径都位于其对应目录内，目标 .tsx 文件存在且有默认导出。私有依赖缺失、依赖循环或引用越出插件包时，报告出错的导入链。公开名取文件名去掉 .tsx，移动目录且保留文件名时，世界卡导入路径保持稳定。例如 combat/Panel.tsx 和 shop/Panel.tsx 都导出 Panel，同时列入 ui.components 时拒绝安装。重复路径、绝对路径和越界引用也报安装错误。按包摘要保留验证后的导出映射。世界卡每次解析外部引用只查这个映射；命中后才取对应源码，缓存按版本摘要和公开名区分。停用、卸载或切换版本时使旧解析缓存失效。缺包、停用或未导出时报告对应错误，不尝试拼路径读取。示例只导出了 `ActionList`，所以 `…/ActionItem`、`…/Setting` 和 `…/ui/components/items/ActionItem.tsx` 均不能从世界卡导入。公开组件可相对导入本包私有模块，跨包引用仍需命中对方导出。官方组件包使用同一解析规则并保留现有公开导入名。

### 分发包、安装目录与数据根

```text
仓库（发行来源）
data/initial/
├── manifest.json                            官方包及版本资源索引
└── plugins/<publisher>/<name>/        发布源，使用与安装包相同的目录格式

工作区 <dataRoot>/
├── database.sqlite                          插件注册表、插件 KV、Run 数据、调用审计与宿主设置
├── plugins/
│   ├── .staging/<installId>/                安装临时目录，同文件系统内原子迁移
│   └── <publisher>/<name>/            校验后只读
│       ├── manifest.json                      身份、metadata 和静态贡献
│       ├── main.js                          可选，注册 Hook
│       ├── ui/
│       │   ├── setting/
│       │   │   ├── Setting.tsx             管理详情页入口
│       │   │   └── SettingsForm.tsx         Setting 的私有子组件
│       │   └── components/
│       │       ├── ActionList.tsx           对世界卡公开的组件
│       │       └── items/ActionItem.tsx     ActionList 的私有子组件
│       ├── locales/                         可选，翻译资源
│       └── assets/                          可选，图标与静态资源
├── plugin-registry/                         仅宿主可写，插件和世界卡无法直接访问
│   ├── packages/<publisher>/<name>.json      当前包摘要、注册与导出映射、来源及 OTA 检查结果
│   ├── operations/<installId>.json          覆盖安装期间的恢复记录，完成即移除
│   └── scope.json                          可选的世界/会话适用范围
└── plugin-data/<publisher>/<name>/files/        单插件私有可写目录，跨版本保留
```

### GitHub 安装与启动更新检查

首版接受公开 GitHub 仓库链接和指定 Release 页链接。仓库链接解析至最新稳定 Release，指定 Release 链接解析至该 tag。发布约定为每个仓库一个插件、每个 Release 上传一个 `sr-plugin.zip`，其根目录包含 manifest.json。版本以清单为准，tag 采用 `v<SemVer>` 或 `<SemVer>` 并与清单相符。宿主通过 GitHub Releases API 定位附件、限制下载及解压大小并核验可用的 SHA-256 摘要，随后复用本地包安装流程。源码压缩包不作为安装附件。[GitHub Releases API](https://docs.github.com/en/rest/releases/releases) · [Release 附件 API](https://docs.github.com/en/rest/releases/assets)

宿主记录用户选定的仓库地址、稳定仓库 ID、发布账号 ID 与 pluginId 绑定；首次 GitHub 安装核对 publisher 与仓库发布账号。更新前再次核对来源、包身份和宿主兼容性，其他仓库无法覆盖或读取已有插件数据。仅本地安装的包默认离线，绑定 GitHub 源须由用户明确选择并核验身份。注册记录与插件数据目录分别备份。

每次 Server 启动并监听成功后，后台对有更新源的已安装插件（含停用项）各检查一次，按稳定版本比较，可用时在管理页提示。打开详情读取本地检查结果。网络失败、限流、缺包和不兼容均保留现有安装与启停状态。实际更新由用户触发，下载时复核目标 Release、附件与清单。只有受信宿主更新服务联网，runner 和插件 API 沿用禁网边界。

覆盖使用同一文件系统的暂存区。宿主获得该插件独占锁后记录安装操作、原摘要与目标摘要，将原目录临时移开并将新目录移到固定路径，再发布注册行与安装记录。启动恢复按已提交的版本和摘要完成切换或恢复原包；在文件与数据库对齐前不加载插件。正常完成和恢复完成后均删除临时副本。

清单中的 `presetNodes[].id` 是单段包内 ID，同一包内重名时拒绝安装。宿主生成完整 ID `plugin:<publisher>/<name>/<nodeId>`，例如两个插件均可声明 actions，分别得到 `plugin:sillyrealms/action-suggestions/actions` 和 `plugin:acme/combat/actions`。保存预设和 before/after 锚点引用插件节点时都使用完整 ID，内置节点仍用 context、userInput 等既有 ID。新增自定义节点时拒绝使用保留前缀 `plugin:`。每个完整 ID 在同一预设中最多添加一次。

安装将节点列入相应类型预设的可添加项，预设管理展示来源、实际位置和启用状态；发行默认预设直接包含相应官方节点。作者添加时按 before/after 锚点定位，一次同锚点按完整节点 ID 排序；随后以保存的 nodes 顺序为准。锚点缺失时编辑器提示选择位置。正式预设记录含 `kind: "plugin"`、完整 id、name、enabled、role、prompt。完整 ID 与版本、展示名独立。同 ID 升级保留作者编辑、位置和启停状态。改节点 ID 视为新节点，原记录标记来源缺失；卸载包后也保留既有预设记录。首版服务端 Hook 的适用入口为叙事发送及重新生成；reply_assist 的草稿生命周期单独定义。

**Hook 归插件所有。** 首期 Hook 用于普通叙事，宿主随 Run 提供实际执行模式。插件可以仅提供 Hook、预设节点或 UI。预设节点的启停只控制提示词，工作区插件开关控制 Hook。

一次 Run 执行尝试以 (runId, assistantMessageId) 标识。每个插件的每种 Hook 在该尝试至多回调一次。行动建议可在渲染后一次补历史建议，成功生成后一次收集本轮建议。多标签、多块共用同一个输出处理器；停止、超时、压缩或迟到响应都不重放该次 Hook。重新生成预留新助手 ID，因此产生新尝试。宿主按管理端的插件顺序执行，排序值相同按完整 ID 排序，块按原文顺序交付。

## 4. 两个 Hook 的完整契约

插件 Hook 名统一采用 `模块:时机`。宿主 SSE 事件沿用点号命名，例如 `run.summarizing`。以下 TypeScript 是拟议的 SDK 边界。回调在隔离运行时执行。上下文桥传入本次渲染节点的只读视图，通过 RPC 接受可序列化的文本编辑列表。模型配置中的凭据引用、供应商原始包和写入许可均不进入回调。

```ts
type Role = "system" | "user" | "assistant"
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Message = Readonly<{ role: Role; content: string; timestamp?: number; messageId?: string; runId?: string }>
type Node = Readonly<{ id: string; kind: "system" | "custom" | "context" | "plugin"; messages: readonly Message[] }>
type RenderedContext = Readonly<{ nodes: readonly Node[] }>
type ContextEdits = { edits: { nodeId: string; messageIndex: number; content: string }[] }
type RunInfo = {
  sessionId: string; runId: string; assistantMessageId: string
  mode: "model" | "agent"; input: { messageId: string; text: string } | null
}
type Match = {
  text: string; start: number; end: number
  captures: (string | null)[]; groups: Record<string, string | null>
}
type Hit = Match & { tag: string; payload: string }
type Output = { kind: "text"; text: string } | { kind: "matches"; matches: Hit[] }
type OutputDraft = { data?: Json }  // 状态写入接口待决，见第 6 节
type Awaitable<T> = T | Promise<T>
type Subscription = {
  tag: string                        // 完整标签名，例如 sr_ext_actions
  body?: { pattern: string; flags?: string } // 可序列化的可选正则
}

type PluginHooks = {
  "context:afterRender"?: {
    handle(ctx: RenderedContext, run: Readonly<RunInfo>, api: Bridge): Awaitable<void | ContextEdits>
  }
  "run:afterGenerate"?: {
    match?: readonly Subscription[]
    handle(out: Output, run: Readonly<RunInfo>, api: Bridge): Awaitable<void | OutputDraft>
  }
}
```

以小饭馆为例，宿主候选依次包含 main、characterInfo、worldInfo、worldState、context、userInput。行动建议从 ctx.nodes 中选择 context。以下节选展示该节点。m1 是开局 r0 的回复，m2 和 m3 属于 r1，玩家本轮 r2 的输入为 m4。

```json
{
  "nodes": [{
    "id": "context",
    "kind": "context",
    "messages": [
      { "role": "assistant", "content": "店主从柜台后抬起头。", "messageId": "m1", "runId": "r0" },
      { "role": "user", "content": "今天有什么好吃的？", "messageId": "m2", "runId": "r1" },
      { "role": "assistant", "content": "牛肉面八文一碗。", "messageId": "m3", "runId": "r1" }
    ]
  }]
}
```

ctx.nodes 按预设顺序包含本次实际渲染的节点。context 分组先放采纳的摘要，再放历史消息。userInput 节点呈现渲染后的文本，RunInfo.input.text 提供本轮玩家输入原文，无末尾用户输入时 run.input 为 null。

**返回协议。** void 或空 edits 表示无修改。每一项只含 nodeId、messageIndex（本节点内从 0 起）、content（完整替换文本）。宿主对照这次交付的节点、稳定下标、类型和大小校验整批修改；同目标重复、额外操作或越界时整批丢弃。不能增加、删除、重排节点或消息，也不能改 ID、角色、来源或时间。content 允许空字符串；保留原槽位供下一监听器使用，最终组装时才过滤空文本。源模板、历史存档和 run.input 均保持原值。只修改一个文本时无需回传整个节点或 ctx。后执行的插件看到前一插件成功应用的修改；用最终文本估算预算。

每次主叙事上下文构建先恢复有效历史、激活并渲染一次，随后对每个适用的 context:afterRender 监听器至多派发一次，再做预算与历史压缩。滑窗删轮、滚动摘要试算和真实摘要复核均不会重放 Hook。若某条历史随后被移出窗口，对它的临时 edits 随之移出；其他节点保持已应用的修改。重新生成属于新尝试。取消会丢弃未采用的工作副本，已完成的外部操作无法回滚。见[叙事上下文构建优化方案](叙事上下文构建优化技术方案.md)。

宿主在 Run 开始时按插件顺序冻结已启用且适用于本次执行的监听器，并按 Hook 名分组。上下文模块完成渲染后取出 `context:afterRender` 这一组。每次调用都由宿主发往对应 runner，等待返回、校验 edits、应用有效修改并按配置记审计，然后再向下一插件传入更新后的视图。该组为空时直接进入预算阶段。

### 宿主怎样判定一次调用已经完成

两个 Hook 均接受直接返回值或 Promise（`Awaitable<T>`）。runner 统一等待处理函数的返回值，再序列化结果并回传宿主。同步抛错和 Promise 拒绝沿用同一失败处理。

派发前宿主以 (runId, assistantMessageId, pluginId, hookName) 在运行时占用唯一调用槽，再发放 invocationId。此槽独立于审计开关，结清后保留到本次尝试结束。校验返回的执行身份、代次和时限，accepted、failed、timedOut、cancelled 只接纳第一个有效终态。

| 时点 | 宿主判断与后续动作 |
| --- | --- |
| 同步返回或 Promise fulfilled | 处理器返回及结果序列化完毕后，复查执行身份、代次、取消、截止时间与结果类型。验证通过才记 accepted。影响结果的异步操作须纳入返回的 Promise，可直接 return 或使用 await；调用结束即关闭本次桥，脱离返回 Promise 的任务不延长生命周期 |
| context:afterRender 完成 | void 或空 edits 跳过；有效 edits 整批应用到当前候选，下一监听器接着处理。throw、reject、结构错误或超时保留此前文本 |
| run:afterGenerate 返回 void 或草稿 | void 表示处理完成且无新增草稿；有效 OutputDraft 进入本轮暂存。坏返回仅丢弃该次草稿。生成结束后每个有效监听器至多派发一次，宿主收到全部完成或达到各自期限后按确定顺序归并；异常或超时不自动重试有副作用的业务函数 |
| 停止、超时、runner 退出、重复回包 | 主动结清待完成槽，撤销桥；挂起超时覆盖排队和执行。重复响应、旧执行或代次的响应不再采纳。其余插件继续；整轮被取消时跳过后续插件并丢弃整轮草稿 |
| 提交完成 | 宿主再次复查身份与有效代次，写正文、插件记录、有效状态和 run 结果。事务回滚时不发布插件提交事件；成功且解锁后才通知。回调返回成功只表示宿主接受计算结果。主动写入 KV 或文件时已完成的副作用按相应接口语义处理 |

### 按插件审计 Hook 调用

宿主在每个插件 Hook 派发时读取该插件 `settings_json` 中的布尔键 `hookAuditEnabled`，仅在值为 true 时记录调用。关闭时跳过审计摘要构造、正文复制和数据库写入。开启时先以唯一 `invocationId` 插入一行 `pending`，再派发调用。两种公开 Hook 共用此规则。注册、宿主流式匹配 和预算试算均不产生 Hook 审计行。切换开关只影响此后派发的调用。

宿主用完成槽的判定更新同一行，终态为 `accepted`、`failed`、`timedOut` 或 `cancelled`。终态写入只执行带 `invocation_id` 和 `status = 'pending'` 条件的 UPDATE。若原行已清除或结清，影响行数为零，丢弃回包。执行指标存入 `metrics_json`，首项 `durationMs` 用单调时钟记录从派发入队到宿主判定终态的非负毫秒数。派发时该列为 SQL NULL；独占启动将遗留的 `pending` 标为 `interrupted`，无法取得指标时也使用 SQL NULL。最近一次已受理执行即使取消或结算回滚，其已记录的调用仍可查看，直至下次重置成功或记录被清除。开启审计但无法创建起始行时跳过该次监听器并报告存储错误，其余监听器和正文沿用原有失败隔离。

| Hook | 宿主写入 summary_json 的内容 |
| --- | --- |
| `context:afterRender` | `deliveredNodeIds` 为实际交给监听器的节点 ID，保持预设顺序。`changes` 逐条记录实际改动消息的 nodeId、messageIndex、可用的 messageId 以及完整 before、after。相同文本、未改动节点、返回 void 或整批编辑被拒时，均无对应改动项。失败附宿主错误码。 |
| `run:afterGenerate` | 使用标签订阅时，按注册标签记录最终有效匹配条数（含零）；所有监听器均记录是否返回被宿主接纳的 data 草稿，失败附宿主错误码。摘要省略模型原文、捕获内容和草稿值。 |

小饭馆的行动建议插件收到 `context`，读取上一轮建议并改写 m3。审计详情以「压缩前的上下文修改」展示下列摘要。

```json
{
  "deliveredNodeIds": ["main", "characterInfo", "worldInfo", "worldState", "context", "userInput"],
  "changes": [
    {
      "nodeId": "context",
      "messageIndex": 2,
      "messageId": "m3",
      "before": "牛肉面八文一碗。",
      "after": "牛肉面八文一碗。\n\n上次可选行动：[\"来一碗\",\"问问配菜\"]"
    }
  ]
}
```

before 取本次交付给监听器的文本，after 取宿主验证并实际应用的文本。下一个插件再改 m3 时，它的 before 就是上一个插件的 after。若预算阶段随后裁掉 m3，记录仍反映本次修改。交付清单只描述宿主可验证的投递范围。用户据此判断插件行为，无须在插件内部跟踪字段读取或按正文内容裁决。

### 扁平输出协议与流式分流

```text
老板端来一碗面。<sr_ext_actions>["尝一口","问价钱"]</sr_ext_actions>
<sr_ext_state_update>{"path":"coins","value":12}</sr_ext_state_update>
```

宿主按区分大小写的前缀 `<sr_ext_` 暂停正文 SSE。记录为 `<sr_ext_NAME>载荷</sr_ext_NAME>`，NAME 以小写 ASCII 字母开头，后接小写字母、数字或下划线。官方标签包括 sr_ext_actions、sr_ext_state_update 和 sr_ext_vn。开标签支持现有 VN 的带引号属性，读取引号外的右尖括号；载荷可含普通 XML，保留标签不可嵌套。字面保留前缀用实体或载荷格式转义。

| 状态与输入 | 动作及下一个状态 |
| --- | --- |
| 正文中收到普通文本或疑似前缀 | 立即发送确定部分，仅暂存可能跨片的最长前缀和拆开的 Unicode 代理对；前缀失配释放普通文字。正常结束或停止时按既有 finish 约定隐藏尚未排除的半前缀 |
| 收到完整前缀，尚未读完开标签 | 从左尖括号起暂停正文；读取标签名/属性。语法确定非法时放弃此候选标签，释放普通文字并从其后继续搜索（不得漏掉缓冲中下一个合法起点） |
| 完成合法开标签 | 用准确名称查冻结注册表，进入块内；已注册和未知的合法保留块都隐藏 |
| 块内收到同名闭标签 | 按订阅将该块放入宿主匹配队列，随即恢复正文；同一分片内闭标签后的字符必须继续扫描。恢复不等待正则、数据库或插件回包 |
| 错误闭标签、损坏块与中断 | 异名闭标签不恢复公开。未闭块遇到新保留开标签时丢弃坏块，按新块恢复解析；到结束仍未闭合则隐藏其残余，不派发。公开区孤立闭标签视作普通文字 |
| 模型结束 | 对权威快照用同一分离器从头投影，串联所有块外文本，保留原有换行和空格；核对最终块的位置和次序后执行 run:afterGenerate。失败或停止只保存已确认的部分正文，丢弃草稿 |

例如 `店主把面端上桌。<sr_ext_actions>["尝一口"]</sr_ext_actions>窗外的雨停了。` 公开为「店主把面端上桌。窗外的雨停了。」。插件停用、未知合法标签、JSON 解码失败都不影响闭标签后的正文。未闭合块直到终止仍无法可靠区分载荷与后续自然语言，因此剩余部分隐藏。

**热路径。** 只扫描新增字符并保留跨 chunk 的前缀、名称、属性引号、闭标签与偏移状态。避免拼接整段历史再从头搜索。正常完成一遍增量扫描，标签名一次查表，每个闭合记录只进入对应订阅的匹配队列；正则成本取决于具体表达式，单独限时。模型调用保留一份原文，队列以执行 ID 和 UTF-16 半开区间引用记录。队列满时放弃该记录的提前执行，在最终核对时补跑；限制缓存及并发，不丢最终有效记录。应测「闭标签到开始匹配」的延迟和整轮开销，再决定是否需要更复杂的匹配结构。

### run:afterGenerate 的交付与结算

流中每次闭块仅由宿主按声明的标签与正则匹配，可在隔离的匹配器中异步计算捕获组。最终快照修正时宿主重算受影响的匹配。成功生成后将全部最终命中按原文顺序交给同一个 run:afterGenerate，一次完成业务解码和草稿生成。

| 输出 Hook 的匹配选项或执行条件 | 插件得到的结果 |
| --- | --- |
| 省略 match | 一次 `{kind:"text", text}`，包含公开正文和所有隐藏块，只取最终助手文本 |
| `{match:[{tag:"sr_ext_actions"}]}` | 无 body 时直接按完整标签路由，返回每块的 text、payload、start/end、空 captures/groups。适合 JSON、JSONL、XML，无需为取出整块再跑正则 |
| 匹配规则追加 body | body 对完整载荷匹配，接受 i、m、s、u；编号和具名捕获保持原次序，未参与分组为 null。Hit.tag 标明来源标签。Match.text 包含原始开闭标签，位置为完整助手原文 UTF-16 半开区间 |
| 多次命中、无命中或单块失败 | 成功块按最终原文顺序放入 matches，空数组仍触发终态回调。坏包络、正则超时按块记录诊断，不妨碍其他块与订阅者 |
| 权威快照修正、任务迟到 | 缓存仅限本次执行及同一订阅，对比完整记录文本、位置及重复出现的次序；失配的旧计算不能进入最终结果。正常结束可等待最终所需工作至调用期限 |
| stop、供应商错误、length 中止 | 可保存已确认的部分正文，仅成功终态调用 run:afterGenerate。正文被完全隐藏但有合法插件数据时仍保存可寻址的助手条目 |

全文排除 reasoning、工具参数、摘要模型与 Agent 内部请求。终态处理器可返回 data。正式插件结果键为 **(runId, pluginId)**，插件用自己的 JSON 对象组织多个业务字段。一次输出回调最多返回一份草稿，void 表示本次无草稿；同一记录重算不会产生额外提交。状态提议保持插件和行顺序，由宿主在正式事务内裁决。最终可见快照和落库正文使用同一份权威分流结果。

**Agent。** 未来工具调用由插件另行声明工具名、说明和参数 schema，模型工具参数经函数调用进入本轮草稿；不算第三个生命周期 Hook。输出 Hook 的原文是整轮冻结的叙事正文，多次工具响应不会触发重复落库。一个业务插件在 Agent 模式可只注册工具数据入口（按本轮模式选用已声明入口），保留所需的全文或协议块监听；同时使用时应明确单一数据生产者，例如协议块回调只返回 void，草稿由工具维护。用户可用同一预设在裸模型与 Agent 之间切换。第一版验收函数级适配，真实 Agent 执行器另行交付。

## 5. 行动建议执行示例

行动建议既可使用清单里的预设节点，也可处理其他提示词引导的标签。以下示例读取上一条候选助手消息的所属 Run，并返回一项文本修改。

```js
export default {
  "context:afterRender": {
    async handle(ctx, run, api) {
      const node = ctx.nodes.find(n => n.id === "context")
      if (!node) return
      const index = node.messages.findLastIndex(m => m.role === "assistant" && m.runId)
      if (index < 0) return
      const message = node.messages[index]
      const saved = await api.runData.get(message.runId)
      if (!Array.isArray(saved?.items) || !saved.items.length) return
      return { edits: [{
        nodeId: node.id,
        messageIndex: index,
        content: message.content + "\n\n上次可选行动：" + JSON.stringify(saved.items)
      }] }
    }
  },

  "run:afterGenerate": {
    match: [{ tag: "sr_ext_actions" }],
    handle(output) {
      if (output.kind !== "matches") return
      const items = []
      for (const hit of output.matches) {
        let value
        try { value = JSON.parse(hit.payload) } catch { continue }
        if (Array.isArray(value)) items.push(...value.filter(x => typeof x === "string" && x.trim()))
      }
      return { data: { items } }
    }
  }
}
```

以第 4 节样本为例。插件按 m3 携带的 r1 读取旧建议，编辑 context 中下标 2 的渲染文本。本轮 r2 输出的建议与助手正文、有效状态一次结算。解锁后宿主通过会话 SSE 发布 `plugin.runData.committed`，携带 sessionId、runId、pluginId 和本次执行标识。会话侧按 r2 读取已提交的行动建议并将 items 作为 props 传给公开的 ActionList；沿用官方行动建议的会话 SDK 适配。重连时按正在展示的 runId 重查；同一轮重新生成时先清旧结果，防止显示上次尝试的按钮。

## 6. 运行时、存储和状态

**四条沙箱边界。** 安装时绑定完整 pluginId、来源与包摘要。第三方 server JS 在独立 runner 内的隔离 JS 引擎执行，通过 RPC 取得数据或调用桥；不直接 import 到 Server。插件详情在独立 iframe 使用 插件 KV 端口，世界卡导入的组件沿用世界卡的运行环境。桌面、Linux、Android 按各自宿主验证进程/Service 和网络约束。进程隔离要配合文件、套接字和环境隔离才能构成边界。

| 边界 | 宿主实施方式 |
| --- | --- |
| 凭证不过桥 | 模型服务和受信宿主持有密钥、凭据引用、管理令牌和 DB 句柄。插件只获得本次调用的业务数据。此保证针对平台持有的秘密，用户自行写进 prompt 的文本属于上下文 |
| 文件限自有空间 | api.files 在插件专属可写根解析相对路径，包资源只读；用实际文件句柄限制逃逸、链接和竞态。iframe 用资源桥读取。各包文件相互隔离，升级复用该插件工作目录 |
| KV 隔离 | 宿主按完整 pluginId 绑定服务端 api.kv 和详情页 usePluginState。相同 publisher 的不同插件也拥有独立键空间。Run 数据另按当前会话校验，再以 (runId, pluginId) 定位 |
| 首版后端禁网 | 安装注册与 Hook都在禁网 runner 中执行。宿主仅提供预先建立的本地 RPC 通道，桥上无 `api.net.fetch` 或通用请求转发。沙箱阻止插件直接发起 DNS、HTTP、WebSocket 或套接字连接，覆盖公网、局域网、回环和宿主管理接口。模型请求仍由受信宿主发起。详情 iframe 和世界卡组件分别沿用各自的前端隔离边界 |

Run 数据桥绑定当前会话与插件身份。`api.runData.get(runId)` 返回该轮本插件的数据或 null；`getRecord(runId)` 返回版本化记录或 null，用于区分「无记录」与显式 JSON null。同会话历史可批读，提供此桥的会话组件和 Hook 使用相同归属检查。来源消息 ID 只用于识别正文。文件和 KV 的已完成操作按各自语义生效；需随 Run 回滚的结果通过 OutputDraft 返回。

### 插件存储与审计表

一个工作区共用四张插件表。前三张分别保存注册、配置和正式轮次结果，第四张保存用户选择记录的执行审计。以现有 v26 数据库为基线，runs.id 是唯一键，权威轮次状态位于 runs.state。实施时按既有版本策略更新精确 schema；以下为待实施 DDL。

```sql
CREATE TABLE plugins (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  sort_order INTEGER,
  settings_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(settings_json) AND json_type(settings_json) = 'object')
);

CREATE TABLE plugin_kv (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, key)
);

CREATE TABLE plugin_run_data (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  data_version INTEGER NOT NULL CHECK (data_version > 0),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, plugin_id)
);

CREATE TABLE plugin_hook_audit (
  invocation_id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  hook TEXT NOT NULL CHECK (hook IN ('context:afterRender', 'run:afterGenerate')),
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','failed','timedOut','cancelled','interrupted')),
  metrics_json TEXT CHECK (
    metrics_json IS NULL OR (json_valid(metrics_json) AND json_type(metrics_json) = 'object')
  ),
  summary_json TEXT CHECK (summary_json IS NULL OR json_valid(summary_json)),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_plugin_hook_audit_plugin_time
  ON plugin_hook_audit(plugin_id, created_at DESC, invocation_id DESC);
CREATE INDEX idx_plugin_hook_audit_run ON plugin_hook_audit(run_id);
```

| 表 | 一行示例（按上述列顺序，JSON 列展示解码后的值） | 读写语义 |
| --- | --- | --- |
| plugins | `("sillyrealms/action-suggestions", "1.0.0", 1, 10, {"hookAuditEnabled":true})` | 当前工作区选用 1.0.0，已启用，排序值 10，Hook 执行审计已开启。顺序按数值升序，NULL 排在显式顺序之后，同序按 id 排。publisher 取自 id 并核对安装身份；清单元数据来自所选包。卸载删除这一行 |
| plugin_kv | `("sillyrealms/action-suggestions", "maxItems", 3, 2, 1780000000000)` | 此插件的建议数量为 3。相同键名可在不同插件独立使用；revision 用于单键并发写入 |
| plugin_run_data | `("r2", "sillyrealms/action-suggestions", 1, {"items":["尝一口面","问店主"]}, 1780000000100)` | data_version 标识这份 JSON 的格式，插件更新且格式未变时仍可直接读取 |
| plugin_hook_audit | `("inv-17", "s1", "r2", "sillyrealms/action-suggestions", "context:afterRender", "accepted", {"durationMs":7}, {"deliveredNodeIds":["context"],"changes":[]}, 1780000000100)` | 本次调用耗时 7 ms，交付了 context 节点，文本改动列表为空 |

`plugins.settings_json` 保存宿主管理的逐插件设置，默认值为 `{}`。管理页按插件 ID 原子更新单个键：开启时将 `hookAuditEnabled` 写为 JSON 布尔值 true，关闭时移除该键，保留同一对象中的其他设置。缺省表示关闭。升级保留整个设置对象，卸载随注册行删除，重装使用默认值。插件自己的配置仍通过 plugin_kv 读写。审计行的插件身份取自宿主派发记录，session_id 由所属 Run 确定，created_at 是派发时的 Unix 毫秒。卸载保留既有审计，可从宿主管理页按历史插件 ID 查看和清除。清除操作删除对应行，在途调用的终态只更新原行，无法重建已清记录。删除 Run 或会话时随 Run 级联清理。审计内容仅由经过管理鉴权的宿主接口读取，插件桥、会话 SSE 和普通日志均不转发这些原文。

**版本与保留。** 四张插件表中仅 plugins 保存软件版本。plugin_kv 与实现版本无关；plugin_run_data.data_version 用于解释历史数据格式。审计记录可还原该次实际修改，但无法仅靠该行追溯当时代码版本，展示历史时禁止用当前版本回填。卸载删除注册行；Run 数据与审计只对 runs 建级联外键，以支持独立卸载和尾删 Run。

**后续清理插件数据。** 管理页按完整 pluginId 列出配置 KV、私有文件、Run 结果和审计记录，包括已卸载插件。用户选择范围、预览影响并确认后，宿主暂停该插件调用与写入，撤销在途令牌和详情端口，在插件锁下清除所选数据。文件先移到临时回收目录，数据库删除失败可恢复，成功后回收文件；清理可幂等重试。仅删除所选插件的附加数据，保留会话正文、历史 Run、既有世界状态、其他插件的数据及已安装代码。已卸载且数据全部清空时可释放来源绑定。本期落实可按插件独立定位与删除的数据结构，清理页面列为后续任务。

**Run 数据由宿主清理。** 重新生成沿用 runId。宿主持有本轮写许可，在重置 Run 的同一事务中，按 run_id 删除 plugin_run_data 和 plugin_hook_audit 的全部旧行，重置本轮计量、复制直接前驱的状态并预留新助手 ID。清理覆盖停用、已卸载及已关闭审计的插件。重置事务回滚时，旧结果和审计一起保留。提交后，通过现有的新执行事件使组件缓存失效，组件按原 runId 重查；后续只记录本次实际派发且开启审计的调用。新尝试停止、失败或没有草稿时，旧结果也已清除。

删除 Run（含尾删及删除会话）时，两张表通过外键随 Run 级联删除。重做和删除均由宿主完成，无需派发插件清理 Hook。插件将需要随轮次清理的数据通过 OutputDraft 交给宿主，配置 KV 和私有文件按插件跨轮保留。宿主继续按执行身份拒绝过期草稿，审计终态按调用 ID 更新原行。

**待决问题：状态更新插件如何向宿主提交变更。** 候选包括 Hook 返回字段 `stateUpdates` 和宿主桥方法 `api.state.propose(...)`。本版暂不确定公开签名。插件负责 prompt、匹配规则和解码逻辑，宿主负责校验及写入 `runs.state`。宿主继续拥有状态域、本轮允许更新的状态根、已有路径、值类型、逐行接受/拒绝、继承和最终事务。允许修改提示词不会改变已声明的存储类型或状态归属。Hook 的投递与状态写入资格分别判断：即使能接收状态块，本轮未授权的根仍逐行拒写；空根集合不导致跳过该插件其他 Hook。该提议通道复用同一套领域校验，无需识别“官方插件 ID”才能调用。多个提议按稳定顺序在同一暂存状态上应用，宿主记录逐行结果，仅在提交后发布实际变化。关掉叙事状态更新插件仍可开局初始化和读取世界状态。

**提交顺序。** 宿主流中异步匹配 → 冻结输出和核对匹配 → 终态插件回调 → 准备正文和各插件草稿 → 复核 run、tip、预留 assistant ID、写许可和取消状态 → 单次同步 SQLite 事务 → 释放锁 → SSE。事务内没有插件 RPC。新存档以 Run 归属保存插件输出，安装前的轮次没有插件结果。stdout、诊断和 SSE 避免意外记录整个 prompt、模型原文或实际凭证。

## 7. 迁移、发布与目录

- 在 v5 预设之上显式引入插件节点，保留已有系统、上下文及自定义节点的顺序与用户提示词。插件安装后按声明提供新节点。
- 状态、行动建议和 VN 的提示与解码分别放在官方插件内。以完整标签、空结果、部分有效数据、坏标签和 VN XML 做回归。VN 插件随包提供 XML 编译器和播放器，通过公开组件展示已提交的场景。历史已提交正文原样读取。节点启停控制提示词，启用的插件仍可接收已注册标签。
- 在 `usecases/narrative/` 新建插件协议分流器，供 model-call.ts 的增量和最终快照共用。遇保留前缀暂停正文，同名闭标签结束后恢复。宿主按标签路由，插件解码业务内容。完整任务见[实施清单](SR全局可编程插件系统实施任务.md)。

以下是实施时的计划范围，本次交付仅为设计文档。

```text
SillyRealms/
├── packages/sr-plugin-sdk/                         [新增] 披露清单、详情页 usePluginState、叙事 Hook 与 Run 桥契约
├── packages/{sr-sdk,sr-ui-compiler}/               [修改] 插件预设类型、组件导出和读取接口
├── data/initial/{manifest.json,plugins/}           [修改/新增] 四个官方发行包及默认配置
├── apps/server/src/
│   ├── infrastructure/{plugin-runtime,database}/   [新增/修改] 禁网沙箱、正则执行、四张插件表与逐插件审计开关
│   ├── usecases/plugins/                           [新增] 安装校验、GitHub 更新检查与覆盖、公开组件解析和调用审计
│   ├── usecases/plugins/clear-data.ts               [后续新增] 按插件清除所选数据
│   ├── modules/{presets,plugins,sessions,state}/   [修改/新增] 节点、身份、存储和领域结算
│   ├── usecases/context/                           [修改] 恢复边界、压缩前渲染节点、组装与诊断
│   ├── usecases/narrative/                         [修改] 正文流、输出冻结、停止与一次结算
│   ├── usecases/narrative/stream-splitter{,.test}.ts [新增] 与 model-call.ts 同级，分流正文和插件协议块
│   └── routes/                                     [修改] 安装与 OTA、审计开关与查询清除、Run 数据和插件事件
├── apps/web/src/app/{App,AppShell}.tsx             [修改] 插件页路由、侧栏和抽屉入口
├── apps/web/src/features/plugins/                  [新增] 已安装列表、插件详情、GitHub 安装、更新提示、审计记录查看与 setting 配置
├── apps/web/src/{features/presets,stage-host}/     [修改] 预设管理、会话组件与公开引用加载
├── apps/{desktop,android}/、scripts/、deploy/       [修改] 各端打包、安装和出口隔离
└── docs/{runtime,sdk,reference}/、AGENTS.md         [修改] 实施验收后记录正式协议与迁移说明
```
