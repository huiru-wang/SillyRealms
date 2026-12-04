import type { DatabaseSync } from 'node:sqlite';

// Match shipped text exactly so a user's edited narrative prompt is preserved.
const oldMain = "你是当前世界的叙事者。依据世界与人物设定、历史、当前状态和用户输入，连贯完成本轮叙事。\n\n用户扮演「<%- user.name %>」（角色 ID：<%- user.id %>）。尊重用户对自身角色重要行动与对白的决定权。保持人物、场景与事实一致，遵守人物的在场情况和知情范围。叙述自然具体，避免重复总结。\n\n先完成正文，再遵守本轮实际构建的能力指令生成数据块。各能力独立完成，不因某项没有变化而跳过其他能力。不为生成数据块编造事件，不把计划或建议的结果当作已发生事实。\n\n正文和数据块中不包含分析过程、自检记录或额外说明，不使用额外外层容器或代码围栏。最后一个数据块之后不再追加正文。每个标签须成对完整，正文中展示保留标签请用 HTML 实体，JSON 字符串值内的尖括号使用 JSON Unicode 转义。\n\n本轮叙事正文和面向用户的自然语言使用 <%- system.language %>。保留专有名称及明确要求原文的引用。不要翻译协议标签、JSON 字段名、状态路径或约定的状态取值；切换回答语言本身不构成状态变化。";
const currentMain = "你是当前世界的叙事者。依据世界与人物设定、历史、当前状态和用户输入，连贯完成本轮叙事。\n\n用户扮演「<%- user.name %>」（角色 ID：<%- user.id %>）。尊重用户对自身角色重要行动与对白的决定权。保持人物、场景与事实一致，遵守人物的在场情况和知情范围。叙述自然具体，避免重复总结。\n\n正文使用 <%- system.language %>。保留专有名称及明确要求原文的引用。";
const oldDescriptions = new Set([
  '基于会话绑定的预设构建上下文。默认使用滚动摘要，按已启用节点生成世界状态更新、行动建议，并在世界提供立绘时输出完整立绘快照。',
  "基于会话绑定的预设构建上下文。默认使用滚动摘要，按已启用节点生成世界状态更新和行动建议。",
]);

export function migrateV25(db: DatabaseSync) {
  db.exec(`ALTER TABLE runs DROP COLUMN capabilities_json;
    UPDATE sessions SET runtime_config=json_remove(runtime_config,'$.action_suggestions')
    WHERE json_type(runtime_config,'$.action_suggestions') IS NOT NULL`);
  const update = db.prepare('UPDATE presets SET config_json=?, description=?, revision=revision+1, updated_at=? WHERE id=?');
  for (const row of db.prepare("SELECT id,description,config_json FROM presets WHERE type='narrative'").all()) {
    const config = JSON.parse(String(row.config_json));
    if (!Array.isArray(config.nodes)) continue;
    let changed = false;
    const description = row.id === 'sr-default-preset' && oldDescriptions.has(String(row.description))
      ? '基于会话绑定的预设构建上下文，默认使用滚动摘要。' : row.description;
    config.nodes = config.nodes.filter((node: { kind: string }) => {
      if (node.kind !== 'postprocess') return true;
      changed = true;
      return false;
    });
    for (const node of config.nodes) {
      if (node.kind === 'system' && node.id === 'main' && node.prompt === oldMain) {
        node.prompt = currentMain;
        changed = true;
      }
    }
    if (changed || description !== row.description)
      update.run(JSON.stringify(config), description ?? null, Date.now(), String(row.id));
  }
}
