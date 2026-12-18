import {applyHistoryOperations,applyMonthOperations} from '../../../wb-operations-model.mjs';
import {readWBSalesHistory} from './wb-history.mjs';
import {readWBNativeBundle} from '../_shared/wb-native-finance.mjs';
const SITE_ORIGIN = "https://radikrifatovichs-lang.github.io";
const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

const forecastRanges = [25, 47, 62, 74, 123, 46, 118, 122]
  .map((row) => `'Дневной (РНП)'!G${row}:BR${row}`);
const salesRows = [9, 10, 11, 12, 18, 25, 27, 28, 32, 68, 94];
const salesRanges = salesRows.map((row) => `'Недельная динамика'!E${row}:U${row}`);
const monthRanges = ["'P&L26'!C3:Y3", "'P&L26'!C175:Y175", "'P&L26'!C131:Y131"];

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function googleAssertion(credentials) {
  const encoder = new TextEncoder();
  const encoded = (value) => base64url(encoder.encode(JSON.stringify(value)));
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: credentials.client_email, scope: SHEETS_SCOPE, aud: GOOGLE_TOKEN_URL, iat: now, exp: now + 300 };
  const signatureInput = encoded({ alg: "RS256", typ: "JWT" }) + "." + encoded(claims);
  const privateKey = credentials.private_key.replace(/-----[^-]+-----|\s/g, "");
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(privateKey), (byte) => byte.charCodeAt(0)),
    algorithm, false, ["sign"]);
  const signature = await crypto.subtle.sign(algorithm, key, encoder.encode(signatureInput));
  return signatureInput + "." + base64url(new Uint8Array(signature));
}

export function createHandler(env, request = fetch) {
  let googleSession;
  let tokenRequest;
  async function googleToken() {
    if (googleSession?.expires > Date.now() + 60_000) return googleSession.token;
    if (!tokenRequest) {
      tokenRequest = (async () => {
        const serviceAccount = JSON.parse(env("GOOGLE_SERVICE_ACCOUNT_JSON") ?? "");
        const body = new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: await googleAssertion(serviceAccount),
        });
        const response = await request(GOOGLE_TOKEN_URL, { method: "POST", body, signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error("Google token unavailable");
        const token = await response.json();
        if (typeof token.access_token !== "string") throw new Error("Invalid Google token");
        googleSession = { token: token.access_token, expires: Date.now() + Number(token.expires_in) * 1000 };
        return googleSession.token;
      })().finally(() => { tokenRequest = undefined; });
    }
    return tokenRequest;
  }
  return async (req) => {
    const origin = req.headers.get("origin");
    const headers = {
      "Cache-Control": "no-store",
      "Vary": "Origin",
      "Access-Control-Allow-Origin": SITE_ORIGIN,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, apikey, x-client-info",
    };
    const json = (data, status) => Response.json(data, { status, headers });
    if (origin && origin !== SITE_ORIGIN) return json({ error: "origin_denied" }, 403);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    const authorization = req.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) return json({ error: "sign_in_required" }, 401);

    const owner = env("PULT_OWNER_ID");
    const projectUrl = env("SUPABASE_URL");
    const publicKey = env("PULT_SUPABASE_PUBLIC_KEY") ?? env("SUPABASE_ANON_KEY");
    if (!owner || !projectUrl || !publicKey) return json({ error: "service_unconfigured" }, 503);

    let user;
    try {
      const response = await request(new URL("/auth/v1/user", projectUrl), {
        headers: { Authorization: authorization, apikey: publicKey },
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401 || response.status === 403) return json({ error: "sign_in_required" }, 401);
      if (!response.ok) throw new Error("Account lookup failed");
      user = await response.json();
    } catch {
      return json({ error: "auth_unavailable" }, 503);
    }
    if (user.id !== owner) return json({ error: "account_denied" }, 403);
    try {
      const native=await readWBNativeBundle(env,request);
      if(native?.forecast&&native.month)return json({forecast:native.forecast,sales:native.history,month:native.month},200);
      const sheetId = env("GOOGLE_SHEET_ID");
      if (!/^[\w-]{1,128}$/.test(sheetId ?? "")) return json({ error: "service_unconfigured" }, 503);
      let ledger = null;
      const serviceKey=env("SUPABASE_SERVICE_ROLE_KEY");
      if(serviceKey){const r=await request(projectUrl+'/rest/v1/pult_wb_operations_state?id=eq.1&select=*',{headers:{apikey:serviceKey,Authorization:'Bearer '+serviceKey},signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('operations_unavailable');ledger=(await r.json())[0]??null;}
      const token = await googleToken();
      const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet`);
      const ranges = [...forecastRanges, ...salesRanges, ...monthRanges];
      for (const range of ranges) url.searchParams.append("ranges", range);
      url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
      const salesHistory = readWBSalesHistory(request, token, sheetId).catch(() => ({ records: [], source: 'Дневные отчёты реализации WB', error: 'Не удалось загрузить дневные отчёты реализации.' }));
      const response = await request(url, {
        headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(20000),
      });
      if (response.status === 401) googleSession = undefined;
      if (!response.ok) throw new Error("Sheet unavailable");
      const { valueRanges } = await response.json();
      if (valueRanges?.length !== ranges.length) throw new Error("Incomplete sheet result");
      const result = valueRanges.map((range) => ({ values: range.values ?? [] }));
      const salesOffset = forecastRanges.length;
      const salesValues = Array.from({ length: 86 }, () => []);
      salesRows.forEach((row, index) => { salesValues[row - 9] = result[salesOffset + index].values[0] ?? []; });
      return json({
        forecast: { valueRanges: result.slice(0, salesOffset) },
        sales: { ...applyHistoryOperations(await salesHistory,ledger), values: salesValues },
        month: { valueRanges: applyMonthOperations(result.slice(salesOffset + salesRows.length,salesOffset + salesRows.length+2),result[salesOffset + salesRows.length+2]?.values?.[0]??[],ledger) },
      }, 200);
    } catch {
      return json({ error: "sheet_unavailable" }, 502);
    }
  };
}

if (typeof Deno !== "undefined") Deno.serve(createHandler((name) => Deno.env.get(name)));
