// Positions refer to the saved template, even when the sample spans multiple lines.
export default function promptParts(template:string, args:string) {
  let from = 0;
  const argument = args.trim() ? args : '';
  return template.split(/(\{\{args\}\})/g).map((raw,index) => {
    const start = from;
    from += raw.length;
    const variable = index % 2 === 1;
    return {from:start,to:from,variable,text:variable ? argument : raw};
  });
}
