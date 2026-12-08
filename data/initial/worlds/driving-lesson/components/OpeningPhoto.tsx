import React from 'react';
import {useSRWorld} from '@sillyrealms/sdk';

export default function OpeningPhoto({image,name,objective,children}){
  const src=useSRWorld().assetUrl('sr-asset://assets/'+image+'.jpg');
  return <article className="lesson-opening">
    <style>{`
      .lesson-opening{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(170px,.75fr);background:#f5eddc;color:#214a45;overflow:hidden;border-radius:10px;font:500 15px/1.65 system-ui,sans-serif}
      .lesson-opening img{display:block;width:100%;height:100%;min-height:205px;max-height:360px;object-fit:cover}
      .lesson-opening header{align-self:center;padding:clamp(16px,3vw,36px)}.lesson-opening h2{font:800 clamp(22px,4vw,42px)/1.12 system-ui,sans-serif;letter-spacing:-.04em;margin:0 0 14px}.lesson-opening p{margin:8px 0}.lesson-opening strong{color:#82492b}
      @media(max-width:460px){.lesson-opening{grid-template-columns:1fr}.lesson-opening img{height:190px;min-height:0;object-fit:contain;background:#91bda6}}
    `}</style>
    <img src={src} alt={name+'开局场地俯视实拍'}/><header><h2>{name}</h2><p>{children}</p><strong>{objective}</strong></header>
  </article>;
}
