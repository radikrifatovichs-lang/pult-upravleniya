import { createHandler } from './core.mjs';

// Gateway JWT verification is disabled for this function only. The handler verifies
// the owner's Auth session on every call, or the queue-only worker credential.
Deno.serve(createHandler((key: string) => Deno.env.get(key)));
