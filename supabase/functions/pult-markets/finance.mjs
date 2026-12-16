import {signedFinanceDaily} from './finance-signs.mjs';
import {buildProfitInputs,excludeConfirmedDebtRepayment} from '../../../profit-model.mjs';
const SHEETS_SCOPE="https://www.googleapis.com/auth/spreadsheets.readonly";
const GOOGLE_TOKEN_URL="https://oauth2.googleapis.com/token";
function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function googleAssertion(credentials) {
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


const SHEET='1Lv-g-7DlOwwWItzruuyM_TChweMwKuVgOelvX53wOVA';
export async function readFinance(env,request=fetch) {
 const assertion=await googleAssertion(JSON.parse(env('GOOGLE_SERVICE_ACCOUNT_JSON')??''));
 const t=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(15000)});
 if(!t.ok)throw Error('google_auth_unavailable');
 const token=(await t.json()).access_token;
 const u=new URL('https://sheets.googleapis.com/v4/spreadsheets/'+SHEET+'/values:batchGet');
 for(const r of ["'Дневной (РНП)'!G25:BR114","'P&L26'!C3:AO3","'P&L26'!B255:AO262","'Дневной (РНП)'!G2:K2", "'Юнит'!A4:BD1103", "'НачисленияЛК'!C2:Y", "'P&L26'!B225:AO260"])u.searchParams.append('ranges',r);
 u.searchParams.set('valueRenderOption','UNFORMATTED_VALUE');
 const r=await request(u,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('sheet_http_'+r.status);
 const {valueRanges:v}=await r.json();if(v?.length!==7)throw Error('sheet_incomplete');
 const scope=v[3].values?.[0]??[],signed=signedFinanceDaily(v[0].values??[],v[5].values??[],scope);
 return excludeConfirmedDebtRepayment({observed_at:new Date().toISOString(),daily:signed.daily,return_sign_corrections:signed.corrections,month_dates:v[1].values?.[0]??[],month_net:v[2].values?.find(row=>row[0]==='Чистая прибыль')?.slice(1)??[],scope:v[3].values?.[0]??[],source:'РР_WBOY_OZON-3.5',profit:buildProfitInputs(v[4].values??[],v[5].values??[],v[1].values?.[0]??[],v[6].values??[],new Date().toISOString(),'expense',{mode:'planned_until_month',rate:0.25,actual_not_before:'2027-01-13'})});
}
