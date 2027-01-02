import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
test('Supabase SDK transport permits Auth but blocks direct PostgREST requests',async()=>{
 let options,calls=0;
 const context=vm.createContext({exports:{},require:()=>({createClient:(url,key,config)=>{options=config;return {};}}),
   URL,AbortSignal,window:{isSecureContext:true},atob,fetch:async()=>{calls++;return {ok:true};}});
 const source=fs.readFileSync('src/lib/supabase.ts','utf8').replaceAll('import.meta.env', '({VITE_SUPABASE_URL:"https://test.supabase.co",VITE_SUPABASE_ANON_KEY:"sb_publishable_test",DEV:false})');
 vm.runInContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,context);
 await options.global.fetch('https://test.supabase.co/auth/v1/user');assert.equal(calls,1);
 for(const path of ['/rest/v1','/rest/v1/profiles','/rest/v1/rpc/something'])await assert.rejects(options.global.fetch('https://test.supabase.co'+path),/melalui backend/);
 assert.equal(calls,1);
});
test('frontend feature sources contain no direct business table or RPC access',()=>{
 for(const file of ['src/lib/auth.tsx','src/pages/Assistant.tsx','src/pages/Operations.tsx','src/components/SalesCart.tsx']){
  const source=fs.readFileSync(file,'utf8');assert.doesNotMatch(source,/(?:supabase|client)\s*\.\s*(?:from|rpc)\s*\(/);
  assert.ok(!source.includes('x-stockpilot-backend'));assert.ok(!source.includes('SUPABASE_BACKEND_GATE_SECRET'));
 }
 const source=fs.readFileSync('src/lib/auth.tsx','utf8');assert.match(source,/accountRequest.*\("\/me"\)/);
 assert.match(source,/15 \* 60 \* 1000/);assert.match(source,/cleanupPush/);
});
