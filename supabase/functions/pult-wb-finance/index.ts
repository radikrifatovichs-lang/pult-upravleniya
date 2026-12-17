import {createHandler} from './core.mjs';
Deno.serve(createHandler(name=>Deno.env.get(name)));
