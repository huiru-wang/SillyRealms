import React from 'react';
import {useSRPlugin} from '@sillyrealms/sdk';

export default function useProfiles() {
  const {kv} = useSRPlugin();
  const [view, setView] = React.useState({items:[], loading:true, error:''});
  const generation = React.useRef(0);
  const refresh = React.useCallback(async () => {
    const current = ++generation.current;
    setView(previous => ({...previous, loading:true, error:''}));
    try {
      const page = await kv.list('profile.*');
      const items = page.items.filter(({value}) => typeof value?.name === 'string' && value.modelConfigId)
        .map(({key,value}) => ({...value, id:key.slice('profile.'.length)}))
        .sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      if (current === generation.current) setView({items, loading:false, error:''});
    } catch (error) {
      if (current === generation.current) setView(previous => ({...previous, loading:false, error:error.message}));
    }
  }, [kv]);
  React.useEffect(() => {
    void refresh();
    const visible = () => { if (!document.documentElement.hasAttribute('data-preview-inactive')) void refresh(); };
    const observer = new MutationObserver(visible);
    observer.observe(document.documentElement,{attributes:true, attributeFilter:['data-preview-inactive']});
    window.addEventListener('focus', visible);
    return () => { generation.current++; observer.disconnect(); window.removeEventListener('focus',visible); };
  }, [refresh]);
  return {...view, refresh};
}
