// Shared by the isolated session frame and the offline HTML example. Mount <sr-galgame> and call load(scene, { resolveAsset }).
(() => {
  if (typeof customElements === 'undefined' || customElements.get('sr-galgame')) return;
  const template = document.createElement('template');
  template.innerHTML = `
    <style>
      :host { display:block; min-width:0; color:var(--vn-text,var(--sr-story-text, CanvasText)); font:inherit; }
      * { box-sizing:border-box }
      [hidden] { display:none!important }
      .player { --surface:var(--vn-surface,var(--sr-story-surface,Canvas)); --ink:var(--vn-text,var(--sr-story-text,CanvasText));
        --line:var(--sr-story-line,color-mix(in srgb,currentColor 18%,transparent));
        --muted:var(--sr-story-muted,color-mix(in srgb,currentColor 70%,var(--surface)));
        --accent:var(--vn-accent,var(--sr-story-accent,var(--ink)));
        background:var(--surface); border:1px solid var(--line); border-radius:16px; overflow:clip; container-type:inline-size }
      header,footer,.meta,.tools,form,.row { display:flex; align-items:center; gap:.5rem }
      header,footer,.meta,.row { justify-content:space-between }
      header { padding:.6rem clamp(12px,3vw,28px); min-height:54px; flex-wrap:wrap }
      h1,h2,p { margin:0 } h1 { font-size:1.05rem; font-weight:650; overflow-wrap:anywhere }
      button,input { font:inherit; color:inherit } button { background:transparent; border:1px solid transparent;
        border-radius:8px; min-height:40px; padding:.35rem .75rem; cursor:pointer; line-height:1.2 }
      button:hover:not(:disabled),button[aria-pressed=true] { background:color-mix(in srgb,currentColor 8%,transparent) }
      button:disabled { opacity:.4; cursor:default } button:focus-visible,input:focus-visible,.stage:focus-visible {
        outline:2px solid var(--sr-story-focus,Highlight); outline-offset:-2px }
      .tools button { font-size:.82rem }
      .stage { position:relative; isolation:isolate; overflow:hidden; width:100%; height:clamp(200px,49vh,520px);
        background:var(--sr-story-bg,Canvas); cursor:pointer; border-block:1px solid var(--line) }
      .scenery,.actors,.backdrop,.pose,.idle,.arrival { position:absolute; inset:0; width:100%; height:100%; pointer-events:none }
      .backdrop { object-fit:cover } .actor {position:absolute; left:50%; bottom:-2%; width:48%; height:95%;
        transform:translateX(-50%); transition:left .42s ease,filter .25s ease; pointer-events:none }
      .actor[data-position=left] { left:var(--left-position,27%) }
      .actor[data-position=right] { left:var(--right-position,73%) }
      .actor.foreground { z-index:1 }
      .actor.dim { filter:brightness(.78) } .skin { position:absolute; width:100%; height:100%; object-fit:contain; object-position:bottom }
      [data-idle=breathe] { animation:breathe 4s ease-in-out infinite alternate }
      [data-idle=sway] { animation:sway 3.6s ease-in-out infinite alternate; transform-origin:50% 100% }
      @keyframes breathe { to {transform:translateY(.55%) scaleY(.995)} }
      @keyframes sway { from {transform:rotate(-.75deg)} to {transform:rotate(.75deg)} }
      .still * { animation:none!important; transition:none!important }
      .reader { background:var(--vn-dialogue-bg,var(--surface)); padding:clamp(16px,3.4vw,36px); padding-block:clamp(16px,2.8vw,28px) }
      .meta { align-items:baseline } .speaker {font-size:.91rem; font-weight:700}
      .count { color:var(--muted); font: .8rem ui-monospace,monospace; font-variant-numeric:tabular-nums }
      .line { white-space:pre-wrap; overflow-wrap:anywhere; font-size:var(--sr-story-font-size,clamp(1.02rem,2.3cqw,1.24rem));
        line-height:1.8; min-height:3.6em; margin:.55rem 0 1.1rem; cursor:pointer }
      footer { border-top:1px solid var(--line); padding-top:.7rem; flex-wrap:wrap }
      .next,.send { background:var(--accent); color:var(--vn-on-accent,var(--action-primary-fg,var(--surface))); padding-inline:1.15rem; font-weight:600 }
      .next:hover:not(:disabled),.send:hover:not(:disabled) { background:color-mix(in srgb,var(--accent) 88%,var(--ink)) }
      .end { margin-bottom:1rem } .choices { display:grid; gap:.4rem; margin:.7rem 0 }
      .choices button,input { border:1px solid var(--line); border-radius:8px; text-align:start }
      input { background:var(--surface); min-width:0; flex:1; padding:.55rem .75rem }
      dialog { max-width:min(44rem,92vw); width:100%; max-height:82vh; padding:20px; background:var(--surface);
        color:var(--ink); border:1px solid var(--line); border-radius:12px }
      dialog h2 {font-size:1rem} pre {white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65}
      .sr {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
      @container (max-width:500px) { header {gap:0} .tools button {padding-inline:.45rem} .stage {height:clamp(190px,62cqw,280px)}
        .actors[data-pair] { --left-position:32%; --right-position:68% }
        .actor {width:60%} footer button {padding-inline:.55rem} }
    </style>
    <section class="player" aria-label="视觉小说播放器" tabindex="0" hidden>
      <header part="topbar"><h1 part="title"></h1><div class="tools"><button part="button" data-cmd="audio" aria-pressed="false">声音</button><button part="button" data-cmd="motion">动效</button><button part="button" data-cmd="restart">重播</button></div></header>
      <div part="stage" class="stage" title="推进剧情"><div class="scenery"></div><div class="actors"></div></div>
      <section part="dialogue" class="reader"><div class="meta"><span part="speaker" class="speaker"></span><span class="count"></span></div>
        <p part="text" class="line" aria-hidden="true"></p><span class="sr" aria-live="polite"></span>
        <section class="end" hidden><div class="choices"></div><form><input aria-label="下一步行动" placeholder="写下你的行动…" autocomplete="off"><button class="send">提交行动</button></form></section>
        <footer part="controls"><button part="button" data-cmd="script">本幕脚本</button><div><button part="button previous-button" data-cmd="prev" aria-label="上一页">上一页</button> <button part="button next-button" data-cmd="next" class="next">下一页 →</button></div></footer>
      </section>
      <dialog aria-label="本幕脚本"><div class="row"><h2>本幕脚本</h2><button part="button" data-cmd="close">关闭</button></div><pre></pre></dialog>
    </section>`;

  class SRGalgame extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode:'open' }).append(template.content.cloneNode(true));
      this.$ = sel => this.shadowRoot.querySelector(sel);
      this.btn = cmd => this.$('[data-cmd="' + cmd + '"]');
      this.live = new Map();
      this.effects = new Set();
      this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.audioOn = false;
      this.bgm = new Audio();
      this.bgm.loop = true;
      this.bgm.volume = .32;
      this.shadowRoot.addEventListener('click', e => {
        const cmd = e.target.closest('button')?.dataset.cmd;
        if (e.target.closest('.stage,.line')) { this.$('.player').focus({preventScroll:true}); this.advance(); }
        if (cmd === 'next') this.advance();
        if (cmd === 'prev') this.seek(this.index - 1);
        if (cmd === 'restart') this.seek(0);
        if (cmd === 'script') this.$('dialog').showModal();
        if (cmd === 'close') this.$('dialog').close();
        if (cmd === 'audio') { this.audioOn = !this.audioOn; this.syncAudio(); }
        if (cmd === 'motion') {
          this.motion = !this.motion; this.syncMotion();
          if (!this.motion && this.typing) this.finish();
        }
      });
      this.shadowRoot.addEventListener('keydown', e => {
        if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || this.$('dialog').open || e.target.matches('input,textarea')) return;
        if (e.key === 'ArrowLeft') { e.preventDefault(); this.seek(this.index - 1); }
        if (e.key === 'ArrowRight' || (e.key === ' ' && !e.target.closest('button'))) { e.preventDefault(); this.advance(); }
      });
      this.$('form').onsubmit = e => {
        e.preventDefault();
        const text = this.$('input').value.trim();
        if (text) this.dispatchEvent(new CustomEvent('vn-action', { detail:{text}, bubbles:true, composed:true }));
      };
    }
    load({ xml, characters = [], resources = [], suggestions = [], allowInput = true }, { resolveAsset = ref => ref } = {}) {
      const scene = SRVN.compile({xml, characters, resources}, {resolveAsset});
      this.loadCompiled(scene, {xml, suggestions, allowInput});
    }
    loadCompiled(scene, { xml = '', suggestions = [], allowInput = false } = {}) {
      this.stop(); this.resetStage();
      this.scene = scene;
      // Resolve each page once so seeking to narration restores the same foreground as forward playback.
      let foreground = null;
      this.foregroundByPage = scene.pages.map(page => {
        if (page.actors.some(actor => actor.id === page.speaker)) foreground = page.speaker;
        else if (page.changes.some(change => change.type === 'exit' && change.id === foreground)
          || !page.actors.some(actor => actor.id === foreground)) foreground = null;
        return foreground;
      });
      this.$('.player').hidden = false;
      this.$('h1').textContent = scene.title;
      this.$('pre').textContent = xml;
      this.btn('script').hidden = !xml;
      this.$('input').value = '';
      this.setActions(suggestions, allowInput);
      this.$('.stage').hidden = !scene.pages.some(p => p.background || p.actors.length);
      this.btn('audio').hidden = !scene.pages.some(p => p.music || p.cues.some(c => c.type === 'sound'));
      this.syncMotion(); this.syncAudio(); this.paint(0, true);
    }
    setActions(suggestions, allowInput) {
      this.allowInput = allowInput;
      this.$('.choices').replaceChildren();
      for (const action of suggestions) {
        if (typeof action !== 'string' || !action.trim()) continue;
        const button = document.createElement('button');
        button.textContent = action;
        button.onclick = () => { this.$('input').value = action; this.$('input').focus(); };
        this.$('.choices').append(button);
      }
      this.$('.end').hidden = !allowInput || this.typing || this.index !== this.scene.pages.length - 1;
    }
    disconnectedCallback() { this.stop(); if (this.typing) this.finish(); }
    connectedCallback() { if (this.scene) this.syncAudio(); }
    stop() { cancelAnimationFrame(this.frame); this.bgm.pause(); this.stopEffects(); }
    stopEffects() { for (const a of this.effects) a.pause(); this.effects.clear(); }
    resetStage() {
      this.live.clear(); this.$('.actors').replaceChildren(); this.$('.scenery').replaceChildren();
      this.background = ''; this.track = ''; this.bgm.pause(); this.bgm.removeAttribute('src'); this.bgm.load();
    }
    syncAudio() {
      this.btn('audio').setAttribute('aria-pressed', String(this.audioOn));
      if (!this.audioOn || !this.track || !this.isConnected) {
        this.bgm.pause(); if (!this.audioOn) this.stopEffects(); return;
      }
      if (this.bgm.src !== this.track) this.bgm.src = this.track;
      this.bgm.play().catch(() => {});
    }
    syncMotion() {
      this.$('.player').classList.toggle('still', !this.motion);
      this.btn('motion').setAttribute('aria-pressed', String(this.motion));
      if (!this.motion) for (const a of this.$('.stage').getAnimations({subtree:true})) {
        if (a.effect?.getTiming().iterations !== Infinity) a.finish();
      }
    }
    animate(el, frames, ms, on, done) {
      if (!on || !this.motion) { done?.(); return; }
      const a = el.animate(frames, {duration:ms, easing:'ease-out'});
      a.onfinish = () => done?.();
    }
    setBg(url, transition, on) {
      if (!url || this.background === url) return;
      this.background = url;
      const img = new Image(); img.className = 'backdrop'; img.alt = '';
      const layer = this.$('.scenery'), old = [...layer.children];
      img.onerror = () => img.remove(); img.src = url; layer.append(img);
      const frames = transition === 'iris' ? [{clipPath:'circle(0% at 65% 50%)'},{clipPath:'circle(125% at 65% 50%)'}] :
        [{opacity:0,transform:transition === 'dissolve' ? 'scale(1.04)' : 'none'}, {opacity:1,transform:'none'}];
      this.animate(img, frames, 480, on && transition !== 'cut', () => old.forEach(n => n.remove()));
    }
    show({id, name, url, position, idle}, enter, on) {
      let actor = this.live.get(id);
      if (!actor) {
        const root = document.createElement('div'); root.className = 'actor';
        root.innerHTML = '<div class="arrival"><div class="idle"><div class="pose"></div></div></div>';
        this.$('.actors').append(root);
        actor = { root, arrival:root.firstChild, idle:root.querySelector('.idle'), pose:root.querySelector('.pose') };
        this.live.set(id, actor);
        const from = enter === 'from-left' ? 'translateX(-22%)' : enter === 'from-right' ? 'translateX(22%)' : 'translateY(3%)';
        this.animate(actor.arrival,[{opacity:0,transform:from},{opacity:1,transform:'none'}],420,on);
      }
      actor.root.dataset.position = position;
      actor.idle.dataset.idle = idle;
      if (actor.url !== url) {
        const img = new Image(); img.className = 'skin'; img.alt = name;
        img.onerror = () => img.remove(); img.src = url; actor.pose.replaceChildren(img); actor.url = url;
      }
    }
    hide(id, exit, on) {
      const actor = this.live.get(id); if (!actor) return;
      this.live.delete(id);
      actor.root.classList.remove('foreground');
      const to = exit === 'to-left' ? 'translateX(-22%)' : exit === 'to-right' ? 'translateX(22%)' : 'translateY(3%)';
      this.animate(actor.arrival,[{opacity:1},{opacity:0,transform:to}],320,on,() => actor.root.remove());
    }
    cue(event) {
      if (event.type === 'sound') {
        if (!this.audioOn) return;
        const audio = new Audio(event.url); this.effects.add(audio);
        audio.onended = audio.onerror = () => this.effects.delete(audio);
        audio.play().catch(() => this.effects.delete(audio));
      } else this.actorMotion(event.target, event.motion);
    }
    actorMotion(id, motion) {
      const actor = this.live.get(id);
      const transform = {hop:'translateY(-4%)', tilt:'rotate(-3deg)', nod:'translateY(1.5%) rotate(1deg)'}[motion];
      if (actor) this.animate(actor.pose,[{transform:'none'},{transform},{transform:'none'}],400,true);
    }
    stage(page, forward) {
      if (forward) {
        for (const change of page.changes) {
          switch (change.type) {
            case 'background': this.setBg(change.url, change.transition, true); break;
            case 'enter': this.show(change.actor, change.direction, true); break;
            case 'update': this.show(change.actor, null, true); break;
            case 'exit': this.hide(change.id, change.direction, true); break;
          }
        }
      } else {
        // Seek straight to the page snapshot; entering, leaving and one-shot cues only happen on forward play.
        this.setBg(page.background, 'cut', false);
        for (const actor of page.actors) this.show(actor, null, false);
      }
      this.track = page.music; this.syncAudio();
      const actors = page.actors;
      this.$('.actors').toggleAttribute('data-pair', actors.length === 2
        && actors.some(actor => actor.position === 'left') && actors.some(actor => actor.position === 'right'));
      const speakerOnStage = this.live.has(page.speaker);
      for (const [id, actor] of this.live) {
        actor.root.classList.toggle('foreground', id === this.foregroundByPage[this.index]);
        actor.root.classList.toggle('dim', speakerOnStage && id !== page.speaker);
      }
    }
    paint(index, on) {
      cancelAnimationFrame(this.frame); this.index = index;
      this.setEnded(false);
      const page = this.scene.pages[index]; this.stage(page,on);
      const speaker = page.speakerName;
      this.$('.speaker').textContent = speaker; this.$('.count').textContent = (index + 1) + ' / ' + this.scene.pages.length;
      this.$('.sr').textContent = speaker + '。' + page.text;
      this.btn('prev').disabled = index === 0; this.btn('next').disabled = false;
      this.$('.end').hidden = true; this.$('.line').textContent = '';
      this.typing = on && this.motion; this.nextCue = 0;
      if (!this.typing) { if (on) page.cues.forEach(e => this.cue(e)); this.finish(); return; }
      this.btn('next').textContent = '显示全句';
      const pieces = typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter().segment(page.text), e => e.index) :
        Array.from(page.text).reduce((a,c) => { a.push((a.at(-1) || 0) + c.length); return a; }, [0]).slice(0,-1);
      pieces.push(page.text.length);
      const start = performance.now();
      const tick = now => {
        const count = Math.min(pieces.length - 1, Math.max(0, Math.floor((now - start) / 30)));
        const end = pieces[count];
        this.$('.line').textContent = page.text.slice(0,end);
        while (page.cues[this.nextCue]?.at <= end) this.cue(page.cues[this.nextCue++]);
        if (end === page.text.length) this.finish(); else this.frame = requestAnimationFrame(tick);
      };
      tick(start);
    }
    finish() {
      cancelAnimationFrame(this.frame); this.typing = false;
      this.$('.line').textContent = this.scene.pages[this.index].text;
      const last = this.index === this.scene.pages.length - 1;
      this.btn('next').textContent = last ? '本幕结束' : '下一页 →';
      this.btn('next').disabled = last; this.$('.end').hidden = !last || !this.allowInput;
      this.setEnded(last);
    }
    setEnded(value) {
      if (this.ended === value) return;
      this.ended = value;
      this.dispatchEvent(new CustomEvent('vn-ended-change', { detail: value }));
    }
    advance() {
      if (!this.scene) return;
      if (this.typing) this.finish();
      else if (this.index + 1 < this.scene.pages.length) this.paint(this.index + 1,true);
    }
    seek(n) {
      if (!this.scene || n < 0 || n >= this.scene.pages.length) return;
      this.stop(); this.resetStage();
      this.paint(n,false);
    }
  }
  customElements.define('sr-galgame', SRGalgame);
})();
