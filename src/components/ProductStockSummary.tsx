import { useEffect,useState } from 'react';
import { accountRequest } from '../lib/accounts';
type Summary={batch_count:number;batch_stock:number;expired_units:number;expiring_units:number};
export default function ProductStockSummary({productId}:{productId:string}){
 const [data,setData]=useState<Summary|null>(null),[error,setError]=useState('');
 useEffect(()=>{const controller=new AbortController();setData(null);setError('');void accountRequest<Summary>('/receiving/product/'+productId+'/summary',{signal:controller.signal}).then(result=>{
 if(!['batch_count','batch_stock','expired_units','expiring_units'].every(key=>Number.isInteger(result[key as keyof Summary])&&result[key as keyof Summary]>=0))throw new Error('Ringkasan batch belum valid.');setData(result);
 }).catch(e=>{if(!controller.signal.aborted)setError(e.message)});return()=>controller.abort()},[productId]);
 return <section className="my-3 rounded-xl bg-ink/5 p-3 text-sm"><h3 className="font-semibold">Kondisi batch</h3>{data?<p>{data.batch_count} batch / {data.batch_stock} unit dalam batch / {data.expired_units} kedaluwarsa / {data.expiring_units} mendekati kedaluwarsa</p>:<p>{error||'Memuat ringkasan batch...'}</p>}</section>
}
