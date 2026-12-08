import React from 'react';
import {useSRWorld} from '@sillyrealms/sdk';

import {personalities} from '@sr-world/driving-lesson';

export default function PersonalityPicker({current,busy,onSave,onClose}){
  const portrait=useSRWorld().assetUrl('sr-asset://assets/koharu-avatar.jpg');
  const dialog=React.useRef(null);
  const [choice,setChoice]=React.useState(current || 'stubborn');
  const [saving,setSaving]=React.useState(false),[error,setError]=React.useState('');
  React.useLayoutEffect(()=>{
    const el=dialog.current,stage=el.closest('.drive-stage');
    function center(){
      const box=stage.getBoundingClientRect();
      el.style.left=(box.left+box.width/2)+'px';
      el.style.top=(box.top+box.height/2)+'px';
      el.style.maxWidth=Math.max(0,box.width-24)+'px';
      el.style.maxHeight=Math.max(0,box.height-24)+'px';
    }
    center();el.showModal();
    const observer=new ResizeObserver(center);observer.observe(stage);
    window.addEventListener('resize',center);
    window.addEventListener('scroll',center,true);
    return ()=>{observer.disconnect();window.removeEventListener('resize',center);window.removeEventListener('scroll',center,true);el.close();};
  },[]);
  async function confirm(){
    setSaving(true);setError('');
    try{await onSave(choice);}catch{setError('性格未保存，等会话空闲后可以再试。');setSaving(false);}
  }
  return <dialog ref={dialog} className="drive-picker" aria-labelledby="personality-title"
    onCancel={e=>{e.preventDefault();if(current && !saving)onClose();}}>
    <header className="drive-picker-heading">
      {portrait && <img src={portrait} width="56" height="56" alt=""/>}
      <h2 id="personality-title">这次练车的小禾</h2>
    </header>
    <label>性格<select aria-describedby="personality-sample" disabled={saving} value={choice} onChange={e=>setChoice(e.target.value)}>
      {Object.entries(personalities).map(([key,[name]])=><option key={key} value={key}>{name}</option>)}
    </select></label>
    <p id="personality-sample" aria-live="polite">“{personalities[choice][1]}”</p>
    {error && <p role="alert">{error}</p>}
    <footer>{current && <button disabled={saving} onClick={onClose}>取消</button>}
      <button disabled={busy || saving} onClick={confirm}>{saving?'保存中…':current?'保存':'开始练车'}</button></footer>
  </dialog>;
}
