// Indices refer to the original UTF-16 string. Never reconstruct the text from
// tokens: spaces, punctuation and the exact source spelling belong to the reader.
const words=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'word'}):null;
const graphemes=words&&new Intl.Segmenter(undefined,{granularity:'grapheme'});
const closing=/^[\s，、。！？；：…,.!?;:」』”’）)\]》]+$/u;
const cjk=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

// A delta may extend the previous grapheme (e.g. 👩 + ZWJ + 💻). Never put a
// span boundary inside the combined character, even at a burst cutoff.
export function joinedGrapheme(text:string,offset:number){
  if(!offset||offset>=text.length)return;
  const base=Math.max(0,offset-64);
  const cluster=graphemes?.segment(text.slice(base)).containing(offset-base);
  if(cluster&&base+cluster.index<offset){
    const from=base+cluster.index;
    return {from,to:from+cluster.segment.length};
  }
  if(!graphemes&&/[\uDC00-\uDFFF]/u.test(text[offset]!))return {from:offset-1,to:offset+1};
}

export function groupEnds(text:string,target:number):number[]{
  if(!text)return [];
  // Without a Unicode segmenter keep the batch intact, including joined emoji.
  if(!words)return [text.length];
  const ends:number[]=[];
  let length=0,previousWord=false;
  for(const {segment,index,isWordLike} of words.segment(text)){
    if(closing.test(segment)){
      if(/[。！？!?…\n]/u.test(segment)||(length>=2&&/[，,；;：:]/u.test(segment)))length=target;
      continue;
    }
    const word=!!isWordLike&&!cjk.test(segment);
    const size=Array.from(segment).length;
    if(length&&(length>=target||previousWord||word||length+size>target+1)){
      ends.push(index);
      length=0;
    }
    length+=size;
    previousWord=word;
  }
  ends.push(text.length);
  return ends;
}
