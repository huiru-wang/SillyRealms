import React from 'react';
import {useSRWorld} from '@sillyrealms/sdk';

export default function CharacterPhoto({image,name,caption}){
  const src=useSRWorld().assetUrl('sr-asset://assets/'+image);
  return <figure style={{margin:0,maxWidth:520,overflow:'hidden',borderRadius:12,background:'#f5eedf',color:'#26483f'}}>
    <img src={src} width="880" height="760" alt={name+'的游戏内三维形象'} style={{width:'100%',height:'auto',display:'block'}}/>
    <figcaption style={{padding:'14px 18px',font:'15px/1.5 system-ui,sans-serif'}}>
      <strong style={{marginRight:12}}>{name}</strong>{caption}
    </figcaption>
  </figure>;
}
