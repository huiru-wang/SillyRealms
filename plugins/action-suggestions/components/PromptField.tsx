import React, {useLayoutEffect, useRef} from 'react';
import editorTools from './EditorTools.js';
import promptParts from './promptParts';

const {Annotation, Compartment, Decoration, EditorState, EditorView, Transaction, WidgetType,
  drawSelection, history, historyKeymap, insertNewline, keymap, placeholder, standardKeymap}=editorTools();
const externalValue=Annotation.define();
type Editor = InstanceType<typeof EditorView>;
type Field = {focus():void; insertArgument():void};
type Props = {
  id:string; label:string; value:string; locked:boolean; onChange:(value:string)=>void;
  chip?:string; sample?:string; hint:string; emptyLabel:string;
  onArgumentClick?:()=>void; onReady?:(field:Field|null)=>void;
};

class InlineLabel extends WidgetType {
  constructor(readonly text:string, readonly kind:'chip'|'argument'|'empty') { super(); }
  eq(other:InlineLabel) { return this.text===other.text && this.kind===other.kind; }
  get lineBreaks() { return this.text.split('\n').length-1; }
  toDOM() {
    const node=document.createElement(this.kind==='chip' ? 'span' : 'mark');
    node.className='prompt-'+this.kind;
    node.textContent=this.text;
    return node;
  }
}

function appearance(props:Props) {
  const marks=EditorView.decorations.compute(['doc'], state=>{
    if (props.chip) return Decoration.set(Decoration.widget({widget:new InlineLabel(props.chip,'chip'),side:-1}).range(0));
    const parts=promptParts(state.doc.toString(),props.sample ?? '');
    return Decoration.set(parts.filter(part=>part.variable).map(part=>
      Decoration.replace({widget:new InlineLabel(part.text || props.emptyLabel,part.text ? 'argument' : 'empty')}).range(part.from,part.to)));
  });
  return [marks, EditorState.readOnly.of(props.locked), EditorView.editable.of(!props.locked),
    EditorView.contentAttributes.of({id:props.id,role:'textbox','aria-label':props.label,'aria-multiline':'true','aria-readonly':String(props.locked)}),
    props.chip ? placeholder(props.hint) : []];
}

// Split a spanning edit around the protected variables. The insertion is applied exactly once.
const protectArguments=EditorState.transactionFilter.of(tr=>{
  if (!tr.docChanged) return tr;
  const variables=promptParts(tr.startState.doc.toString(),'').filter(part=>part.variable);
  let protectedEdit=false, insertAt=0;
  const edits=[];
  tr.changes.iterChanges((from,to,_newFrom,_newTo,insert)=>{
    const touched=variables.filter(part=>from<part.to && to>part.from);
    if (!touched.length) { edits.push({from,to,insert}); return; }
    protectedEdit=true;
    insertAt=Math.min(from,touched[0].from);
    if (insert.length) edits.push({from:insertAt,insert});
    let pos=from;
    for (const part of touched) {
      if (pos<part.from) edits.push({from:pos,to:part.from});
      pos=part.to;
    }
    if (pos<to) edits.push({from:pos,to});
  });
  if (!protectedEdit) return tr;
  if (!edits.length) return [];
  const changes=tr.startState.changes(edits);
  return {changes, selection:{anchor:changes.mapPos(insertAt,1)}, scrollIntoView:tr.scrollIntoView,
    userEvent:tr.annotation(Transaction.userEvent)};
});

export default function PromptField(props:Props) {
  const host=useRef<HTMLDivElement>(null);
  const view=useRef<Editor|null>(null);
  const latest=useRef(props);
  const config=useRef(new Compartment()).current;
  useLayoutEffect(()=>{latest.current=props;});
  useLayoutEffect(()=>{
    const initial=latest.current;
    const editor=new EditorView({parent:host.current,doc:initial.value,extensions:[
      config.of(appearance(initial)),EditorView.lineWrapping,drawSelection(),history(),
      keymap.of([...historyKeymap,{key:'Enter',run:insertNewline},...standardKeymap]),
      initial.chip ? [] : [protectArguments,EditorView.atomicRanges.of(v=>
        Decoration.set(promptParts(v.state.doc.toString(),'').filter(p=>p.variable).map(p=>Decoration.mark({}).range(p.from,p.to))))],
      EditorView.updateListener.of(update=>{
        if (update.docChanged && !update.transactions.some(tr=>tr.annotation(externalValue)))
          latest.current.onChange(update.state.doc.toString());
      }),
    ]});
    view.current=editor;
    initial.onReady?.({
      focus:()=>editor.focus(),
      insertArgument:()=>{
        if (editor.state.readOnly) return;
        editor.dispatch(editor.state.replaceSelection('{{args}}'));
        editor.focus();
      },
    });
    return ()=>{initial.onReady?.(null);editor.destroy();view.current=null;};
  },[config]);
  useLayoutEffect(()=>{
    view.current.dispatch({effects:config.reconfigure(appearance(latest.current))});
  },[config,props.chip,props.sample,props.hint,props.emptyLabel,props.locked,props.label,props.id]);
  useLayoutEffect(()=>{
    const editor=view.current;
    if (editor.state.doc.toString()!==props.value)
      editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:props.value},filter:false,
        annotations:[externalValue.of(true),Transaction.addToHistory.of(false)]});
  },[props.value]);
  return <div ref={host} className="prompt-field" onClick={event=>{
    if ((event.target as Element).closest('mark')) latest.current.onArgumentClick?.();
  }}/>;
}
