import defaults from './defaults.json';

function actionLimit(value) {
  return Number.isInteger(value) && value >= 1 && value <= 5 ? Math.min(value, 4) : defaults.maxItems;
}

function actionBlock(items) {
  const json = JSON.stringify(items).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return '<sr_ext_actions>' + json + '</sr_ext_actions>';
}

export default {
  'plugin:installed': {
    async handle(SRApi) {
      for (const [key, value] of Object.entries(defaults)) {
        if (await SRApi.kv.get(key) === undefined) await SRApi.kv.set(key, value);
      }
    },
  },
  'context:afterRender': {
    async handle(ctx, run, SRApi) {
      const edits = [];
      const limit = actionLimit(await SRApi.kv.get('maxItems'));
      const input = ctx.nodes.find(node => node.id === 'userInput')?.messages[0];
      if (input) {
        const instruction = `请在本轮正文结束后另起一行，用 <sr_ext_actions> 和 </sr_ext_actions> 包住一个 JSON 字符串数组，每个元素是一条符合当前剧情、可由玩家采取的下一步行动，最多 ${limit} 条。`;
        edits.push({nodeId: 'userInput', messageIndex: 0, content: input.content + '\n' + instruction});
      }

      const history = ctx.nodes.find(node => node.id === 'context');
      const index = history?.messages.findLastIndex(message => message.role === 'assistant' && message.runId) ?? -1;
      const message = history?.messages[index];
      if (!message || /<sr_ext_actions(?:\s[^>]*)?>[\s\S]*?<\/sr_ext_actions>/.test(message.content)) return {edits};

      const saved = await SRApi.runData.get(message.runId);
      let items = saved?.items;
      if (!Array.isArray(items) || !items.length) {
        const lines = await SRApi.kv.get('formatExample.' + limit);
        items = Array.isArray(lines) && lines.length <= limit &&
          lines.every(item => typeof item === 'string' && item.trim()) ? lines : [];
      }
      if (items.length) {
        edits.push({nodeId: history.id, messageIndex: index, content: message.content + '\n\n' + actionBlock(items)});
      }
      return {edits};
    },
  },

  'output.afterGenerate': {
    async handle(output, run, SRApi) {
      const valid = [];
      for (const hit of output.text.matchAll(/<sr_ext_actions(?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?>([\s\S]*?)<\/sr_ext_actions>/g)) {
        let value;
        try {
          value = JSON.parse(hit[1]);
        } catch {
          continue;
        }
        if (Array.isArray(value))
          for (const item of value) if (typeof item === 'string' && item.trim()) valid.push(item.trim());
      }
      if (!valid.length) return;
      const limit = actionLimit(await SRApi.kv.get('maxItems'));
      const items = valid.slice(0, limit);
      await SRApi.runData.save({ items });
      await SRApi.events.emit('actions.ready', { items });
    },
  },
};
