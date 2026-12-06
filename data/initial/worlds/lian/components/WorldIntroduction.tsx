import React from 'react';
import {useSRWorld} from '@sillyrealms/sdk';

const styles = `
  .jiangnan-intro {
    max-width: 960px;
    margin: 0 auto;
    background: #f8f5ec;
    color: #292f29;
    font: 16px/1.85 system-ui, sans-serif;
    --serif: "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif;
    --gutter: clamp(20px, 5vw, 56px);
  }
  .jiangnan-intro *, .jiangnan-intro *::after { box-sizing: border-box; }
  .jiangnan-intro :is(h1, h2, p, blockquote, dl, dd) { margin: 0; }
  .jiangnan-intro .j-hero { display: grid; grid-template-columns: minmax(0, 1fr) 35%; background: #243931; color: #faf4e5; }
  .jiangnan-intro .j-title { align-self: center; padding: clamp(28px, 5vw, 56px) var(--gutter); }
  .jiangnan-intro .j-date { color: #d7c6a2; font: 600 14px/1.7 var(--serif); letter-spacing: .12em; }
  .jiangnan-intro h1 { margin: 18px 0 24px; font: 600 clamp(27px, 4.4vw, 46px)/1.4 var(--serif); }
  .jiangnan-intro h1 span { display: block; }
  .jiangnan-intro blockquote { padding-left: 14px; border-left: 2px solid #c2836d; font-family: var(--serif); }
  .jiangnan-intro .j-portrait { position: relative; overflow: hidden; min-height: 100%; background: #d6d6c6; }
  .jiangnan-intro .j-portrait img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 52% 28%; }
  .jiangnan-intro .j-body { padding: clamp(26px, 4vw, 44px) var(--gutter) 22px; }
  .jiangnan-intro h2 { margin-bottom: 12px; color: #2b4438; font: 600 24px/1.45 var(--serif); }
  .jiangnan-intro .j-story { max-width: 42em; }
  .jiangnan-intro .j-story p + p { margin-top: .65em; }
  .jiangnan-intro .j-guide { margin-top: 28px; }
  .jiangnan-intro details { border-top: 1px solid #c9c9b9; }
  .jiangnan-intro details:last-child { border-bottom: 1px solid #c9c9b9; }
  .jiangnan-intro summary { cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 52px; padding: 8px 4px; color: #304c40; font-weight: 600; list-style: none; }
  .jiangnan-intro summary::-webkit-details-marker { display: none; }
  .jiangnan-intro summary::after { content: ''; width: 9px; height: 9px; margin-right: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
  .jiangnan-intro details[open] summary::after { transform: rotate(225deg); }
  .jiangnan-intro summary:hover { background: #edeee3; }
  .jiangnan-intro summary:focus-visible { outline: 2px solid #85523d; outline-offset: -2px; }
  .jiangnan-intro details > :is(p, dl) { padding: 0 4px 16px; }
  .jiangnan-intro dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 5px 18px; }
  .jiangnan-intro dt { font-weight: 600; }
  .jiangnan-intro footer { margin-top: 22px; color: #555d52; font-size: 13px; }
  @media (max-width: 540px) {
    .jiangnan-intro .j-hero { grid-template-columns: minmax(0, 1fr) 30%; }
    .jiangnan-intro .j-title { padding: 24px 14px 24px var(--gutter); }
    .jiangnan-intro h1 { margin: 12px 0 16px; font-size: clamp(21px, 5.2vw, 28px); }
    .jiangnan-intro .j-date { letter-spacing: 0; }
    .jiangnan-intro blockquote { font-size: 15px; }
  }
`;

export default function WorldIntroduction() {
  const cover = useSRWorld().assetUrl('sr-asset://assets/cover.png');
  return <article className="jiangnan-intro" lang="zh-CN" aria-labelledby="jiangnan-title">
    <style>{styles}</style>
    <header className="j-hero">
      <div className="j-title">
        <p className="j-date">大顺 · 戊寅年三月初五</p>
        <h1 id="jiangnan-title"><span>灭仇家满门之后，</span><span>我收养了想对我</span><span>复仇的孤女</span></h1>
        <blockquote>“……杀了我。为什么不杀了我啊？！”</blockquote>
      </div>
      <div className="j-portrait">{cover && <img src={cover} alt="原卡封面上，黎安抱臂立在白花枝下" />}</div>
    </header>
    <div className="j-body">
      <section className="j-story">
        <h2>南下的马车</h2>
        <p>十年前，黎家灭了你满门，你躲在井里活了下来。十年后，你已是杀手组织「仇」的天榜第三。黎家覆灭的那一夜，你从宅子里带走了一个孩子。</p>
        <p>天快亮了。车厢对面，十三岁的黎安睁开眼睛，手腕上还缠着麻绳。她记得你的脸。现在她问你为什么留她一命，你打算怎么回答？</p>
      </section>
      <section className="j-guide">
        <h2>入江湖前</h2>
        <details><summary>给自己一个江湖以外的身份</summary>
          <p>「天榜第三」是你的排行。开局时，你可以取自己的名字，写下平日靠什么营生、会哪些本事，再答五个关于往事的问题。你当年为何苦练，今日又为何留下黎安，都由你来答。</p>
        </details>
        <details><summary>选一种与黎安相处的难度</summary>
          <dl>
            <dt>简单</dt><dd>她愿意听你解释。若想把日子过在习武、闲谈和一餐一饭里，可以从这里开始。</dd>
            <dt>普通</dt><dd>她会记得你做过的事。一句承诺能有多少分量，要看你后来怎样待她。</dd>
            <dt>恨仇</dt><dd>灭门的仇恨会陪她很久。即便同路多年，她也可能转身离开。</dd>
          </dl>
        </details>
        <details><summary>在无锡安家，或翻开地图远行</summary>
          <p>无锡的船娘沿河卖菱角，城郊已经铺上铁轨。你可以带黎安逛集市、教她习武。想走远些，就翻开江湖手札查地图，再到「线路」页选一条走向，也可以写下自己的去处。</p>
        </details>
      </section>
      <footer>原作 · 高松特灯灯　｜　类脑社区 / Discord · 原卡 2.4.5<br/>禁止商用，二次创作请注明出处。</footer>
    </div>
  </article>;
}
