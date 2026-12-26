import {useId,useState} from 'react';
import {ChevronDown,ChevronRight,Info,LockKeyhole,RotateCcw} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import {setChoice,type Choice,type Definition,type Provider} from '../../client/presets.js';
import {currentLocale} from '../../../ui/i18n/instance.js';
import {PluginCapabilityBadge,PluginSourceBadge} from '../../controls/management/ManagementData.js';
import {Button,IconButton,RowButton} from '../../../ui/components/ui/Button.js';
import {Switch} from '../../../ui/components/ui/Switch.js';
import styles from './Presets.module.css';

function Chevron({open}:{open:boolean}){
  const Icon=open?ChevronDown:ChevronRight;
  return <Icon size={16} aria-hidden="true"/>;
}
type OptionProps={
  kind:'variables'|'context'|'tool'|'skill';
  label:string;
  name:string;
  compact?:string;
  toolId?:string;
  description:string;
  explicit?:boolean;
  checked:boolean;
  disabled:boolean;
  change:(checked:boolean)=>void;
};

function PluginOption({kind,label,name,compact,toolId,description,explicit,checked,disabled,change}:OptionProps){
  const {t}=useTranslation('presets');
  const [open,expand]=useState(false);
  const detail=useId();
  const type=t(kind==='variables'?'variablesTag':kind);
  const info=t('optionInfo',{name:compact?type:name});
  const describedBy=[toolId&&detail+'-summary',explicit&&detail+'-explicit',detail].filter(Boolean).join(' ');
  const summary=toolId?description:name;
  return <div className={styles.option}>
    <div className={styles.optionLine}>
      <label className={styles.choice}>
        <input type="checkbox" aria-label={label} aria-describedby={describedBy} checked={checked} disabled={disabled}
          onChange={e=>change(e.target.checked)}/>
        <PluginCapabilityBadge kind={kind}>{type}</PluginCapabilityBadge>
        <span className={styles.optionName} id={detail+'-summary'}>
          {compact?<><span className={styles.wide}>{summary}</span><span className={styles.compact}>{compact}</span></>:summary}
        </span>
        {explicit&&<small id={detail+'-explicit'} className={styles.explicit}>{t('explicit')}</small>}
      </label>
      <IconButton className={styles.info} aria-label={info} title={info} aria-controls={detail}
        aria-expanded={open} onClick={()=>expand(!open)}><Info size={15}/></IconButton>
    </div>
    <div className={styles.description} id={detail} hidden={!open}>
      {compact&&<span className={styles.compact}>{name} </span>}
      {toolId?<div className={styles.toolHeading}>
        {name!==toolId&&<span>{name}</span>}<code>{toolId}</code>
      </div>:description}
    </div>
  </div>;
}

function PluginRow({plugin:p,title,choice,locked,change}:{
  plugin:Provider;title:string;choice:Choice|undefined;locked:boolean;change:(value:Choice)=>void;
}){
  const {t}=useTranslation('presets');
  const [open,expand]=useState(false);
  const body=useId(),status=useId();
  const enabled=choice?.enabled!==false;
  const {id,tools,skills}=p;
  const translated=p.translations?.[currentLocale()]?.tools;
  const expandable=!!(p.variables.length||p.context||tools.length||skills.length);
  const count=(items:{name:string}[],disabled?:string[])=>items.filter(item=>!disabled?.includes(item.name)).length;
  const toolCount=count(tools,choice?.disabledTools),skillCount=count(skills,choice?.disabledSkills);
  const base=[p.variables.length&&choice?.variables!==false&&t('variables'),p.context&&choice?.context!==false&&t('context')].filter(Boolean);
  const counts=[tools.length&&t('tools')+' '+toolCount+'/'+tools.length,skills.length&&t('skills')+' '+skillCount+'/'+skills.length].filter(Boolean);
  const summary=!enabled?t('disabled'):!base.length&&!toolCount&&!skillCount
    ?t(p.hooks.length?'eventsOnly':'noneSelected'):[...base,...counts].join(' · ');
  function toggle(key:'enabled'|'variables'|'context'){
    if(locked)return;
    const next={...choice};
    if(next[key]===false)delete next[key];
    else next[key]=false;
    change(next);
  }
  function select(key:'disabledTools'|'disabledSkills',name:string,checked:boolean){
    if(locked)return;
    const disabled=choice?.[key]??[];
    change({...choice,[key]:checked?disabled.filter(v=>v!==name):[...disabled,name]});
  }
  function reset(){
    change({});
  }
  const label=<><span className={styles.pluginName}><strong title={title}>{title}</strong><PluginSourceBadge source={p.source}/></span><small id={status}>{summary}</small></>;
  return <div className={styles.plugin} data-provider={id}>
    <div className={styles.pluginLine}>
      {expandable?<RowButton className={styles.pluginTitle} aria-label={title} aria-describedby={status}
        aria-expanded={open} aria-controls={body} onClick={()=>expand(!open)}>
        <Chevron open={open}/>{label}
      </RowButton>:<div className={styles.pluginTitle}>{label}</div>}
      {choice&&!locked&&<Button variant="ghost" size="compact" className={styles.reset} icon={<RotateCcw size={14}/>}
        aria-label={t('reset')+' '+title} title={t('reset')} onClick={reset}>
        <span className={styles.wide}>{t('reset')}</span>
      </Button>}
      {locked?<span className={styles.lock} role="img" aria-label={t('systemBuiltin')} title={t('systemBuiltin')}><LockKeyhole size={16} aria-hidden="true"/></span>
        :<Switch label={t('enable')+' '+title} checked={enabled} onChange={()=>toggle('enabled')}/>}
    </div>
    {expandable&&<fieldset id={body} hidden={!open} className={styles.pluginOptions} data-disabled={!enabled||undefined} aria-label={title}>
      {open&&<>
        {!!p.variables.length&&<PluginOption kind="variables" label={id+' '+t('variables')} name={t('variableHint')}
          compact={t('variableShort')} description={t('variableNames',{names:p.variables.join(', ')})}
          checked={choice?.variables!==false} disabled={locked||!enabled} change={()=>toggle('variables')}/>}
        {p.context&&<PluginOption kind="context" label={id+' '+t('context')} name={t('contextHint')}
          compact={t('contextShort')} description={t('contextDetail')}
          checked={choice?.context!==false} disabled={locked||!enabled} change={()=>toggle('context')}/>}
        {tools.map(tool=>{
          const text=translated?.[tool.name]??tool;
          return <PluginOption key={tool.name} kind="tool" label={id+' '+tool.name}
            name={text.title} toolId={tool.name} description={text.description}
            checked={!choice?.disabledTools?.includes(tool.name)} disabled={locked||!enabled}
            change={checked=>select('disabledTools',tool.name,checked)}/>;
        })}
        {skills.map(skill=><PluginOption key={skill.name} kind="skill" label={id+' Skill '+skill.name}
          name={skill.name} description={skill.description} explicit={skill.disableModelInvocation}
          checked={!choice?.disabledSkills?.includes(skill.name)} disabled={locked||!enabled}
          change={checked=>select('disabledSkills',skill.name,checked)}/>)}
      </>}
    </fieldset>}
  </div>;
}

export function PresetPlugins({d,catalog,source,change}:{d:Definition;catalog:Provider[];source:string|undefined;change:(d:Definition)=>void}){
  const {t}=useTranslation('presets');
  const [open,expand]=useState(false),[showMissing,reveal]=useState(false);
  const body=useId(),missing=useId();
  const choices=Object.keys(d.plugins);
  const known=new Map(catalog.map(p=>[p.id,p]));
  const ready=catalog.filter(p=>p.enabled&&!p.failed);
  const unavailable=[...catalog.filter(p=>!p.enabled||p.failed).map(p=>p.id),...choices.filter(id=>!known.has(id))];
  const locked=(p:Provider)=>source==='system'&&p.source==='builtin';
  const enabled=ready.filter(p=>d.plugins[p.id]?.enabled!==false);
  const locale=currentLocale();
  const name=(p:Provider)=>p.translations?.[locale]?.name??p.title;
  const title=(p:Provider)=>catalog.some(other=>other.id!==p.id&&name(other)===name(p))?name(p)+' · '+p.id:name(p);
  return <section>
    <h3><RowButton className={styles.heading} aria-expanded={open} aria-controls={body} onClick={()=>expand(!open)}>
      {t('plugins')}<small>{!ready.length?t('noPlugins'):t('enabledCount',{count:enabled.length,total:ready.length})}
        {!!choices.length&&' · '+t('customCount',{count:choices.length})}</small><Chevron open={open}/>
    </RowButton></h3>
    <div id={body} hidden={!open}>
      <small className={styles.muted}>{t('pluginHint')}{catalog.some(locked)&&' '+t('systemBuiltin')}</small>
      <div className={styles.nodeStack}>
        {ready.map(p=><PluginRow key={p.id} plugin={p} title={title(p)} choice={d.plugins[p.id]} locked={locked(p)}
          change={value=>change(setChoice(d,p.id,value))}/>)}
      </div>
      {!!unavailable.length&&<>
        <RowButton className={styles.heading} aria-expanded={showMissing} aria-controls={missing} onClick={()=>reveal(!showMissing)}>
          {t('unavailablePlugins')} · {unavailable.length}<Chevron open={showMissing}/>
        </RowButton>
        <div hidden={!showMissing} id={missing} className={styles.nodeStack}>
          {unavailable.map(id=>{
            const p=known.get(id);
            return <div key={id} className={styles.plugin} data-provider={id}>
              <div className={styles.pluginLine}><div className={styles.pluginTitle}>
                <span className={styles.pluginName}><strong title={p?title(p):id}>{p?title(p):id}</strong>{p&&<PluginSourceBadge source={p.source}/>}</span><small>{!p?t('missing'):p.failed?t('failed'):t('globallyOff')}</small>
              </div>{d.plugins[id]&&!(p&&locked(p))&&<Button size="compact" variant="text" onClick={()=>change(setChoice(d,id,{}))}>{t('reset')}</Button>}</div>
            </div>;
          })}
        </div>
      </>}
      {!!choices.length&&<div className={styles.pluginFoot}>
        <small>{t('resetIncludesMissing')}</small>
        <Button variant="ghost" size="compact" className={styles.reset} onClick={()=>change({...d,plugins:{}})}>{t('resetPlugins')}</Button>
      </div>}
    </div>
  </section>;
}
