import {themeClass} from '../ui/theme-contract.js';
import {composerMarkdown} from './composer-markdown.js';
import {useLayoutEffect, useRef, type RefObject} from 'react';
import {Annotation, Compartment, EditorSelection, EditorState, StateEffect, StateField, Transaction} from '@codemirror/state';
import {Decoration, EditorView, WidgetType, drawSelection, keymap, placeholder} from '@codemirror/view';
import {standardKeymap, insertNewline, history, historyKeymap, invertedEffects, isolateHistory} from '@codemirror/commands';
type RegisteredCommand={key:string};
import styles from '../ui/styles/Sessions.module.css';

const bind = StateEffect.define<RegisteredCommand | null>();
const fromRuntime = Annotation.define<boolean>();
const token = StateField.define<RegisteredCommand | null>({
  create: () => null,
  update(entry, tr) {
    for (const effect of tr.effects) if (effect.is(bind)) return effect.value;
    if (entry && tr.docChanged && tr.changes.touchesRange(0,entry.key.length)) return null;
    return entry;
  },
});

function removeToken(view:EditorView) {
  const entry = view.state.field(token), range = view.state.selection.main;
  if (!entry || !range.empty || range.head !== entry.key.length+1) return false;
  view.dispatch({changes:{from:0,to:range.head},selection:{anchor:0},effects:bind.of(null),
    annotations:[Transaction.userEvent.of('delete.backward'),isolateHistory.of('full')]});
  return true;
}

export function chooseCommand(view:EditorView, entry:RegisteredCommand, args:string) {
  const prefix = entry.key+' ';
  const to = view.state.doc.length - args.replace(/\r\n/g,'\n').length;
  const range = view.state.selection.main;
  const map = (pos:number) => prefix.length + Math.max(0,pos-to);
  view.dispatch({changes:{from:0,to,insert:prefix},selection:{anchor:map(range.anchor),head:map(range.head)},
    effects:bind.of(entry),annotations:[Transaction.userEvent.of('input.complete'),isolateHistory.of('full')],scrollIntoView:true});
  view.focus();
}

type Chip = {id:string; title:string; style?:{backgroundColor:string; color:string}};
function hintNode(text: string) {
  const node = document.createElement('span');
  node.className = themeClass('composer-placeholder');
  node.textContent = text;
  return node;
}

class CommandWidget extends WidgetType {
  constructor(readonly chip:Chip, readonly hint:string) { super(); }
  eq(other:CommandWidget) {
    return other.chip.title===this.chip.title && other.chip.id===this.chip.id &&
      other.chip.style?.backgroundColor===this.chip.style?.backgroundColor && other.chip.style?.color===this.chip.style?.color && other.hint===this.hint;
  }
  toDOM() {
    const wrapper=document.createElement('span');
    wrapper.className=styles.commandToken!;
    const span = document.createElement('span');
    span.className = styles.commandChip!;
    span.id = this.chip.id;
    span.textContent = this.chip.title;
    if (this.chip.style) {
      span.style.setProperty('--command-brand-bg',this.chip.style.backgroundColor);
      span.style.setProperty('--command-brand-fg',this.chip.style.color);
    }
    wrapper.append(span);
    if (this.hint) {
      const hint = hintNode(this.hint);
      hint.classList.add(styles.commandHint!);
      hint.setAttribute('aria-hidden','true');
      wrapper.append(hint);
    }
    return wrapper;
  }
}

type Props = {
  hidden:boolean; editor:RefObject<EditorView|null>; text:string; selected:RegisteredCommand|undefined;
  chip:Chip|null; hint:string; attributes:Record<string,string>;
  getPrediction:()=>string|null;
  onEdit:(text:string,entry:RegisteredCommand|null)=>void;
  onKey:(event:KeyboardEvent)=>boolean;
};

function appearance({chip,hint,attributes}:Props) {
  const marks = EditorView.decorations.compute([token,'doc'], state=>{
    const entry=state.field(token);
    if (!entry || !chip) return Decoration.none;
    const end = entry.key.length+1;
    const widget = new CommandWidget(chip,state.doc.length===end ? hint : '');
    return Decoration.set(Decoration.replace({widget}).range(0,end));
  });
  return [marks,EditorView.contentAttributes.of({...attributes,'aria-placeholder':hint}),
    placeholder(!chip && hint ? () => hintNode(hint) : '')];
}

// CM positions count a line break as one unit; preserve untouched CRLFs in SDK drafts.
function rawOffset(text:string,pos:number) {
  let i=0;
  for (let n=0;n<pos;n++) i += text.startsWith('\r\n',i) ? 2 : 1;
  return i;
}

export function acceptPrediction(view:EditorView, text:string|null) {
  if (!text || view.state.doc.length || view.composing) return false;
  const insert = view.state.toText(text);
  view.dispatch({changes:{from:0,insert},selection:{anchor:insert.length},scrollIntoView:true,
    annotations:[Transaction.userEvent.of('input.complete'),isolateHistory.of('full')]});
  return true;
}

export function ComposerEditor(props:Props) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props), raw = useRef(props.text);
  const config = useRef(new Compartment()).current;
  const {editor} = props;
  useLayoutEffect(()=>{latest.current=props;});
  useLayoutEffect(()=>{
    const initial = latest.current;
    raw.current=initial.text;
    // A modified Space can also emit insertText. Keep that native edit out of the soft-keyboard path.
    let nativeSpace = false;
    const view = new EditorView({parent:host.current!,state:EditorState.create({
      doc:initial.text,extensions:[
        token.init(()=>initial.selected ?? null),history(),drawSelection(),EditorView.lineWrapping,composerMarkdown,
        invertedEffects.of(tr=>{
          const before=tr.startState.field(token);
          return before===tr.state.field(token) ? [] : [bind.of(before)];
        }),
        EditorView.atomicRanges.of(view=>{
          const entry=view.state.field(token);
          return entry ? Decoration.set(Decoration.mark({}).range(0,entry.key.length+1)) : Decoration.none;
        }),
        EditorState.transactionFilter.of(tr=>{
          const entry=tr.state.field(token);
          if (!entry) return tr;
          const r=tr.newSelection.main, end=entry.key.length+1;
          if (r.empty && r.head<end) return [tr,{selection:{anchor:end},sequential:true}];
          if (!r.empty && r.from<end && (r.from!==0 || r.to<end)) {
            return [tr,{selection:EditorSelection.single(r.anchor<r.head?0:Math.max(end,r.to),r.anchor<r.head?Math.max(end,r.to):0),sequential:true}];
          }
          return tr;
        }),
        EditorView.domEventHandlers({
          keydown(event,view) {
            if (event.isComposing || event.keyCode===229 || view.composing) return false;
            const plainKey = !event.repeat && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
            nativeSpace = event.key===' ' && !plainKey;
            if (plainKey && (event.key===' ' || event.key==='Tab') && acceptPrediction(view, latest.current.getPrediction())) return true;
            return latest.current.onKey(event) || (event.key==='Backspace' && removeToken(view));
          },
          keyup() { nativeSpace = false; return false; },
          blur() { nativeSpace = false; return false; },
          beforeinput(event,view) {
            if (!event.cancelable || event.isComposing) return false;
            if (!nativeSpace && event.inputType==='insertText' && event.data===' ') return acceptPrediction(view, latest.current.getPrediction());
            return event.inputType==='deleteContentBackward' && removeToken(view);
          },
        }),
        keymap.of([...historyKeymap,{key:'Enter',run:insertNewline,shift:insertNewline},...standardKeymap]),config.of(appearance(initial)),
        EditorView.updateListener.of(update=>{
          if (!update.docChanged && update.startState.field(token)===update.state.field(token)) return;
          if (update.transactions.some(tr=>tr.annotation(fromRuntime))) return;
          let end=0, text='';
          const original=raw.current;
          update.changes.iterChanges((a,b,_from,_to,insert)=>{
            const first=rawOffset(original,a);
            text+=original.slice(end,first)+insert.toString();
            end=rawOffset(original,b);
          });
          raw.current=text+original.slice(end);
          latest.current.onEdit(raw.current,update.state.field(token));
        }),
      ],
    })});
    // Composing keystrokes belong to the IME. Let the native edit proceed without running editor keymaps.
    let composing=false;
    const start=()=>{composing=true;},finish=()=>{composing=false;};
    view.contentDOM.addEventListener('compositionstart',start,true);
    view.contentDOM.addEventListener('compositionend',finish,true);
    view.contentDOM.addEventListener('blur',finish,true);
    const composingKey = (event:KeyboardEvent) => {
      if (composing || event.isComposing || event.keyCode===229) event.stopImmediatePropagation();
    };
    view.contentDOM.addEventListener('keydown',composingKey,true);
    editor.current=view;
    return ()=>{
      view.contentDOM.removeEventListener('compositionstart',start,true);
      view.contentDOM.removeEventListener('compositionend',finish,true);
      view.contentDOM.removeEventListener('blur',finish,true);
      view.contentDOM.removeEventListener('keydown',composingKey,true);
      editor.current=null;
      view.destroy();
    };
  },[editor,config]);

  useLayoutEffect(()=>{
    const view=editor.current!;
    if (raw.current===props.text) return;
    const before=view.state.doc.toString(), after=props.text.replace(/\r\n?/g,'\n');
    let a=0,b=before.length,c=after.length;
    while(a<b && a<c && before[a]===after[a]) a++;
    while(b>a && c>a && before[b-1]===after[c-1]) {b--;c--;}
    raw.current=props.text;
    view.dispatch({changes:{from:a,to:b,insert:after.slice(a,c)},effects:bind.of(props.selected ?? null),
      annotations:[fromRuntime.of(true),Transaction.addToHistory.of(false)]});
  },[props.text,props.selected,editor]);
  const visualKey=JSON.stringify([props.chip,props.hint,props.attributes]);
  useLayoutEffect(()=>{editor.current!.dispatch({effects:config.reconfigure(appearance(latest.current))});},[config,editor,visualKey]);
  return <div hidden={props.hidden} className={styles.commandEditor+' '+themeClass('composer-editor')} ref={host}/>;
}
