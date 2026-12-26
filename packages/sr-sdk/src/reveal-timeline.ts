import {groupEnds,joinedGrapheme} from './text-segments.js';

export type Reveal={from:number;to:number;start:number;duration:number};
const maxGroups=12, maxDelay=320;

// Read across delta boundaries, including a closing quote after punctuation.
function pause(text:string,offset:number){
  const tail=text.slice(Math.max(0,offset-8),offset);
  if(/[。！？!?….\n][”’」』）)"'\s]*$/u.test(tail))return 48;
  if(/[，,；;：:][”’」』）)"'\s]*$/u.test(tail))return 18;
  return 0;
}

// One monotonic timeline per message. Only the recent tail can carry animation
// debt, even when a provider flushes a whole chapter in one event.
export class RevealTimeline {
  private groups:Reveal[]=[];
  private lastArrival=0;
  private speed=0;

  reset(){
    this.groups=[];
    this.lastArrival=this.speed=0;
  }

  advance(before:string,after:string,now:number):Reveal[]{
    this.groups=this.groups.filter(group=>group.start+group.duration>now);
    let boundary=before.length;
    if(!after.startsWith(before)){
      // Closing emphasis can remove previously visible delimiters. Require
      // every old letter to match in order before revealing the new suffix.
      // A more complex rewrite (table, link, entity...) settles immediately.
      let prefix=0;
      while(prefix<after.length&&before[prefix]===after[prefix])prefix++;
      this.groups=this.groups.filter(group=>group.to<=prefix);
      boundary=prefix;
      for(let i=prefix;i<before.length;i++){
        if(before[i]===after[boundary])boundary++;
        else if(!/[*_~]/u.test(before[i]!))return this.groups;
      }
    }
    const added=after.length-boundary;
    if(!added)return this.groups;
    const elapsed=now-this.lastArrival;
    if(!this.lastArrival||elapsed>500)this.speed=0;
    else{
      const weight=1-Math.exp(-elapsed/500);
      this.speed=this.speed*(1-weight)+1000*added/Math.max(1,elapsed)*weight;
    }
    this.lastArrival=now;
    const burst=added>96||this.speed>300;
    const fast=burst||this.speed>110;
    const duration=burst?260:fast?310:360;
    const step=burst?40:fast?54:72;
    const budget=burst?180:fast?240:maxDelay;
    const target=burst?12:fast?8:this.speed>65?5:3;
    // Skip a very large prefix immediately. Segment only bounded new text.
    let from=Math.max(boundary,after.length-96);
    if(from>boundary){
      this.groups=[];
    }
    const joined=joinedGrapheme(after,from);
    if(joined){
      this.groups=this.groups.filter(group=>group.to<=joined.from);
      from=joined.to;
    }
    if(from>=after.length)return this.groups;
    const suffix=after.slice(from);
    const ends=groupEnds(suffix,target);
    // Share the remaining time with the previous batch. Merge excess groups
    // instead of starting several at once when that batch filled the window.
    const minStep=Math.ceil((duration+budget)/maxGroups);
    const last=this.groups.at(-1)?.start??-Infinity;
    // Let a faster cadence drain an existing queue without overtaking it.
    const deadline=Math.min(now+maxDelay,Math.max(now+budget,last+minStep));
    const available=deadline-Math.max(last,now-minStep);
    const slots=Math.min(maxGroups-this.groups.length,Math.floor(available/minStep));
    const count=Math.min(ends.length,Math.max(1,slots));
    let cursor=from;
    for(let i=0;i<count;i++){
      const to=from+ends[Math.ceil((i+1)*ends.length/count)-1]!;
      const previous=this.groups.at(-1)?.start;
      let start=now;
      if(previous!==undefined){
        const room=(deadline-previous)/(count-i);
        start=Math.max(now,previous+Math.min(room,step+pause(after,cursor)));
      }
      this.groups.push({from:cursor,to,start,duration});
      cursor=to;
    }
    if(this.groups.length>maxGroups)this.groups.splice(0,this.groups.length-maxGroups);
    return this.groups;
  }
}
