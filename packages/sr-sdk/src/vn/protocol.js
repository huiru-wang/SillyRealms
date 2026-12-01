// VN v1 compiler: SRVN.compile({xml, characters, resources}, {resolveAsset}) -> {title, pages}.
// This module reads XML and returns plain data. It never creates images, plays audio or starts animations.
(() => {
  function catalog(items) {
    const map = new Map();
    for (const item of items) {
      if (typeof item?.id !== 'string' || !item.id.trim() || map.has(item.id)) throw Error('目录中的 ID 必须非空且唯一');
      map.set(item.id, item);
    }
    return map;
  }
  function compile({ xml, characters = [], resources = [] }, { resolveAsset = ref => ref } = {}) {
    if (typeof xml !== 'string' || /<!DOCTYPE/i.test(xml)) throw Error('请输入 VN v1 剧本');
    const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
    if (root.tagName !== 'vn' || root.namespaceURI || root.getAttribute('version') !== '1') throw Error('无效的 VN v1 剧本');
    const names = catalog(characters), assets = catalog(resources);
    function asset(id, type, owner) {
      const item = assets.get(id);
      if (!item || item.type !== type || (type === 'sprite' && item.characterId !== owner)) return null;
      try {
        const ref = resolveAsset(item.asset, item);
        if (typeof ref !== 'string' || !ref.trim()) return null;
        const url = new URL(ref, document.baseURI);
        if (['https:', 'http:', 'file:', 'blob:'].includes(url.protocol) || /^data:(image|audio)\//i.test(ref)) return url.href;
      } catch { /* Optional media may be unavailable. */ }
      return null;
    }

    const pages = [], actors = new Map();
    let background = null, music = null, changes = [], cues = [];
    function show(node, id, dialogue) {
      const old = actors.get(id);
      if (!names.has(id) || (dialogue && !old)) return;
      const spriteId = node.getAttribute('sprite') ?? old?.spriteId;
      const url = asset(spriteId, 'sprite', id);
      if (!url) return;
      const position = node.getAttribute('position'), idle = node.getAttribute('idle');
      const actor = { id, name:names.get(id).name || id, spriteId, url,
        position:!dialogue && ['left','center','right'].includes(position) ? position : old?.position ?? 'center',
        idle:!dialogue && ['sway','breathe'].includes(idle) ? idle : old?.idle ?? 'breathe' };
      actors.set(id, actor);
      if (old) changes.push({ type:'update', actor });
      else changes.push({ type:'enter', actor, direction:node.getAttribute('enter') });
    }
    function addCue(node, at) {
      if (node.namespaceURI) return;
      if (node.tagName === 'sound') {
        const url = asset(node.getAttribute('id'), 'sound');
        if (url) cues.push({ type:'sound', at, url });
      } else if (node.tagName === 'fx') {
        const target = node.getAttribute('char'), motion = node.getAttribute('name');
        if (actors.has(target) && ['hop','nod','tilt'].includes(motion)) cues.push({ type:'fx', at, target, motion });
      }
    }
    for (const node of root.children) {
      if (node.namespaceURI) continue;
      const id = node.getAttribute('id'), char = node.getAttribute('char');
      switch (node.tagName) {
        case 'background': {
          const url = asset(id, 'background');
          if (url && url !== background) {
            background = url;
            changes.push({ type:'background', url, transition:node.getAttribute('transition') ?? 'fade' });
          }
          break;
        }
        case 'music': music = asset(id, 'music') || music; break;
        case 'sound': addCue(node, 0); break;
        case 'show': show(node, char, false); break;
        case 'hide':
          if (actors.delete(char)) changes.push({ type:'exit', id:char, direction:node.getAttribute('exit') });
          break;
        case 'char':
        case 'narration': {
          const children = Array.from(node.childNodes);
          const line = children.filter(n => n.nodeType === 3 || n.nodeType === 4).map(n => n.nodeValue).join('');
          if (!line.trim()) break;
          const speaker = node.tagName === 'char' && names.has(id) ? id : null;
          if (speaker && node.hasAttribute('sprite')) show(node, speaker, true);
          let at = 0;
          for (const child of children) {
            if (child.nodeType === 3 || child.nodeType === 4) at += child.nodeValue.length;
            else if (child.nodeType === 1) addCue(child, at);
          }
          pages.push({ text:line, speaker, speakerName:names.get(speaker)?.name || '旁白',
            background, music, actors:Array.from(actors.values()), changes, cues });
          changes = []; cues = [];
          break;
        }
      }
    }
    if (!pages.length) throw Error('剧本中没有可读的对白或旁白');
    return { title:root.getAttribute('title') || '视觉小说', pages };
  }
  if (typeof window !== 'undefined') window.SRVN = Object.freeze({compile});
})();
