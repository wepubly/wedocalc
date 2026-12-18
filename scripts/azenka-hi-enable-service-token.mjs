// AZENKA: enable the vaulted Service Token ONLY after exact-path Service Auth app validated.
// No credential values are read or logged. No CMS request or content mutation.
const acct=process.env.CLOUDFLARE_ACCOUNT_ID;
const key=process.env.AZENKA_SECRETS_STORE_TOKEN;
const access=process.env.CLOUDFLARE_ACCESS_API_TOKEN;
const gate=process.env.AZENKA_APPROVAL;
if(!/^[a-f0-9]{32}$/.test(acct||'')||!key||!access||gate!=='AZENKA_HI_APPROVED_20261218')
 throw Error('Missing account, approved tokens or gate.');
const p='/accounts/'+acct;
async function cf(token,method,path,body){
 const r=await fetch('https://api.cloudflare.com/client/v4'+path,{method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const d=await r.json().catch(()=>null);
 if(!r.ok||d?.success!==true)throw Error('Cloudflare API '+method+' validation failed HTTP '+r.status);
 return d.result;
}
const [apps,tokens]=await Promise.all([cf(access,'GET',p+'/access/apps?per_page=100'),cf(key,'GET',p+'/access/service_tokens?per_page=100')]);
const owner=apps.filter(x=>x.name==='Home Improvement CMS - Owner Only');
const scopes=apps.filter(x=>x.name==='AZENKA HI — Schedules API (Service Auth)');
const t=tokens.filter(x=>x.name==='AZENKA-HI-Editorial-Service');
if(owner.length!==1||scopes.length!==1||t.length!==1)throw Error('Expected unique policy and service identity were not found.');
const paths=(scopes[0].destinations||[]).map(x=>x.uri);
if(paths.length!==1||paths[0]!=='homeimprovement.tools/api/editorial/schedules')throw Error('Path scope is not exact; token remains disabled.');
const policies=await cf(access,'GET',p+'/access/apps/'+scopes[0].id+'/policies');
const service=policies.filter(x=>x.decision==='non_identity'&&(x.include||[]).some(y=>y.service_token?.token_id===t[0].id));
const humans=policies.filter(x=>x.decision==='allow'&&(x.include||[]).some(y=>y.email?.email));
if(service.length!==1||humans.length!==1)throw Error('Dedicated Access app is missing verified Service Auth/owner policies.');
if(t[0].enabled===true){console.log('AZENKA HI service token already enabled; no change.');process.exit(0);}
if(t[0].enabled!==false)throw Error('Unexpected Service Token state; stop.');
const enabled=await cf(key,'PUT',p+'/access/service_tokens/'+t[0].id,{name:t[0].name,enabled:true,duration:t[0].duration||'forever',tags:t[0].tags||{}});
if(enabled?.enabled!==true)throw Error('Token enabled state not verified; reconcile before retry.');
console.log('AZENKA HI service token enabled, strictly bound to the dedicated schedules application.');
console.log('Service token credentials remain encrypted in Secrets Store, Worker scope only. Existing owner Access unchanged.');
