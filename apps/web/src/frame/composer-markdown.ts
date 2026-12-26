import {markdownLanguage} from '@codemirror/lang-markdown';
import {syntaxTree} from '@codemirror/language';
import type {Range} from '@codemirror/state';
import {Decoration, EditorView, ViewPlugin, type ViewUpdate} from '@codemirror/view';
import {quoteParts} from '@sillyrealms/sdk/runtime';
import {isCommandDraft} from './commands.js';

const inline:Record<string,string> = {
  StrongEmphasis:'strong', Emphasis:'em', Strikethrough:'del', InlineCode:'code',
};
const hidden = Decoration.replace({});

// Decorations change only the visible representation. CodeMirror retains all source offsets.
function decorate(view:EditorView) {
  const {state}=view, {doc,selection}=state;
  if (!doc.length || isCommandDraft(doc.sliceString(0,2))) return Decoration.none;
  const tree=syntaxTree(state);
  const marks:Range<Decoration>[]=[];
  const editing=(from:number,to:number)=>view.hasFocus && selection.ranges.some(range=>
    range.empty ? from<=range.head && range.head<to : range.from<to && range.to>from);
  const hide=(from:number,to:number)=>{
    if (from<to && doc.lineAt(from).to>=to) marks.push(hidden.range(from,to));
  };
  const wrap=(tagName:string,from:number,to:number)=>{
    if (from<to) marks.push(Decoration.mark({tagName}).range(from,to));
  };

  for (const {from,to} of view.visibleRanges) {
    let start=from;
    const dialogue=(end:number)=>{
      if (end<=start) return;
      for (const part of quoteParts(doc.sliceString(start,end))) {
        marks.push(Decoration.mark({attributes:{'data-md-part':part.part}}).range(start+part.start,start+part.end));
      }
    };
    tree.iterate({from,to,enter(node){
      const {name,from:left,to:right}=node;
      if (right<=from || left>=to) return false;
      // Opaque syntax stays editable as source. Quotes in code, URLs or HTML are not dialogue.
      if (['CodeBlock','FencedCode','HTMLBlock','HTMLTag','Table','Image','URL','LinkTitle','InlineCode'].includes(name)) {
        dialogue(left);
        start=right;
        if (name!=='InlineCode') return false;
      }
      const tag=inline[name];
      if (tag) {
        const {firstChild,lastChild}=node.node;
        if (!firstChild || !lastChild || firstChild.to>=lastChild.from) return;
        wrap(tag,firstChild.to,lastChild.from);
        if (!editing(left,right)) {
          hide(left,firstChild.to);
          hide(lastChild.from,right);
        }
      } else if (name.startsWith('ATXHeading')) {
        const {firstChild,lastChild}=node.node;
        if (!firstChild) return;
        const content=firstChild.to+doc.sliceString(firstChild.to,right).match(/^[ \t]*/)![0].length;
        const end=lastChild?.name==='HeaderMark' && lastChild.from>left ? lastChild.from : right;
        if (content>=end) return;
        wrap('h'+name.slice(-1),content,end);
        if (!editing(left,right)) {
          hide(left,content);
          hide(end,right);
        }
      } else if (name==='QuoteMark') {
        const line=doc.lineAt(left);
        const content=right+(/^[ \t]/.test(doc.sliceString(right,right+1))?1:0);
        if (content>=line.to) return;
        wrap('blockquote',content,line.to);
        if (!editing(line.from,line.to)) hide(left,content);
      } else if (name==='Link') {
        const first=node.node.firstChild;
        const labelEnd=node.node.getChildren('LinkMark')[1];
        if (!first || !labelEnd || first.to>=labelEnd.from ||
            doc.sliceString(labelEnd.to,labelEnd.to+1)!=='(' || doc.lineAt(left).to<right) return;
        // No href in an editable draft. A click moves the caret.
        wrap('a',first.to,labelEnd.from);
        if (!editing(left,right)) {
          hide(left,first.to);
          hide(labelEnd.from,right);
        }
      }
    }});
    dialogue(to);
  }
  return Decoration.set(marks,true);
}

const preview=ViewPlugin.define(view=>({
  decorations:decorate(view),
  composing:false,
  update(update:ViewUpdate) {
    if (view.compositionStarted) {
      this.composing=true;
      this.decorations=this.decorations.map(update.changes);
    } else if (this.composing || update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged ||
        syntaxTree(update.startState)!==syntaxTree(update.state)) {
      this.composing=false;
      this.decorations=decorate(view);
    }
  },
  redraw:0,
  destroy(){cancelAnimationFrame(this.redraw);},
}),{
  decorations:plugin=>plugin.decorations,
  eventObservers:{
    compositionend(_,view){
      cancelAnimationFrame(this.redraw);
      this.redraw=requestAnimationFrame(()=>{if(this.composing)view.dispatch({});});
    },
  },
});

export const composerMarkdown=[
  markdownLanguage,
  EditorView.contentAttributes.of({class:'sr-markdown','data-sr-reading-root':'','data-md-role':'user'}),
  preview,
];
