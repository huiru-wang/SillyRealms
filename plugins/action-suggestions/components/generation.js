// Only fields that can change model input invalidate a generation.
function source(session) {
  const config = session?.runtimeConfig;
  if (session?.status !== 'idle' || !session.latestRunId || !config?.agentId || !config.apiModelConfigId) return null;
  return JSON.stringify([session.latestRunId, config.agentId, config.apiModelConfigId, config.thinkingLevel]);
}

async function generate(agent, agentId, input, maxOutputTokens, signal) {
  signal.throwIfAborted();
  if (typeof input !== 'string' || !input.trim() || input.length > 100000) throw Error('INVALID_TEXT');
  const result = await agent.execute({
    agentId, threadId: 'main', input, options: {maxOutputTokens},
  }, {signal});
  signal.throwIfAborted();
  return result.finishReason === 'stop' ? result.text : null;
}

function suggestions(text, invalidResult) {
  const body = text.trim();
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(body);
  let items;
  try { items = JSON.parse(fenced ? fenced[1] : body); } catch { throw Error(invalidResult); }
  if (!Array.isArray(items) || !items.length || !items.every(item =>
    typeof item === 'string' && item.trim() && !/[\r\n\u2028\u2029]/u.test(item.trim())))
    throw Error(invalidResult);
  return [...new Set(items.map(item => item.trim()))];
}

function prediction(text) {
  const line = text?.trim();
  if (!line || line.length > 100000 || /[\r\n\u2028\u2029]/u.test(line)) return null;
  if (/^(?:[/{\[]|```|~~~|[-*+#•]\s|\d+[.)、]|"(?:[^"\\]|\\.)*"$)/u.test(line)) return null;
  return line;
}

export default function generation() { return {source, generate, suggestions, prediction}; }
