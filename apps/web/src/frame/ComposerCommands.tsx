import {useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject} from 'react';
import {useTranslation} from 'react-i18next';
import {CommandDirectory, commandText, type RegisteredCommand} from '../../../../packages/sr-sdk/src/stage/commands';
import type {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';
import type {EditorView} from '@codemirror/view';
import {chooseCommand} from './ComposerEditor';
import styles from '../features/sessions/Sessions.module.css';

const groups = ['system','plugin','world'] as const;
const empty = new CommandDirectory();
export function isCommandDraft(text:string) { return text.startsWith('/') && !text.startsWith('//'); }

function parseCommand(text:string, entries:RegisteredCommand[], locale:string, savedArgs:string) {
  if (!isCommandDraft(text)) return {matches:[],query:'',args:'',editingArgs:false};
  const head = text.slice(0,text.length - savedArgs.length);
  // Separate a slash-leading argument from the command without turning it into an escaped // draft.
  const input = savedArgs.startsWith('/') && head.endsWith(' ') ? head.slice(0,-1) : head;
  let length = 0;
  let matches:RegisteredCommand[] = [];
  for (const entry of entries) {
    const heads = [entry.key,'/'+entry.definition.id,'/'+commandText(entry.definition.title,locale)];
    for (const head of heads) {
      if (head.length < length || input.slice(0,head.length).toLocaleLowerCase(locale) !== head.toLocaleLowerCase(locale)) continue;
      if (input.length > head.length && !/\s/u.test(input[head.length]!)) continue;
      if (head.length > length) { matches = []; length = head.length; }
      if (!matches.includes(entry)) matches.push(entry);
    }
  }
  if (length) return {matches,query:'',args:input.slice(length + 1) + savedArgs,editingArgs:input.length > length};

  const fragment = input.slice(1);
  const boundary = fragment.search(/\s/u);
  const normalized = fragment.toLocaleLowerCase(locale);
  // Allow partial localized titles such as "/Action su" while typing a command.
  const partialTitle = boundary > 0 && entries.some(entry =>
    commandText(entry.definition.title,locale).toLocaleLowerCase(locale).startsWith(normalized));
  if (boundary < 0 || partialTitle) return {matches,query:fragment,args:savedArgs,editingArgs:false};
  const args = boundary === 0 ? fragment : fragment.slice(boundary + 1);
  return {matches,query:fragment.slice(0,boundary),args:args + savedArgs,editingArgs:false};
}

function chipStyle(input?:string) {
  if (!input || !/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(input)) return;
  const hex = input.length === 4 ? input.slice(1).split('').map(c => c+c).join('') : input.slice(1);
  const [r,g,b] = [0,2,4].map(i => {
    const value = parseInt(hex.slice(i,i+2),16)/255;
    return value <= 0.04045 ? value/12.92 : ((value+0.055)/1.055)**2.4;
  });
  return {backgroundColor:input,color:0.2126*r!+0.7152*g!+0.0722*b! > 0.179 ? '#000' : '#fff'};
}

export function useComposerCommands(directory:CommandDirectory | undefined, runtime:SessionRuntime,
  editor:RefObject<EditorView | null>, expanded:boolean, report:(reason:string)=>void) {
  const commands = directory ?? empty;
  const entries = useSyncExternalStore(commands.subscribe,commands.read);
  const {t,i18n} = useTranslation();
  const locale=i18n.language || 'zh-CN';
  const menuId=useId();
  const [selection,select]=useState<{entry:RegisteredCommand;generation:number}>();
  const [browse,setBrowse]=useState(false);
  const [dismissed,dismiss]=useState<number>();
  const [highlight,setHighlight]=useState<RegisteredCommand>();
  const draft=runtime.draft;
  const selected=selection?.generation===runtime.draftGeneration && draft.startsWith(selection.entry.key+' ') ? selection.entry : undefined;
  useLayoutEffect(()=>{
    if (selection && !selected) {select(undefined);setBrowse(false);}
  },[selection,selected]);
  const prefix=selected ? selected.key+' ' : '';
  const [saved,setSaved] = useState<{revision:number; args:string}>();
  const savedArgs = saved?.revision === runtime.draftRevision ? saved.args : '';
  const parsed = parseCommand(draft,entries,locale,savedArgs);
  const query = selected ? '' : parsed.query.toLocaleLowerCase(locale);
  const candidates = entries.filter(entry => {
    if (!selected && parsed.matches.length) return parsed.matches.includes(entry);
    return [entry.key, commandText(entry.definition.title,locale),entry.definition.id,entry.owner.id]
      .some(s => s.toLocaleLowerCase(locale).includes(query));
  }).sort((a,b) => groups.indexOf(a.owner.kind)-groups.indexOf(b.owner.kind) ||
    commandText(a.definition.title,locale).localeCompare(commandText(b.definition.title,locale),locale) || a.key.localeCompare(b.key));
  const current = highlight && candidates.includes(highlight) ? highlight : candidates[0];
  const editingArgs = parsed.matches.length===1 && parsed.editingArgs;
  const open = expanded && !selected && isCommandDraft(draft) && dismissed !== runtime.draftRevision &&
    (browse || !editingArgs);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !menu.current || !editor.current) return;
    const node = menu.current, field = editor.current.dom;
    const measure = () => node.style.setProperty('--command-room', Math.max(0,field.getBoundingClientRect().top-(visualViewport?.offsetTop ?? 0)-12)+'px');
    const observer = new ResizeObserver(measure);
    observer.observe(field.parentElement!);
    visualViewport?.addEventListener('resize',measure);
    visualViewport?.addEventListener('scroll',measure);
    measure();
    return () => { observer.disconnect(); visualViewport?.removeEventListener('resize',measure); visualViewport?.removeEventListener('scroll',measure); };
  }, [open,editor]);
  useLayoutEffect(() => {
    if (open) menu.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});
  }, [open,current]);
  function choose(entry:RegisteredCommand) {
    if (editor.current) chooseCommand(editor.current,entry,parsed.args);
  }
  function openPicker() {
    const view = editor.current;
    if (!view) return;
    const args = selected ? draft.slice(prefix.length) : isCommandDraft(draft) ? parsed.args : draft;
    const marker = args.startsWith('/') ? '/ ' : '/';
    const to = view.state.doc.length - args.replace(/\r\n?/g,'\n').length;
    view.dispatch({changes:{from:0,to,insert:marker},selection:{anchor:1},userEvent:'input'});
    setSaved({revision:runtime.draftRevision,args});
    setHighlight(undefined);
    setBrowse(true);
    dismiss(undefined);
    view.focus();
  }
  function edit(text:string,entry:RegisteredCommand|null) {
    // A slash inserted before existing prose opens the picker with that prose as its argument.
    const args = !selected && text === '/' + draft ? draft : savedArgs;
    runtime.edit(text);
    if (entry !== selected) select(entry ? {entry,generation:runtime.draftGeneration} : undefined);
    if (args && isCommandDraft(text) && text.endsWith(args)) setSaved({revision:runtime.draftRevision,args});
    setBrowse(false); dismiss(selected && !entry ? runtime.draftRevision : undefined);
  }
  function keyDown(e:KeyboardEvent) {
    if (e.ctrlKey || e.metaKey) return false;
    if (!selected && !open && isCommandDraft(draft) && e.key === 'ArrowDown') { setBrowse(true); dismiss(undefined); return true; }
    if (open && e.key === 'Escape') { dismiss(runtime.draftRevision); return true; }
    if (open && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && candidates.length) {
      const index = current ? candidates.indexOf(current) : 0;
      setHighlight(candidates[(index + (e.key==='ArrowUp' ? -1 : 1) + candidates.length)%candidates.length]);
      return true;
    }
    if (open && current && (e.key === 'Enter' || e.key === 'Tab')) { choose(current); return true; }
    return false;
  }
  function startCommand(text:string):boolean {
    const command = parseCommand(text,commands.read(),locale,text === draft ? savedArgs : '');
    const matches = selected ? [selected] : command.matches;
    const entry = matches.length === 1 && matches[0];
    if (!entry || !commands.has(entry)) {
      setBrowse(true); dismiss(undefined); report('sessions:commandUnavailable'); return false;
    }
    if (entry.active) return false;
    if (entry.definition.disabledReason) {
      report(commandText(entry.definition.disabledReason,locale) || t('sessions:composerRequestPending')); return false;
    }
    dismiss(runtime.draftRevision);
    const args = selected ? text.slice(prefix.length) : command.args;
    void commands.execute(entry,args).catch(cause => {
      if (!(cause instanceof DOMException && cause.name==='AbortError')) report(cause instanceof Error ? cause.message : String(cause));
    });
    return true;
  }
  const multipleGroups = new Set(candidates.map(item=>item.owner.kind)).size > 1;
  const titles = candidates.map(item=>commandText(item.definition.title,locale));
  const duplicates = new Set(titles.filter((title,index)=>titles.indexOf(title)!==index));
  const list = open && <div className={styles.commandMenu} id={menuId} ref={menu} role="listbox" aria-label={t('sessions:commands')}>
    {groups.map(kind => {
      const rows = candidates.filter(item=>item.owner.kind===kind);
      return rows.length > 0 && <div key={kind} role="group" aria-label={t('sessions:commandGroup.'+kind)}>
        {multipleGroups && <strong>{t('sessions:commandGroup.'+kind)}</strong>}
        {rows.map(item => <button type="button" role="option" key={item.key} id={menuId+candidates.indexOf(item)}
          aria-selected={item===current} aria-disabled={!!item.definition.disabledReason}
          onMouseDown={e=>e.preventDefault()} onPointerMove={()=>setHighlight(item)} onClick={()=>choose(item)}>
          <span>{commandText(item.definition.title,locale)}</span>
          {duplicates.has(commandText(item.definition.title,locale)) && <small>{item.owner.id}</small>}
          {(item.definition.disabledReason || item.definition.description) && <small>{commandText(item.definition.disabledReason ?? item.definition.description,locale)}</small>}
        </button>)}
      </div>;
    })}
    {!candidates.length && <span>{t('sessions:commandUnavailable')}</span>}
  </div>;
  const chipId = menuId + '-chip';
  const chip = selected ? {id:chipId,style:chipStyle(selected.definition.color),
    title:commandText(selected.definition.title,locale)+(!commands.has(selected) ? ' · '+t('sessions:commandUnavailable') : '')} : null;
  const target = selected ?? (parsed.matches.length === 1 ? parsed.matches[0] : undefined);
  return {selected,chip,list,open,openPicker,running:!!target?.active,startCommand,keyDown,edit,
    placeholder:selected ? commandText(selected.definition.placeholder ?? selected.definition.usage,locale) : undefined,
    aria:{role:'combobox','aria-autocomplete':'list','aria-expanded':String(open),
      ...(selected ? {'aria-describedby':chipId} : {}),...(open ? {'aria-controls':menuId} : {}),
      ...(open && current ? {'aria-activedescendant':menuId+candidates.indexOf(current)} : {})} as Record<string,string>};
}
