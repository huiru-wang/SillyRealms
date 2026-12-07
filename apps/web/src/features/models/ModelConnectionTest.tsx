import {useTranslation} from 'react-i18next';
import {useEffect,useRef,useState} from 'react';
import {useNotify} from '../../components/ui/Notifications';
import {Activity,Check} from 'lucide-react';
import {Field,Input} from '../../components/ui/Field';
import {Modal} from '../../components/ui/Modal';
import {Button} from '../../components/ui/Button';
import {connectionTestError,testModelConnection} from './connection-test';
import type {ModelConfig} from './types';

/** Keyed by saved configuration version in ModelsPage, so results never follow an edited connection. */
export function ModelConnectionTest({model,disabled,probeInput}:{model:ModelConfig;disabled:boolean;probeInput?:'voiceId'|'referenceAudio'}) {
  const {t} = useTranslation('models');
  const notify=useNotify();
  const [prompt,setPrompt]=useState(false);
  const [voiceId,setVoiceId]=useState('');
  const [sample,setSample]=useState<File|null>(null);
  const running=useRef<AbortController|null>(null);
  const [testing,setTesting]=useState(false),[connected,setConnected]=useState(false);
  useEffect(()=>()=>{running.current?.abort();running.current=null;},[]);
  const test=async()=>{
    if(disabled||running.current)return;
    const controller=new AbortController();running.current=controller;
    setTesting(true);setConnected(false);
    try{
      let probe;
      if(probeInput==='voiceId') probe={voiceId:voiceId.trim()};
      if(probeInput==='referenceAudio' && sample) {
        if(sample.size>10*1024*1024) throw Error(t('ttsFileLimit'));
        const referenceAudio=await new Promise<string>((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve('data:audio/'+(sample.name.toLowerCase().endsWith('.wav')?'wav':'mpeg')+';base64,'+String(reader.result).split(',')[1]);
          reader.onerror=()=>reject(reader.error);
          reader.readAsDataURL(sample);
        });
        probe={referenceAudio};
      }
      await testModelConnection(model.id,controller.signal,undefined,probe);
      if(!controller.signal.aborted){setConnected(true);setPrompt(false);setSample(null);}
    }catch(reason){if(!controller.signal.aborted)notify({error:connectionTestError(reason)});}
    finally{
      if(running.current===controller)running.current=null;
      if(!controller.signal.aborted)setTesting(false);
    }
  };
  const label=testing?t('testing'):connected?t('connected'):t('testConnection');
  return <>
    <Button data-action="test-connection" data-status={connected?'success':undefined} size="compact"
      icon={connected?<Check size={16}/>:<Activity size={16}/>} disabled={disabled} loading={testing}
      aria-live="polite" aria-atomic="true" title={connected?t('connectedClickToTestAgain'):t('testTheSavedModelConnection')}
      onClick={()=>probeInput?setPrompt(true):void test()}>{label}</Button>
    {prompt&&<Modal title={t('testConnection')} onBeforeClose={()=>!running.current}
      onClose={()=>{setPrompt(false);setSample(null);}} footer={<Button variant="primary" loading={testing}
        disabled={probeInput==='voiceId'?!voiceId.trim():!sample} onClick={()=>void test()}>{t('testConnection')}</Button>}>
      {probeInput==='voiceId'
        ?<Field label={t('ttsProbeVoice')}><Input value={voiceId} disabled={testing} onChange={e=>setVoiceId(e.target.value)}/></Field>
        :<Field label={t('ttsProbeAudio')}><Input type="file" accept=".wav,.mp3" disabled={testing}
          onChange={e=>setSample(e.target.files?.[0]??null)}/></Field>}
    </Modal>}
  </>;
}
