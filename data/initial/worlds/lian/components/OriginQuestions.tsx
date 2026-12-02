import React from 'react';

type Question = {question: string; options: {label: string; trait: string}[]};
const questions: Question[] = [
  {question: "在「仇」组织，你......", options: [
    {label: "日夜苦练", trait: "你精于武功"},
    {label: "暗中打听灭门真相", trait: "你心思缜密"},
    {label: "结交好友", trait: "你能说会道"},
  ]},
  {question: "第一次动手杀人之后，你.......", options: [
    {label: "感到后悔", trait: "你仍然优柔寡断"},
    {label: "保持冷静", trait: "你懂得生死之理"},
    {label: "感到兴奋", trait: "你享受力量快感"},
  ]},
  {question: "在组织的那些年里，你攒下最多的是.....", options: [
    {label: "钱", trait: "你颇有家资"},
    {label: "情报与把柄", trait: "你情报通达"},
    {label: "武功", trait: "你武功高强"},
    {label: "并没有攒下什么", trait: ""},
  ]},
  {question: "见到黎安时，你.....", options: [
    {label: "感到可悲", trait: "你对黎家的恨难以消解"},
    {label: "感到犹豫", trait: "你对黎家的恨已经两清"},
    {label: "感到同情", trait: "你对黎家的覆灭感到似曾相识"},
  ]},
  {question: "你更希望黎安.....", options: [
    {label: "忘掉过去", trait: "你希望她忘掉过去"},
    {label: "赎罪", trait: "你希望她替黎家赎罪"},
    {label: "迎接新生", trait: "你希望她迎接新生"},
    {label: "平凡一生", trait: "你只要她平凡一生"},
  ]},
];

type Answer = {问题:string; 答案:string; 关键词:string};
type Props = {
  answers: Answer[];
  onChange: (answers: Answer[]) => void;
  disabled?: boolean;
  edit?: boolean;
};

export default function OriginQuestions({answers, onChange, disabled, edit}: Props) {
  function choose(index:number, option:Question['options'][number]) {
    const next = answers.slice();
    next[index] = {问题:questions[index].question, 答案:option.label, 关键词:option.trait};
    onChange(next);
  }
  if (edit) return <>{questions.map((q,i)=><label key={q.question}>{q.question}
    <select value={answers[i]?.答案 ?? ''} disabled={disabled || i > answers.length}
      onChange={e=>{const option=q.options.find(o=>o.label===e.target.value); if(option)choose(i,option);}}>
      <option value="" disabled>请选择</option>{q.options.map(o=><option key={o.label}>{o.label}</option>)}
    </select></label>)}</>;
  const current = questions[answers.length];
  if (current) return <><p>第 {answers.length+1} 问 · {current.question}</p>
    {current.options.map(o=><button key={o.label} type="button" className="choice" disabled={disabled}
      onClick={()=>choose(answers.length,o)}>{o.label}</button>)}</>;
  return <><ol>{answers.map(a=><li key={a.问题}>{a.问题}　{a.答案}</li>)}</ol>
    <button type="button" disabled={disabled} onClick={()=>onChange([])}>重新回答五问</button></>;
}
