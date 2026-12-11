import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const app=await readFile(new URL('../app.js',import.meta.url),'utf8');
const code=app.slice(app.indexOf('async function requestOwnerQueue('),app.indexOf('\nfunction applyOwnerDashboard('));
test('a late 401 never resends an old decision after logout and a new login',async()=>{
  let release, calls=0;
  const context=vm.createContext({navigator:{onLine:true},PULT_SUPABASE_URL:'https://example',PULT_SUPABASE_PUBLIC_KEY:'public',
    AbortSignal,requestNumber:1,session:{access_token:'old',refresh_token:'old',expires_at:4102444800},
    fetch:async()=>{calls++;if(calls===1)return new Promise(resolve=>release=()=>resolve(new Response('',{status:401})));return Response.json({item:{status:'approved'}});}});
  vm.runInContext('function readOwnerSession(){return session;} async function renewOwnerSession(previous,attempt){return attempt===requestNumber?session:null;}\n'+code,context);
  const pending=vm.runInContext("requestOwnerQueue({operation:'decide',decision:'approve'})",context);
  context.requestNumber=3;context.session={access_token:'new',refresh_token:'new',expires_at:4102444800};release();
  await assert.rejects(pending);assert.equal(calls,1);
});
test('a legitimate token renewal in the same session retries the queue once',async()=>{
  let calls=0;
  const context=vm.createContext({navigator:{onLine:true},PULT_SUPABASE_URL:'https://example',PULT_SUPABASE_PUBLIC_KEY:'public',AbortSignal,
    requestNumber:1,session:{access_token:'old',refresh_token:'old',expires_at:4102444800},
    fetch:async()=>++calls===1?new Response('',{status:401}):Response.json({items:[]})});
  vm.runInContext('function readOwnerSession(){return session;} async function renewOwnerSession(previous,attempt){return attempt===requestNumber?session:null;}\n'+code,context);
  await vm.runInContext('requestOwnerQueue()',context);assert.equal(calls,2);
});
test('a session changed in another tab cannot retry an old decision even without a dashboard request change',async()=>{
  let release,calls=0;
  const context=vm.createContext({navigator:{onLine:true},PULT_SUPABASE_URL:'https://example',PULT_SUPABASE_PUBLIC_KEY:'public',AbortSignal,
    requestNumber:1,current:true,session:{access_token:'old',refresh_token:'old',expires_at:4102444800},
    fetch:async()=>{calls++;return calls===1?new Promise(resolve=>release=()=>resolve(new Response('',{status:401}))):Response.json({item:{status:'approved'}});}});
  vm.runInContext('function readOwnerSession(){return session;} async function renewOwnerSession(){return session;}\n'+code,context);
  const pending=vm.runInContext("requestOwnerQueue({operation:'decide',decision:'approve'},()=>current)",context);
  context.current=false;context.session={access_token:'new',refresh_token:'new',expires_at:4102444800};release();
  await assert.rejects(pending);assert.equal(calls,1);
});
