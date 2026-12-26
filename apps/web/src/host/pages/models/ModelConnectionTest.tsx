import {useTranslation} from 'react-i18next';
import {useEffect,useRef,useState} from 'react';
import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {Activity,Check} from 'lucide-react';
import {Button} from '../../../ui/components/ui/Button.js';
import {connectionTestError,testModelConnection} from './connection-test.js';
import type {ModelConfig} from '../../client/model-types.js';

/** Keyed by saved configuration version in ModelsPage, so results never follow an edited connection. */
export function ModelConnectionTest({model,disabled}:{model:ModelConfig;disabled:boolean}) {
  const {t} = useTranslation('models');
  const notify=useNotify();
  const running=useRef<AbortController|null>(null);
  const [testing,setTesting]=useState(false),[connected,setConnected]=useState(false);
  useEffect(()=>()=>{running.current?.abort();running.current=null;},[]);
  const test=async()=>{
    if(disabled||running.current)return;
    const controller=new AbortController();running.current=controller;
    setTesting(true);setConnected(false);
    try{
      await testModelConnection(model.id,controller.signal);
      if(!controller.signal.aborted)setConnected(true);
    }catch(reason){if(!controller.signal.aborted)notify({error:connectionTestError(reason)});}
    finally{
      if(running.current===controller)running.current=null;
      if(!controller.signal.aborted)setTesting(false);
    }
  };
  const label=testing?t('testing'):connected?t('connected'):t('testConnection');
  return <Button data-action="test-connection" data-status={connected?'success':undefined} size="compact"
      icon={connected?<Check size={16}/>:<Activity size={16}/>} disabled={disabled} loading={testing}
      aria-live="polite" aria-atomic="true" title={connected?t('connectedClickToTestAgain'):t('testTheSavedModelConnection')}
      onClick={()=>void test()}>{label}</Button>;
}
