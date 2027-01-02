import { moneyCents,moneyText } from './pos';
export type ProductSelection = { id:string; name:string; code?:string; is_active?:boolean; disabled?:boolean; secondary?:string; [key:string]:unknown };
export function selectionLabel(row:ProductSelection):string {
  return row.name+(row.code?' · '+row.code:'')+(row.is_active===false?' (nonaktif)':'');
}
export function optionIndex(key:string,current:number,count:number):number {
  if (!count) return -1;
  if (key==='Home') return 0;
  if (key==='End') return count-1;
  if (key==='ArrowDown') return (current+1)%count;
  if (key==='ArrowUp') return current<=0?count-1:current-1;
  return current;
}
export function productPayload(form:Record<string,string>,editing:boolean):Record<string,unknown> {
  if (!form.category_id&&!editing) throw new Error('Pilih kategori terdaftar sebelum menyimpan.');
  const minimum=Number(form.min_stock);
  if (!Number.isSafeInteger(minimum)||minimum<0) throw new Error('Minimum stok harus bilangan bulat nol atau lebih.');
  return {name:form.name,unit:form.unit,min_stock:minimum,buy_price:form.buy_price||'0',
    supplier_id:form.supplier_id||null,is_active:form.is_active!=='false',...(!editing?{qr_code:form.qr_code||null}:{}),
    ...(form.category_id?{category_id:form.category_id}:{category:form.category||null})};
}

export function optionalSellingPrice(value:string|undefined):string|null {
 const raw=(value??'').trim();return raw===''?null:moneyText(moneyCents(raw));
}
export function productMargin(buy:string,sell:string):{amount:string;margin:string|null}|null {
 try {const cost=moneyCents(buy),price=moneyCents(sell),difference=price-cost;
  const amount=(difference<0n?'-':'')+moneyText(difference<0n?-difference:difference);
  const scaled=price===0n?null:((difference<0n?-difference:difference)*10000n+price/2n)/price;
  return {amount,margin:scaled===null?null:(difference<0n?'-':'')+moneyText(scaled)};
 }catch{return null}
}
export type PriceSaveOutcome={saved:boolean;retry:{id:string;price:string}|null};
export async function saveOptionalProductPrice(id:string|undefined,price:string|null,request:(path:string,options:{method:string;body:string})=>Promise<unknown>):Promise<PriceSaveOutcome>{
 if(price===null)return {saved:true,retry:null};
 if(!id)return {saved:false,retry:null};
 try{await request('/product-prices/'+id,{method:'PUT',body:JSON.stringify({sell_price:price})});return {saved:true,retry:null}}
 catch{return {saved:false,retry:{id,price}}}
}
