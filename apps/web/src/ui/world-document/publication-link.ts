export function publicationLink(value:string|undefined):string|undefined {
  if(!value)return undefined;
  try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:undefined;}
  catch{return undefined;}
}
