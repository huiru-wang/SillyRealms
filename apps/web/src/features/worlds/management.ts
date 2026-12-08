export function parseTags(value:string):string[]{return [...new Set(value.split(/[,，\n]/).map(tag=>tag.trim()).filter(Boolean))];}
export function libraryReturn(value:string|null):string{
 const params=new URLSearchParams(value??'');
 const query=new URLSearchParams();for(const tag of new Set(params.getAll('tag')))if(tag)query.append('tag',tag);
 return '/worlds'+(query.size?'?'+query:'');
}
