# 3.1 建立 world.json 并填写基本信息

从原卡顶层字段、作者说明、卡图和本次发行信息取值。复制[空白模板](../../templates/world.json)到作品源码根目录；其中的空值仅用于起草。续作或重打包先核对既有稳定 ID 和发行记录。

| 字段 | 填写方法 |
|---|---|
| `spec_version`、`data` | 根对象使用 SR 格式版本字符串 `"0.7"`，作品字段放在 `data`。 |
| `data.id`、`data.name` | 用原作显示名称；世界 ID 首次生成后长期保留，匹配 `^[a-z0-9][a-z0-9_-]{0,127}$`。 |
| `data.tags`、`data.cover` | 沿用原标签。有封面时将图像放入 `assets/` 并添加 `cover` URI，或沿用可访问的原图地址。缺失的可选字段可省略。 |
| `data.publication.authors`、`creator_notes` | 核对作者、二创或迁移署名及可选作者 URL。authors 至少一项，每项含 name；作者说明保留原意。署名来源不足时列为待确认。 |
| `data.publication.release` | 填 SR 发行版的 version（三段数字）、published_at（带时区的 ISO 时间）、notes（本次发行说明）。分开记录原卡版本与本次发行版本。已有作品主页、HTTPS 更新目录时再填 publication.homepage、update_url。 |

完成时检查基本信息的来源、ID 格式和封面路径。此时角色、开局数组可以为空；3.3 至 3.5 完成真实内容和相互引用后再做整卡校验。必填署名或发行字段仍空时记录在对应表，发布前补齐。
