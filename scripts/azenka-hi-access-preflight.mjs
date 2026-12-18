// Azenka HI — Access/secret-storage readiness preflight, GET only. Never prints credentials.
// This script is deliberately diagnostic; it cannot create Service Tokens or mutate policies.
import { appendFileSync } from 'node:fs';
const account=process.env.CLOUDFLARE_ACCOUNT_ID;
const accessToken=process.env.CLOUDFLARE_ACCESS_API_TOKEN;
const infraToken=process.env.AZENKA_SECRETS_STORE_TOKEN;
if(!/^[a-f0-9]{32}$/i.test(account??'')) throw Error('Account ID unavailable.');
if(!accessToken) throw Error('Existing Cloudflare Access API token unavailable.');
if(!infraToken) throw Error('AZENKA_SECRETS_STORE_TOKEN is not available to this GitHub Actions job. Check repository secret location and name. No secret values were displayed.');
const base='https://api.cloudflare.com/client/v4';
async function get(path,token){
  const res=await fetch(base+path,{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
  const json=await res.json().catch(()=>null);
  if(!res.ok||!json?.success) return {ok:false,status:res.status,reason:'not-authorized-or-unavailable'};
  return {ok:true,data:json.result};
}
const appList=await get('/accounts/'+account+'/access/apps?per_page=100',accessToken);
if(!appList.ok||!Array.isArray(appList.data)) throw Error('Cannot list Access applications via existing token; no changes.');
const site='homeimprovement.tools';
const matched=appList.data.filter(a=>[a.domain,...(a.destinations||[]).map(x=>x.uri)].filter(Boolean).some(v=>String(v).includes(site)));
const output=['## Azenka Home Improvement — Access readiness (GET only)',
'- Verified at UTC: '+new Date().toISOString(),
'- Existing Access applications visible: '+appList.data.length,
'- Applications referencing homeimprovement.tools: '+matched.length];
for(const app of matched){
  const appId=String(app.id??'');
  output.push('- App name: '+String(app.name||'(unnamed)').slice(0,120));
  output.push('  - App type: '+String(app.type||'(unspecified)'));
  output.push('  - Configured host/path: '+String(app.domain||'(destinations)').slice(0,160));
  output.push('  - Policy decisions (embedded, if supplied): '+(Array.isArray(app.policies)?app.policies.map(p=>String(p.decision)).join(', '):'not supplied in list'));
  if(appId){
    const policies=await get('/accounts/'+account+'/access/apps/'+encodeURIComponent(appId)+'/policies',accessToken);
    output.push('  - Policy list readable: '+(policies.ok?'yes':'no (HTTP '+policies.status+')'));
    if(policies.ok && Array.isArray(policies.data)){
      output.push('  - Existing policy decisions: '+policies.data.map(p=>String(p.decision)).join(', '));
    }
  }
}
const existingTokens=await get('/accounts/'+account+'/access/service_tokens?per_page=100',accessToken);
output.push('- Service token metadata readable: '+(existingTokens.ok?'yes':'no (HTTP '+existingTokens.status+')'));
if(existingTokens.ok&&Array.isArray(existingTokens.data)){
  output.push('- Service tokens with Azenka/HI-like name: '+existingTokens.data.filter(t=>/azenka|home.?improvement/i.test(String(t.name))).length);
}
const secrets=infraToken?await get('/accounts/'+account+'/secrets_store/stores',infraToken):{ok:false,status:0};
output.push('- Secrets Store metadata readable using new dedicated provisioner token: '+(secrets.ok?'yes':'no (HTTP '+secrets.status+')'));
output.push('- Secrets Store count (if readable): '+(secrets.ok&&Array.isArray(secrets.data)?secrets.data.length:'unknown'));
output.push('- No Service Token was created, revealed or modified.');
output.push('- No policies, stores, Workers or CMS data were changed.');
appendFileSync(process.env.GITHUB_STEP_SUMMARY,output.join('\n')+'\n');
console.log('Access readiness preflight completed. Matching Access apps: '+matched.length+'; service token metadata readable: '+existingTokens.ok+'; Secrets Store metadata readable: '+secrets.ok+' (HTTP '+secrets.status+'); store count='+(secrets.ok&&Array.isArray(secrets.data)?secrets.data.length:'unknown')+'.');
for(const app of matched){ console.log('Matched Access app: '+JSON.stringify({name:app.name,type:app.type,domain:app.domain,destinations:(app.destinations||[]).map(d=>d.uri),decisions:(app.policies||[]).map(p=>p.decision)})); }
