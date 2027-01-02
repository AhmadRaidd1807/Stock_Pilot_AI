import { comboPosition } from '../lib/combobox';
import { Children,isValidElement,ReactNode,SelectHTMLAttributes,useEffect,useId,useRef,useState } from 'react';
import { createPortal } from 'react-dom';
import { accountRequest,AccountRequestError } from '../lib/accounts';
import { optionIndex,ProductSelection,selectionLabel } from '../lib/productForm';
export type ComboOption=ProductSelection;
type Props={source?:string;options?:ComboOption[];label:string;value:string;onChange:(value:string,row?:ComboOption)=>void;required?:boolean;disabled?:boolean;legacyLabel?:string;params?:Record<string,string>;hideLabel?:boolean;className?:string;placeholder?:string;multiple?:boolean;values?:string[];onValuesChange?:(values:string[])=>void;initialOption?:ComboOption;disabledIds?:string[];allowInactive?:boolean;clearable?:boolean};
export function comboOption(row:Record<string,unknown>):ComboOption{
 if(!row||!['string','number'].includes(typeof row.id))throw new Error('Identitas pilihan belum valid.');
 const name=String(row.name??row.full_name??row.batch_code??row.code??row.sku??'Pilihan tidak tersedia');
 return {...row,id:String(row.id),name,code:row.name&&row.sku?String(row.sku):row.name&&row.code?String(row.code):undefined,
 secondary:row.secondary?String(row.secondary):row.expiry_date?String(row.expiry_date):undefined} as ComboOption;
}
export default function SearchCombobox({source,options,label,value,onChange,required=false,disabled=false,legacyLabel='',params={},hideLabel=false,className='',placeholder,multiple=false,values=[],onValuesChange,initialOption,disabledIds=[],allowInactive=false,clearable=true}:Props){
 const id=useId(),selectionCache=useRef({source,id:initialOption?.id}),input=useRef<HTMLInputElement>(null),root=useRef<HTMLDivElement>(null),list=useRef<HTMLUListElement>(null),panel=useRef<HTMLDivElement>(null);
 const [query,setQuery]=useState(''),[open,setOpen]=useState(false),[rows,setRows]=useState<ComboOption[]>([]),[selected,setSelected]=useState<ComboOption|null>(initialOption??null);
 const [loading,setLoading]=useState(false),[error,setError]=useState(''),[selectedError,setSelectedError]=useState(''),[active,setActive]=useState(-1),[revision,reload]=useState(0),[offset,setOffset]=useState(0),[more,setMore]=useState(false);
 const [position,setPosition]=useState({top:0,left:0,width:280,maxHeight:280});const paramsKey=JSON.stringify(params);
 useEffect(()=>{if(disabled)setOpen(false)},[disabled]);
 useEffect(()=>{setSelectedError('');if(!value){setSelected(null);return}if(!source)return;if(initialOption?.id===value){setSelected(initialOption);return}if(selectionCache.current.source===source&&selectionCache.current.id===value&&selected?.id===value)return;setSelected(null);const controller=new AbortController();
  void accountRequest<Record<string,unknown>>('/'+source+'/'+encodeURIComponent(value),{signal:controller.signal})
   .then(row=>{if(!controller.signal.aborted){if(String(row.id)!==value)throw new Error('Pilihan tersimpan belum dapat diverifikasi.');setSelected(comboOption(row));selectionCache.current={source,id:value}}})
   .catch(e=>{if(!controller.signal.aborted)setSelectedError(e instanceof Error?e.message:'Pilihan belum dapat dimuat.')});
  return()=>controller.abort();},[source,value,revision,initialOption?.id,initialOption?.name]);
 useEffect(()=>{setOffset(0);setRows([]);setActive(-1);},[source,query,paramsKey]);
 useEffect(()=>{if(!open)return;const controller=new AbortController();setLoading(true);setError('');setActive(-1);
  if(!source){const needle=query.trim().toLocaleLowerCase('id-ID');setRows((options??[]).filter(row=>(selectionLabel(row)+' '+(row.secondary??'')).toLocaleLowerCase('id-ID').includes(needle)));setMore(false);setLoading(false);return;}
  const timer=setTimeout(()=>{const search=new URLSearchParams({...params,limit:'25',offset:String(offset),q:query});if(source==='categories'){if(search.get('active')==='all')search.delete('active');else if(!search.has('active'))search.set('active','true');}
   void accountRequest<Record<string,unknown>[]>('/'+source+'?'+search,{signal:controller.signal})
   .then(async result=>{if(!Array.isArray(result))throw new Error('Respons pilihan belum valid.');
    if(source==='products'&&offset===0&&result.length===0&&query.trim()){
     try{const exact=await accountRequest<Record<string,unknown>>('/product-identifiers/lookup?code='+encodeURIComponent(query.trim()),{signal:controller.signal});if((!params.supplier_id||exact.supplier_id===params.supplier_id)&&(!params.category_id||exact.category_id===params.category_id)&&!(params.active==='true'&&exact.is_active===false))result=[exact]}
     catch(e){if(!(e instanceof AccountRequestError&&e.status===404))throw e;}
    }
    if(!controller.signal.aborted){setMore(result.length===25);setRows(previous=>offset===0?result.map(comboOption):[...previous,...result.map(comboOption).filter(row=>!previous.some(old=>old.id===row.id))])}})
   .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Pilihan belum dapat dimuat.')})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false)});},180);
  return()=>{clearTimeout(timer);controller.abort()};},[source,query,open,revision,paramsKey,offset,options]);
 const selectedStatic=options?.find(row=>row.id===value),current=source?(selected?.id===value?selected:null):selectedStatic;
 const chosen=multiple?values.map(key=>selectionLabel(options?.find(row=>row.id===key)??{id:key,name:'Pilihan tersimpan'})).join(', '):current?selectionLabel(current):value?(source?'Memuat pilihan...':'Pilihan tersimpan'):legacyLabel;
 useEffect(()=>{input.current?.setCustomValidity(required&&!(multiple?values.length:value)?'Pilih '+label.toLowerCase()+' dari daftar.':'');},[required,value,label,multiple,values.join('|')]);
 useEffect(()=>{list.current?.children[active]?.scrollIntoView({block:'nearest'});},[active]);
 useEffect(()=>{if(!open||typeof window==='undefined'||typeof document==='undefined')return;
  const fit=()=>{const rect=input.current?.getBoundingClientRect();if(!rect)return;const viewport=window.visualViewport;
   setPosition(comboPosition(rect,{width:viewport?.width??window.innerWidth,height:viewport?.height??window.innerHeight,top:viewport?.offsetTop,left:viewport?.offsetLeft}));};
  const outside=(e:Event)=>{if(!root.current?.contains(e.target as Node)&&!panel.current?.contains(e.target as Node))setOpen(false)};
  fit();try{if(panel.current?.showPopover){panel.current.setAttribute('popover','manual');panel.current.showPopover()}}catch{/* fallback fixed positioning */}
  document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',fit);window.addEventListener('scroll',fit,true);window.visualViewport?.addEventListener('resize',fit);window.visualViewport?.addEventListener('scroll',fit);
  return()=>{document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',fit);window.removeEventListener('scroll',fit,true);window.visualViewport?.removeEventListener('resize',fit);window.visualViewport?.removeEventListener('scroll',fit)};
 },[open]);
 function choose(row:ComboOption){if(disabled||row.disabled||(!allowInactive&&row.is_active===false&&(source==='categories'||params.active==='true'))||disabledIds.includes(row.id))return;setSelected(row);selectionCache.current={source,id:row.id};
  if(multiple){onValuesChange?.(row.id===''?[]:values.includes(row.id)?values.filter(key=>key!==row.id):[...values,row.id])}else{onChange(row.id,row);setOpen(false)}setQuery('');setActive(-1)}
 const floating=<div ref={panel} className="combo-panel" onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();input.current?.focus();setOpen(false)}}} style={{position:'fixed',margin:0,inset:'auto',left:position.left,top:position.top,width:position.width,maxHeight:position.maxHeight}} onBlur={e=>{if(!root.current?.contains(e.relatedTarget as Node)&&!panel.current?.contains(e.relatedTarget as Node))setOpen(false)}}>
  {loading&&<p role="status" className="p-2 text-sm">Memuat {label.toLowerCase()}...</p>}
  {error&&<p role="alert" className="p-2 text-sm text-alert">{error} <button type="button" onClick={()=>reload(n=>n+1)}>Coba lagi</button></p>}
  {!loading&&!error&&!rows.length&&<p role="status" className="p-2 text-sm">Tidak ada {label.toLowerCase()} yang cocok.</p>}
  <ul ref={list} id={id+'-list'} role="listbox" aria-label={label} aria-multiselectable={multiple||undefined} aria-busy={loading} className="max-h-52 overflow-y-auto">{rows.map((row,index)=><li key={row.id} id={id+'-'+index} role="option" aria-disabled={row.disabled||(!allowInactive&&row.is_active===false&&(source==='categories'||params.active==='true'))||disabledIds.includes(row.id)} aria-selected={multiple?values.includes(row.id):row.id===value} className={'combo-option '+(index===active?'combo-option-active':'')} onMouseDown={e=>e.preventDefault()} onMouseEnter={()=>setActive(index)} onClick={()=>choose(row)}>{selectionLabel(row)}{row.secondary&&<span className="block text-xs text-ink/60">{row.secondary}</span>}</li>)}</ul>
  {source&&more&&<button type="button" disabled={loading} className="w-full p-2 text-sm font-semibold text-teal" onMouseDown={e=>e.preventDefault()} onClick={()=>setOffset(n=>n+25)}>Muat berikutnya</button>}
 </div>;
 const host=typeof document==='undefined'?null:root.current?.closest('dialog')??document.body;
 return <div ref={root} className={'combo-root relative min-w-0 '+className} onBlur={e=>{if(!root.current?.contains(e.relatedTarget as Node)&&!panel.current?.contains(e.relatedTarget as Node))setOpen(false)}}>
  <label htmlFor={id} className={hideLabel?'sr-only':'mb-1 block text-sm font-semibold'}>{label}{required?' *':''}</label>
  <div className="flex gap-1"><div className="relative min-w-0 flex-1"><input ref={input} id={id} role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={open} aria-controls={open?id+'-list':undefined} aria-activedescendant={open&&active>=0?id+'-'+active:undefined} aria-required={required} aria-describedby={hideLabel?undefined:id+'-selection'} disabled={disabled}
   className="combo-input" placeholder={placeholder??'Cari '+label.toLowerCase()+(source==='categories'?' berdasarkan nama atau kode':'')} value={open?query:chosen}
   onFocus={()=>{setOpen(true);setQuery('')}} onClick={()=>setOpen(true)} onChange={e=>{setQuery(e.target.value);setOpen(true)}}
   onKeyDown={e=>{if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();setOpen(true);setActive(index=>optionIndex(e.key,index,rows.length))}
    else if(e.key==='Enter'&&open){e.preventDefault();if(active>=0&&rows[active])choose(rows[active])}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setOpen(false);setQuery('')}
    else if(e.key==='Tab')setOpen(false)}}/>
   <span aria-hidden="true" className="pointer-events-none absolute right-3 top-3 text-ink/50"><svg className="size-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m5 7 5 5 5-5"/></svg></span></div>
   {clearable&&!required&&(multiple?values.length:!!value)&&<button type="button" disabled={disabled} aria-label={'Hapus pilihan '+label.toLowerCase()} className="rounded-xl border border-line px-2 text-xs" onClick={()=>{if(multiple)onValuesChange?.([]);else onChange('');setSelected(null);setQuery('')}}>Hapus</button>}
  </div>
  {!hideLabel&&<p id={id+'-selection'} className="mt-1 text-xs text-ink/60">{(multiple?values.length:value)?'Dipilih: '+chosen:legacyLabel?'Kategori lama: '+legacyLabel+'; pilih kategori terdaftar untuk menggantinya.':required?'Pilih hasil pencarian; teks bebas tidak disimpan.':'Opsional.'}</p>}
  {selectedError&&<p role="alert" className="text-sm text-alert">{selectedError} <button type="button" onClick={()=>reload(n=>n+1)}>Coba lagi</button></p>}
  {open&&(host?createPortal(floating,host):floating)}
 </div>
}
function optionText(node:ReactNode):string {if(typeof node==='string'||typeof node==='number')return String(node);if(Array.isArray(node))return node.map(optionText).join('');if(isValidElement<{children?:ReactNode}>(node))return optionText(node.props.children);return '';}
/** Native-select compatible adapter; rendering/interaction remains the same SearchCombobox. */
export function Select({children,value,defaultValue,onChange,required,disabled,className,multiple,...attributes}:SelectHTMLAttributes<HTMLSelectElement>){
 const [uncontrolled,setUncontrolled]=useState<string|number|readonly string[]|undefined>(defaultValue);
 const options:ComboOption[]=[];
 function collect(nodes:ReactNode){Children.forEach(nodes,node=>{if(!isValidElement<{value?:string|number;disabled?:boolean;children?:ReactNode}>(node))return;
  if(node.type==='option'){const name=optionText(node.props.children);options.push({id:String(node.props.value??name),name,disabled:node.props.disabled})}else collect(node.props.children);});}collect(children);
 const raw=value??uncontrolled??(multiple?[]:options[0]?.id??''),selected=Array.isArray(raw)?raw.map(String):String(raw);
 const notify=(next:string|string[])=>{if(value===undefined)setUncontrolled(next);onChange?.({target:{value:next},currentTarget:{value:next}} as unknown as React.ChangeEvent<HTMLSelectElement>)};
 return <SearchCombobox options={options} label={attributes['aria-label']??attributes.name??'Pilihan'} hideLabel value={Array.isArray(selected)?'':selected} onChange={notify} multiple={multiple} values={Array.isArray(selected)?selected:[]} onValuesChange={notify} clearable={options.some(row=>row.id==='')} required={required} disabled={disabled} className={'combo-select '+(className??'').split(/\s+/).filter(token=>/^(w-|min-w-|max-w-|flex-|shrink-|grow|block$|mt-|mb-|mx-|col-span)/.test(token)).join(' ')} placeholder={options.find(row=>row.id==='')?.name??'Pilih opsi'}/>;
}
