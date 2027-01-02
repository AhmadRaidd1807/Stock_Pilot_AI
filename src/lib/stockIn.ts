import { optionalSellingPrice } from './productForm';
export type StockInBody={product_id:string;qty:number;expiry_date:string;reason:string;sell_price:string|null};
export function stockInBody(product:{id:string;is_active?:boolean},qty:string,expiry:string,reason:string,note:string,price:string,today:string):StockInBody{
 const count=Number(qty),date=new Date(expiry+'T00:00:00Z'),description=(reason+(note?': '+note:'')).trim();
 if(!product.id||product.is_active===false)throw new Error('Pilih produk aktif yang terdaftar.');
 if(!Number.isSafeInteger(count)||count<1||count>100000)throw new Error('Jumlah harus bilangan bulat 1 sampai 100000.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(expiry)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==expiry||expiry<today)throw new Error('Tanggal kedaluwarsa wajib valid dan tidak boleh lewat.');
 if(!description||description.length>240)throw new Error('Alasan penerimaan wajib diisi, maksimal 240 karakter.');
 return {product_id:product.id,qty:count,expiry_date:expiry,reason:description,sell_price:optionalSellingPrice(price)};
}
export function stockInAttempt(makeId:()=>string){
 let prior:{id:string;fingerprint:string}|null=null;
 return {prepare(body:StockInBody){const fingerprint=JSON.stringify(body);if(prior&&prior.fingerprint!==fingerprint)throw new Error('Pastikan penerimaan sebelumnya sebelum mengubah data.');prior??={id:makeId(),fingerprint};return {...body,request_id:prior.id}},clear(){prior=null}};
}
