export function moneyCents(value:string):bigint{
 if(!/^\d{1,12}(\.\d{1,2})?$/.test(value))throw new Error('Nominal harus angka non-negatif dengan maksimal dua desimal.');
 const [whole,fraction='']=value.split('.');return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
}
export function moneyText(cents:bigint):string{return (cents/100n).toString()+'.'+(cents%100n).toString().padStart(2,'0')}
export function cartTotal(items:{price:string;qty:number}[]):string{
 const cents=items.reduce((sum,item)=>{if(!Number.isInteger(item.qty)||item.qty<1||item.qty>100000)throw new Error('Jumlah tidak valid.');return sum+moneyCents(item.price)*BigInt(item.qty)},0n);
 const text=moneyText(cents);moneyCents(text);return text;
}
