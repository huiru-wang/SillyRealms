// Creator example: keep navigation, cue timing, music and background playback.
// Replace the three drawing methods. Their arguments are already checked by SRVN.compile().
class StoryboardPlayer extends customElements.get('sr-galgame') {
  constructor() {
    super();
    const style = document.createElement('style');
    style.textContent = `
      .actors { background:linear-gradient(transparent 36%,rgb(0 0 0/.28)); }
      .portrait { position:absolute; bottom:6%; width:clamp(78px,24%,180px); margin:0;
        border-radius:12px; background:var(--surface); color:var(--ink);
        border:2px solid var(--ink); overflow:hidden; transform:translateX(-50%); transition:left .35s; }
      .portrait img { display:block; width:100%; height:clamp(82px,20vh,155px); object-fit:cover; object-position:top; }
      .portrait figcaption { text-align:center; font-size:.88rem; padding:.3rem; }
      .portrait.dim { opacity:.8; border-color:var(--line); }`;
    this.shadowRoot.append(style);
  }
  show(actor, enter, animate) {
    let card = this.live.get(actor.id);
    if (!card) {
      const root = document.createElement('figure'), pose = new Image();
      root.className = 'portrait';
      pose.alt = '';
      const caption = document.createElement('figcaption');
      caption.textContent = actor.name;
      root.append(pose, caption); this.$('.actors').append(root);
      card = { root, pose }; this.live.set(actor.id, card);
      const from = enter === 'from-left' ? '-65%' : enter === 'from-right' ? '65%' : '0%';
      this.animate(root, [{opacity:0, translate:from + ' 12%'}, {opacity:1, translate:'0 0'}], 260, animate);
    }
    card.root.style.left = {left:'22%', center:'50%', right:'78%'}[actor.position];
    card.pose.dataset.idle = actor.idle;
    if (card.pose.src !== actor.url) card.pose.src = actor.url;
  }
  hide(id, exit, animate) {
    const card = this.live.get(id);
    if (!card) return;
    this.live.delete(id);
    const to = exit === 'to-left' ? '-65%' : exit === 'to-right' ? '65%' : '0%';
    this.animate(card.root, [{opacity:1}, {opacity:0, translate:to + ' 12%'}], 220, animate, () => card.root.remove());
  }
  actorMotion(id, motion) {
    const card = this.live.get(id);
    if (!card) return;
    const turn = {nod:'rotateX(16deg)', tilt:'rotate(-5deg)', hop:'translateY(-8px)'}[motion];
    this.animate(card.root, [{rotate:'0deg', scale:1}, {transform:'translateX(-50%) ' + turn, scale:1.04},
      {transform:'translateX(-50%)', scale:1}], 320, true);
  }
}
customElements.define('storyboard-player', StoryboardPlayer);
