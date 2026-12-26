# VN v2 指令表

[主协议](README.md) · [验收与旧稿对照](conformance.md) · [《一碗春雷》](examples/spring-thunder.xml)

`call` 只接受下表 16 个单词短名，大小写敏感。变体由参数选择。基础标签直接写，不能作为 fn。所有参数平铺为 XML 属性，未列字段一律非法。作品只能排列指令并引用素材，不能添加实现、定义组合、指定执行路径或传入表达式。

## 1. 读表规则

| 记法 | 约束 |
|---|---|
| 页、段、行 | 页首、独立 act 内、char 或 narration 行内。“全”表示三处 |
| S、P | S 到达即写持续目标，恢复只取有效目标。P 是单次事件，结束回到当前基准，补全、定位和恢复不补发 |
| 等、并、汇 | “等”指等当前有限动作完成。“并”指并行继续。“汇”指可并行但默认在正文前汇合。段的最后统一等此前有限动作 |
| W | 可写 wait，仅 true 或 false。省略采用该行默认。true 等本动作，false 立即继续。两者都不改变显式 `<wait/>` 的集合 |
| T | 包含 W，另可写 duration=360、ease=out。ease 取 linear、in、out、in-out，只约束过渡趋势 |
| 必填与默认 | 裸字段必填，问号可省，等号给默认。整体替换重用默认，局部更新保留未写字段。只有 T 接受 ease |
| 数字 | 十进制定点，整数部分为 0 或非零数字开头的数字串，可有前置负号及小数点后至少一位数字。整数不能带小数。禁止空白、单位、指数、NaN、Infinity，越界不截断 |
| U、D、ms | U 为 0…1，D 为 −1…1，区间含端点。duration 均为 0…10000 整数毫秒，0 当场结算。强度 0 不删除状态。pause 单独限值 |
| 人物 | char 为 character ID，sprite 必须属于该人。仅在对白行内，show 和带 char 的调用可省 char，取当前说话人。显式 char 可指听者。页首、段内、旁白必须写 char，不从下一句、焦点或最近出场推断 |
| 坐标 | 取景前安全构图区左上 (0,0)、右下 (1,1)，向右、下为正。位置 x、y 为 U，演员锚点为脚底，道具用素材锚点，缺省中心。摄影偏移另计 |
| 布局 | position 取 left、center、right。depth 取 far、mid、near，由远及近。命名站位和数值布局互斥 |
| 目标 | screen 是构图区中心。actor:ID、prop:ID 分别要求当前在场的人物、道具。只解析首个类别前缀，余下 ID 精确匹配。target 不采用 char 的省略规则 |

W 与 T 对所有位置使用相同规则。每条带 W 的指令只能等待自己产生的有限部分，包括交叉淡化、短音和姿态过渡。音乐、环境声、天气与待机循环不参与等待。除显式重建（scene 和同名 prop show）外，无变化的 S 不重启动画或音轨，已在执行的同目标动作仍属原节点。相同 P 的不同源节点仍各触发一次。

## 2. 基础标签

| 标签 | 位置与默认 | 参数 | 提交、冲突与清除 |
|---|---|---|---|
| `background` | 页、段 · S 等 | id 背景，transition=fade，T | 只替换背景，同图不闪烁。fade 淡入、iris 圆形揭幕、dissolve 叠化、cut 立即切换 |
| `scene` | 页、段 · S 等 | id 背景，transition=fade，T | 转场同上。同图也重置场景，撤销旧场景有限动作和 P，清人物、道具、环境声，镜头、焦点、光照、天气、倍率回初值，配乐通道独立保留。无效背景跳过整条切场，避免清空后只剩空白 |
| `show` | 页、段 · S 新登场汇，在场换图或姿态并，在场改站位等 | char，sprite?，position?，enter?，idle?，T | 新登场必需有效 sprite，创建唯一人物实例。已有实例按字段更新，position 清除数值坐标。enter 仅新登场可用 |
| `show` | 行 · S 并 | char 按上节，sprite?，idle?，T | 必须在场且至少写 sprite、idle 之一。不得登场、改位置、改深度或指定 enter。换图不改变实例、焦点或其他通道 |
| `hide` | 页、段 · S 汇 | char，exit?，T | 立即移除人物及绑定动作，退场只用旧形象的冻结副本。已离场无操作。重入重新给图并分配新代次 |
| `music` | 全 · S 并 | id 配乐，volume=1 U，T。或 stop="true"，T | 独立单曲循环。换曲交叉淡化，同曲只改音量，停止清空，恢复最终曲目与音量。两种写法互斥，停止不带音量，空轨停止无操作 |
| `sound` | 全 · P 并 | id 短音，volume=1 U，pan=0 D，W | 一次播放，左负右正，允许重叠。等到音尾、停止、拒播、失败或有限超时时结算，最迟离开单元停止 |
| `pause` | 全 · 定时停顿 | ms 必填，1…5000 整数 | 从到达起停指定时长，允许点击跳过，无状态，不接受 wait 属性 |
| `wait` | 全 · 等集合 | 无 | 只等本单元已启动且未结算的有限动作，不增加固定延迟 |
| `call` | 见下表 | fn 和对应行的参数 | 使用该行的目标、时钟和清除规则，无额外参数 |

首次 show 默认 center、mid、breathe，轻微上浮淡入。enter 另取 from-left、from-right。exit 默认轻微下沉淡出，另取 to-left、to-right。idle 取 breathe、sway、still，still 停止待机。同一 show 的多个有效字段同步启动，等待时以该次最后一个有限过渡结算为准。立绘单独失败只舍弃换图，新登场失败则不创建。`char` 的 sprite 仅是进正文前的立即换图，使用同一在场与归属规则。

## 3. 全部内置调用

### 人物与摄影

| fn | 位置与默认 | 参数 | 结果、覆盖与恢复 |
|---|---|---|---|
| `move` | 全 · S 等 | char，position? 或 x?、y?，depth?，T | 在场人物改变布局。x、y 成对，不能搭配 position，可仅改深度，至少改一项。保留其他通道。恢复最终布局，离场清除 |
| `react` | 全 · P 并 | char，type 取 hop/tilt/nod，strength=0.5 U，duration=480，W | 在场人物轻跳、歪头、点头。每人一个身体动作，后者替换前者，结束回当前基础姿态，移动与待机继续 |
| `emote` | 全 · P 并 | char，type 取 surprise/anger/joy/sweat/question，strength=0.5 U，duration=850，W | 在场人物头部符号，跟随人物并避开脸和文字。每人一个符号，可与身体动作并存 |
| `camera` | 全 · S 等 | shot 取 wide/medium/near/close，target=screen，x=0 D、y=0 D，T。或 shot="reset"，T | 取景整体替换，目标可为在场人物或道具，偏移以半个构图区为 1。reset 只接受 T 附加参数，同时恢复 wide、screen、零偏移和 auto 默认焦点。恢复最终取景及跟随关系 |
| `focus` | 全 · S 并 | target 取 auto/all/actor:ID/prop:ID，strength=0.6 U，T | 独立替换焦点策略。auto 跟随在场说话人，否则全清晰。all 始终全清晰。恢复策略后按目标页重新求焦点 |
| `shake` | 全 · P 并 | strength=0.4 U，axis=both 可选 x/y/both，duration=350，W | 单一镜头震动，覆盖后回正，不移动阅读与输入控件 |
| `cutin` | 全 · P 等 | char，sprite，crop=eyes 可选 eyes/face/upper，duration=950，W | 单一临时眼部、脸部或上身特写，允许画外人物，仍须验证归属。不创建演员，结束露出原构图 |

wide 展示空间，medium 展示人物关系，near 以半身为主，close 突出脸部或道具。目标移动时镜头跟随，必要时扩大可视范围以保留重要物件。跟随对象销毁时改用 screen，保留景别及偏移。指向被销毁目标的焦点回到 auto，独立有效焦点保留。同名重建不会自动重新跟随。reset 使原取景与对焦过渡一并结算，不更改站位。

### 光照与环境

| fn | 位置与默认 | 参数 | 结果、覆盖与恢复 |
|---|---|---|---|
| `light` | 全 · S 并 | tone 取 neutral/cool/warm/dusk/night/sepia，strength=0.6 U，T | 单一光照整体替换。neutral 恢复原色，不影响声音和天气。恢复所选色调和强度 |
| `weather` | 全 · S 并 | type 取 rain/snow/fog/leaves/none，density=0.5 U，wind=0 D，T | 单一天气整体替换，风向左负右正。none 清空，不隐含雨声。恢复天气参数，不重置倍率 |
| `flash` | 全 · P 并 | tone=white 可选 white/gold/blue/red，strength=0.4 U，duration=240，W | 单次明暗脉冲，占独立闪光通道。连续闪光可受安全限制，抑制后立即结算 |
| `burst` | 全 · P 并 | type 取 spark/splash/steam/petal/dust，target=screen，strength=0.5 U，duration=950，W | 在屏幕中心或当前对象锚点释放一次粒子，触发后脱离锚点，允许叠加。离页、段结束或切场清空 |
| `speed` | 全 · S 并 | rate 必填，十进制 0…2，T | 单一环境运动倍率。0 冻结，1 恢复，2 双速。当前只影响天气运动，不影响天气淡变、其他有限动作、粒子、人物、声音、显字或等待。无天气仍保留倍率，恢复同值 |

### 道具、声音与题字

| fn | 位置与默认 | 参数 | 结果、覆盖与恢复 |
|---|---|---|---|
| `prop` | 全 · S，show/hide 并，move 等 | id 局部 ID，op 取 show/move/hide，T，另见下表 | 同一 ID 的道具由 op 决定增改删，恢复有效实例、素材、布局与顺序 |
| `pulse` | 全 · P 并 | id 在场道具，type 取 spin/bounce/glow，strength=0.5 U，duration=650，W | 每物件一个短暂旋转、弹跳或发光，结束回当前基准姿态，移除时取消 |
| `ambient` | 全 · S 并 | id 声音，volume=0.5 U，T。或 stop="true"，T | 单独的循环环境声。换声交叉淡化，同声只改音量。停止与 id、volume 互斥，空轨停止无操作。恢复最终曲目与音量，scene 清空 |
| `caption` | 全 · P 并 | text 非空白纯文本，place=center 可选 center/top/side，duration=1500，W | 单一短暂题字，后者覆盖前者。不占正文偏移、页数或日志，关掉仍能读懂 |

| prop 的 op | 附加参数和语义 |
|---|---|
| show | asset 必填，引用 image。x=0.5、y=0.5、opacity=1 均为 U，depth=mid，size=0.2，angle=0。创建或整体替换，同名替换结束旧实例及其绑定，按新建排序 |
| move | 仅在场可用。可改 x、y、depth、size、angle、opacity 中任意非空子集，允许只改一轴。保留未写字段、素材、实例与排序 |
| hide | 不接受其他业务字段。立即删除目标并取消依附动作，退出过渡只用旧画面。不存在时无操作 |

size 为图宽占构图区短边的比例，取 (0, 2]，保持宽高比。angle 为顺时针角度，取 [−3600, 3600]，按数值差插值，从 0 到 720 为两圈。透明、零强度和冻结都不等同于删除。

## 4. 冲突和清理

1. 按源序写入，只有已到达的有效写入可覆盖旧操作。人物分登退场、布局、立绘、待机、身体反应、情绪通道。道具布局与 pulse 分开。其余按表中单一通道分别持有。不同对象或通道可并行。相同通道新动作从当前呈现值过渡到新目标，先结算旧动作，不能让旧回调覆盖新目标。独立短音和粒子按源节点并存，受媒体预算约束。
2. S 保留至明确覆盖、删除、所属目标销毁或重置。P 不进入快照，效果终止、绑定目标销毁、单元结束或实例撤销取最早者。失效、超时和减少动效按[播放规则](README.md)释放等待。持续声道音量乘用户偏好，静音不影响逻辑目标。停止两轨分别写 `<music stop="true"/>` 和 `<call fn="ambient" stop="true"/>`。
3. 从底到顶合成背景、人物和道具、临时画面、阅读和建议、控件。人物和道具先按深度，同深度焦点对象靠前，再按建立次序后建者在前。更新保留次序。灯光、天气与题字不可遮蔽关键文字和输入。
4. 播放器内部只需固定指令约束、带源位置的有序操作、持续目标和有限动作句柄。句柄支持暂停、恢复、立即结束、取消及释放，终止后恢复无效。渲染只接收解析好的素材、目标、时钟、偏好和撤销信号。静态呈现不创建 P。替换绘制技术不能改变源序、触发点或恢复结果。

## 5. 两个演出片段

以下片段与[完整剧本](examples/spring-thunder.xml)第一章一致，均可直接按源序阅读。

```xml
<act>
  <call fn="flash" tone="blue" strength="0.55"/>
  <pause ms="80"/>
  <call fn="shake" strength="0.55"/>
  <pause ms="40"/>
  <sound id="thunder"/>
  <wait/>
</act>
```

第 0、80、120 ms 分别闪光、轻震、响雷。独立段让雷击先演完，随后鸟儿才进场。旧稿与正文并行的延迟效果改为显式停顿，雷声长度会影响段尾。跳段不补响，雨、灯光和环境声不变。

```xml
<call fn="prop" op="move" id="coin" y="0.46" angle="360" duration="240"/>
<call fn="prop" op="hide" id="coin" duration="0"/>
<sound id="tick"/>
<call fn="prop" op="show" id="caught" asset="caught-sticks" size="0.78" y="0.46" duration="320" wait="true"/>
<call fn="pulse" id="caught" type="bounce" duration="280"/>
```

前页已放置 coin。铜钱转一圈下移，接着撤下，响一声并换成竹筷夹钱的静态结果图，最后轻弹。恢复仅有 caught，下一页明确移除并恢复雨速。此法保留接住的结果，省去逐根筷子瞬合、碰撞轨迹和沿碗沿旋转的专用动画。没有茶碗路线或隐藏的作品实现。
