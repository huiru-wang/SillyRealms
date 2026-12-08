import React from 'react';
import {useSRWorld} from '@sillyrealms/sdk';

export default function ReleaseCover(){
  const src=useSRWorld().assetUrl('sr-asset://assets/release.jpg');
  return <article className="lesson-cover">
    <style>{`
      .lesson-cover{overflow:hidden;isolation:isolate;position:relative;display:grid;align-content:end;min-height:clamp(265px,48vw,440px);background:#1e4542;color:#fff1cf;border-radius:12px;font:500 16px/1.6 system-ui,sans-serif}
      .lesson-cover img{position:absolute;z-index:-2;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 40%}
      .lesson-cover:before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(0deg,#102c2af5,transparent 80%),linear-gradient(90deg,#193f3d80,transparent 60%)}
      .lesson-cover header{padding:clamp(20px,5vw,48px)}.lesson-cover h1{font:850 clamp(38px,8vw,80px)/1.03 system-ui,sans-serif;letter-spacing:-.055em;margin:8px 0 14px;color:#fff2cf}.lesson-cover p{margin:0;max-width:32em;color:#fff6df}.lesson-cover small{letter-spacing:.12em;color:#ffdda1}
    `}</style>
    <img src={src} alt="副驾望向方向盘旁的小禾"/><header><small>双场景 · 3D 驾驶角色扮演</small>
      <h1>教妹妹开车</h1><p>你坐副驾，小禾握方向盘。提醒她看一眼后视镜，或是陪她安静地转过第一个弯。</p>
    </header>
  </article>;
}
