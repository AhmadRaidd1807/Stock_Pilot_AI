import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
export function modules(api=async()=>[],hooks={}){
 const cache={};
 const runtime={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:'fragment'};
 function load(name){
  if(cache[name])return cache[name].exports;
  const module={exports:{}};cache[name]=module;
  const code=ts.transpileModule(fs.readFileSync(name,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020}}).outputText;
  const require=path=>path==='react'?hooks:path==='react/jsx-runtime'?runtime:path==='react-dom'?{createPortal:node=>node}:path.endsWith('/accounts')?{accountRequest:api,AccountRequestError:class AccountRequestError extends Error{constructor(message,status){super(message);this.status=status}}}:path.endsWith('/combobox')?load('src/lib/combobox.ts'):path.endsWith('/stockIn')?load('src/lib/stockIn.ts'):path==='./pos'?load('src/lib/pos.ts'):path.endsWith('/productForm')?load('src/lib/productForm.ts'):(path==='./SearchCombobox'||path.endsWith('/SearchCombobox'))?load('src/components/SearchCombobox.tsx'):(()=>{throw Error(path)})();
  vm.runInNewContext('(function(require,module,exports){'+code+'\n})'.replace('\\n','\n'),{setTimeout,clearTimeout,AbortController,Error,URLSearchParams})(require,module,module.exports);
  return module.exports;
 }
 return load;
}
export function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=='object')return[];return [node,...nodes(node.props?.children)];}
export function text(node){if(Array.isArray(node))return node.map(text).join('');if(node===null||node===undefined||typeof node==='boolean')return '';if(typeof node!=='object')return String(node);return text(node.props?.children);}
export function mount(initial,api,entry='default'){
 let cursor=0,tree;const slots=[],queue=[];let props={label:'Kategori',source:'categories',value:'',required:true,...initial};
 const hooks={Children:{forEach:(children,fn)=>{const walk=value=>{if(Array.isArray(value))value.forEach(walk);else if(value!==null&&value!==undefined&&value!==false)fn(value)};walk(children)}},isValidElement:node=>!!node&&typeof node==='object'&&'type' in node,useId:()=>':combo:',useRef:value=>{const i=cursor++;slots[i]??={current:value};return slots[i]},
  useState:value=>{const i=cursor++;slots[i]??={value:typeof value==='function'?value():value};return [slots[i].value,next=>{slots[i].value=typeof next==='function'?next(slots[i].value):next}]},
  useEffect:(effect,deps)=>{const i=cursor++,old=slots[i];if(!old||deps.some((value,index)=>!Object.is(value,old.deps[index]))){slots[i]={deps,cleanup:old?.cleanup};queue.push(()=>{slots[i].cleanup?.();slots[i].cleanup=effect()})}}};
 const component=modules(api,hooks)('src/components/SearchCombobox.tsx')[entry];
 function render(){cursor=0;tree=component(props);queue.splice(0).forEach(run=>run());return tree}
 function find(predicate){return nodes(tree).find(predicate)}
 function input(){return find(n=>n.props?.role==='combobox')}
 function key(key){input().props.onKeyDown({key,preventDefault(){},stopPropagation(){}});render()}
 render();return {render,find,input,key,get tree(){return tree},setProps(next){props={...props,...next};render()},
  async settle(){await new Promise(resolve=>setTimeout(resolve,230));render()},close(){slots.forEach(slot=>slot?.cleanup?.())}};
}
