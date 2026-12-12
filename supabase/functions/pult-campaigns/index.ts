import {createHandler} from './core.mjs';
// Verify owner session in handler, never rely on the browser's owner flag.
Deno.serve(createHandler((key:string)=>Deno.env.get(key)));
