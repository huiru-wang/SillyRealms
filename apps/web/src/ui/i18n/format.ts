import {currentLocale} from './instance.js';

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(currentLocale(), options).format(value);
}
export function formatDate(value: number | string | Date, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(currentLocale(), options).format(new Date(value));
}

export function ratio(value:number|null|undefined,total:number|null|undefined):number|null {
  return value!=null && total!=null && total>0 ? value/total : null;
}
export function formatPercent(value:number|null):string {
  return value==null?'—':formatNumber(value,{style:'percent',maximumFractionDigits:1});
}
