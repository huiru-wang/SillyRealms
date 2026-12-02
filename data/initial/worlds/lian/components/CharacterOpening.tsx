import React, {useRef, useState} from 'react';
import {useSRWorld, useSRSession, useSRStateAPI} from '@sillyrealms/sdk';
import OriginQuestions from './OriginQuestions';
import type {Value, Write} from '@sillyrealms/sdk';

const chapters = ['卡说明', '作者的话', '世界观简示', '选择开局', '本局设置', '人设初始化', '这些年'];
const fields = ['姓名', '性别', '开局年龄', '民间身份', '技能', '背景', '经历', '性格'] as const;
type Form = Record<typeof fields[number], string>;
type Answer = {问题:string; 答案:string; 关键词:string};

type StateAPI = ReturnType<typeof useSRStateAPI>;

function equalValue(a: Value | undefined, b: Value): boolean {
  if (a === b) return true;
  if (Array.isArray(b)) return Array.isArray(a) && a.length === b.length && b.every((v, i) => equalValue(a[i], v));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a)) return false;
  return Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([k, v]) => equalValue(a[k], v));
}

export async function saveOpening(api: StateAPI, form: Form, answers: Answer[], difficulty: string, fantasy: boolean, spirits: boolean) {
  const age = Number(form.开局年龄.trim() || 22);
  if (!Number.isInteger(age) || age < 16 || age > 60) throw Error('年龄须为 16 至 60 岁的整数。');
  if (answers.length !== 5 || answers.some(answer => !answer.答案)) throw Error('请先答完五问。');
  const persona = {
    姓名: form.姓名.trim(), 背景: form.背景.trim(), 经历: form.经历.trim(), 性格: form.性格.trim(),
    游玩偏好: '', 开局年龄: age,
    五问: answers,
  };
  const session = {scope: 'session'} as const;
  const message = {scope: 'message'} as const;
  const isComplete = async () => (await api.query(session, ['建角完成']))[0]?.value === true;
  if (await isComplete()) return;

  async function save(scope: typeof session | typeof message, updates: Write[]) {
    const results = await api.update(scope, updates);
    const failed = results.find(row => !row.success);
    if (failed) throw Error(failed.path + '：' + failed.errorCode);
    const stored = await api.query(scope, updates.map(row => row.path));
    if (results.length !== updates.length || !updates.every((row, i) => equalValue(stored[i]?.value, row.value))) {
      throw Error('建角资料未完整保存，请重新确认。');
    }
  }
  await save(session, [
    {path: '人设', value: persona},
    {path: '游玩设置.难度', value: difficulty || '普通'},
    {path: '游玩设置.仙侠', value: fantasy},
    {path: '游玩设置.志怪', value: spirits},
  ]);
  await save(message, [
    {path: 'user.性别', value: form.性别.trim()},
    {path: 'user.年龄', value: age},
    {path: 'user.民间身份', value: form.民间身份.trim()},
    {path: 'user.技能', value: form.技能.trim()},
  ]);
  await save(session, [{path: '建角完成', value: true}]);

}

const paper = `
.chronicle {color:#293c3e;background:#f6f3eb;height:100%;overflow:auto;box-sizing:border-box;padding:clamp(18px,4vw,48px);padding-bottom:calc(2rem + var(--sr-story-bottom-inset,0px));font:16px/1.65 "STSong","Songti SC",serif}
.chronicle .chapter {max-width:37rem;margin:0 auto}.chronicle header span:last-child {color:#963c35}.chronicle[data-page="4"] .choice {padding:1rem 1.2rem;margin:.65rem 0;border-left:3px solid #36584b}.chronicle[data-page="4"] .choice small {display:inline-block;margin-top:.2rem}.chronicle[data-page="4"] .choice:disabled {border-left-color:#87988a}.chronicle[data-page="4"] footer button {width:100%}
.chronicle header,.chronicle footer {display:flex;align-items:center;justify-content:space-between;gap:.75rem}
.chronicle header {border-bottom:1px solid #b6a387;padding-bottom:.5rem;color:#735843}
.chronicle h1 {font-size:clamp(1.5rem,4vw,2.25rem);line-height:1.4;margin:1.1rem 0}
.chronicle img {width:100%;max-height:15rem;object-fit:contain}
.chronicle label {display:block;margin:.6rem 0}
.chronicle input,.chronicle select,.chronicle textarea,.chronicle button {font:inherit;color:inherit}
.chronicle input:not([type=checkbox]),.chronicle select,.chronicle textarea {display:block;width:100%;box-sizing:border-box;padding:.35rem .55rem;border:1px solid #aa947b;border-radius:3px;background:#fffaf0}
.chronicle button {padding:.4rem .85rem;background:#fffbf1;border:1px solid #a99378;border-radius:3px;cursor:pointer}
.chronicle button:disabled {opacity:.55;cursor:default}
.chronicle .choice {display:block;width:100%;text-align:left;margin:.45rem 0}
.chronicle footer {margin-top:1.2rem;flex-wrap:wrap}
.chronicle button.primary {background:#623c31;border-color:#623c31;color:white}
`;

export default function CharacterOpening() {
  const api = useSRStateAPI(), {status} = useSRSession();
  const cover = useSRWorld().assetUrl('sr-asset://assets/opening.svg');
  const [page, setPage] = useState(0);
  const [form, setForm] = useState<Form>({姓名:'', 性别:'', 开局年龄:'', 民间身份:'', 技能:'', 背景:'', 经历:'', 性格:''});
  const [difficulty, setDifficulty] = useState('');
  const [fantasy, setFantasy] = useState(false), [spirits, setSpirits] = useState(false);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [summary, showSummary] = useState(false);
  const identity = [...fields.map(key => key + '：' + (form[key] || (key === '开局年龄' ? '22' : '留空'))),
    '难度：' + (difficulty || '普通'), '要素：' + ([fantasy && '仙侠', spirits && '志怪'].filter(Boolean).join('、') || '无'),
    ...answers.map(answer => answer.问题 + ' ' + answer.答案 + (answer.关键词 ? ' · ' + answer.关键词 : ''))].join('\n');
  const submitting = useRef(false);
  const ageInput = useRef<HTMLInputElement>(null);
  async function advance() {
    if (submitting.current) return;
    setError('');
    if (page === 5 && ageInput.current && !ageInput.current.reportValidity()) return;
    if (page < 6) { setPage(page + 1); return; }
    submitting.current = true;
    setBusy(true);
    try { await saveOpening(api, form, answers, difficulty, fantasy, spirits); }
    catch (e) { setError(e instanceof Error ? e.message : '保存失败，请重试。'); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <section className="chronicle" data-page={page+1}><style>{paper}</style><div className="chapter">
    <header><span>{chapters[page]}</span><span>0{page + 1} / 07</span></header>
    {page === 0 && <><h1>灭仇家满门之后，<br/>我收养了想对我复仇的孤女</h1>
      {cover && <img src={cover} alt="开局水墨图"/>}
      <p>武侠 · 仙侠朋克 · 双主角</p><p>填妥人设与五问后，在会话输入框写下第一步行动。</p><p>原作 高松特灯灯 · 类脑社区 / Discord 发布<br/>禁止商用，二次创作请注明出处。</p></>}
    {page === 1 && <><h1>作者的话</h1><p>这里是高松特灯灯。这张卡的灵感来自于一个小短漫，我个人很吃这种扭曲的情感关系，所以写了！</p>
      <p>这张卡也是新人的第一张卡，大家的反馈会成为我继续更新的动力！</p><p>本卡世界观全部手写过滤精修。推荐使用gemini3.7f等活人感较强的模型。</p><p>江湖手札里可以切换难度、要素和线路。有bug请及时反馈，爱你们❤️</p></>}
    {page === 2 && <><h1>大顺，1878 年</h1><p>江南水乡，木船摇橹，华灯初上。</p>
      <p>江湖纷纷扰扰，一桩灭门的惨案，引向了一段未知的命运。</p><p>你，是十年前惨遭黎家宗族灭门的遗孤。历经艰苦，你在杀手组织“仇”中成长，直至今日，大仇得报，一位黎家的遗孤，落到了你的手上。</p></>}
    {page === 3 && <><h1>选择开局</h1><p>决定故事的起点……</p><button className="choice" type="button" onClick={advance}>开局一 · 黎氏灭门之后<br/><small>灭门当夜已过。你带着黎家唯一的遗孤，南下江南。</small></button>
      <button className="choice" type="button" disabled>开局二 · 疯狂灭门之夜<br/><small>后续版本开放</small></button><button className="choice" type="button" disabled>开局三 · 我从未原谅<br/><small>后续版本开放</small></button></>}
    {page === 4 && <><h1>本局设置</h1><label>难度<select value={difficulty} onChange={e => setDifficulty(e.target.value)}>{['','简单','普通','恨仇'].map(item => <option key={item} value={item}>{item || "留空（普通）"}</option>)}</select></label>
      <label><input type="checkbox" checked={fantasy} onChange={e => setFantasy(e.target.checked)}/> 仙侠</label>
      <label><input type="checkbox" checked={spirits} onChange={e => setSpirits(e.target.checked)}/> 志怪</label></>}
    {page === 5 && <><h1>人设初始化</h1><p>各项均可留空。姓名留空时，叙述称你为“你”。</p>{fields.map(field => {
      const props = {value: form[field], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
        setForm({...form, [field]: e.target.value})};
      return <label key={field}>{field}{field === '开局年龄'
        ? <input ref={ageInput} type="number" min={16} max={60} step={1} placeholder="22" {...props}/>
        : field === '性别' ? <select {...props}><option value="">留空</option>{['他','她','ta','futanari'].map(v => <option key={v}>{v}</option>)}</select>
        : field === '姓名' || field === '民间身份' ? <input {...props}/> : <textarea rows={2} {...props}/>}</label>;
    })}</>}
    {page === 6 && <><h1>这些年</h1><OriginQuestions answers={answers} onChange={setAnswers} disabled={busy}/>{answers.length===5 && <><button type="button" onClick={async()=>{
      try { await navigator.clipboard.writeText(identity); setError('身份摘要已复制。'); }
      catch { showSummary(true); }
    }}>复制身份摘要</button>{summary && <textarea aria-label="可手动复制的身份摘要" readOnly value={identity} onFocus={e=>e.target.select()}/>}</>}</>}
    {error && <p role="alert">{error}</p>}
    <footer>{page > 0 && <button type="button" disabled={busy} onClick={() => {setError(''); setPage(page - 1);}}>上一章</button>}
      {page !== 3 && <button className="primary" type="button" onClick={advance} disabled={busy || (page === 6 && (answers.length !== 5 || status !== 'idle'))}>
        {page < 6 ? '下一章' : busy ? '正在保存…' : '完成，开始'}</button>}</footer>
  </div></section>;
}
