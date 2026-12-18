// AZENKA Home Improvement: one-time path-specific Service Auth Access app.
// Existing owner-only app and policies are preserved. No token is enabled yet.
const account=process.env.CLOUDFLARE_ACCOUNT_ID;
const accessKey=process.env.CLOUDFLARE_ACCESS_API_TOKEN;
const provisionKey=process.env.AZENKA_SECRETS_STORE_TOKEN;
const gate=process.env.AZENKA_ACCESS_POLICY_APPROVAL;
if(!/^[a-f0-9]{32}$/.test(account||'') || !accessKey || !provisionKey || gate!=='AZENKA_HI_APPROVED_20261218')
 throw Error('Missing account, authorized credentials or approval. No changes.');
const endpoint='homeimprovement.tools/api/editorial/schedules';
const appName='AZENKA HI — Schedules API (Service Auth)';
const ownerName='Home Improvement CMS - Owner Only';
const tokenName='AZENKA-HI-Editorial-Service';
const prefix='/accounts/'+account;
async function cf(key,method,path,data){
 const response=await fetch('https://api.cloudflare.com/client/v4'+path,{
  method,headers:{Authorization:'Bearer '+key,Accept:'application/json',...(data===undefined?{}:{'Content-Type':'application/json'})},
  ...(data===undefined?{}:{body:JSON.stringify(data)})
 });
 const obj=await response.json().catch(()=>null);
 if(!response.ok||obj?.success!==true)throw Error('Cloudflare API '+method+' failed, HTTP '+response.status+'. No secret printed.');
 return obj.result;
}
const apps=await cf(accessKey,'GET',prefix+'/access/apps?per_page=100');
if(!Array.isArray(apps))throw Error('Access app listing unavailable.');
if(apps.some(x=>x.name===appName))throw Error('Dedicated app already exists; do not create duplicate.');
const original=apps.find(x=>x.name===ownerName);
if(!original?.id)throw Error('Existing owner-only Access application not uniquely identified.');
const policies=await cf(accessKey,'GET',prefix+'/access/apps/'+original.id+'/policies');
if(!Array.isArray(policies))throw Error('Owner policy listing unavailable.');
const allows=policies.filter(x=>x.decision==='allow');
if(allows.length!==1 || allows[0].include?.length!==1 || !allows[0].include[0]?.email?.email)
 throw Error('Owner allow policy is not the expected single-email policy. Stop for review.');
const serviceTokens=await cf(provisionKey,'GET',prefix+'/access/service_tokens?per_page=100');
const selected=serviceTokens.filter(t=>t.name===tokenName);
if(selected.length!==1 || selected[0].enabled!==false)
 throw Error('Expected exactly one disabled Azenka service token. Stop safely.');
const owner=allows[0];
const body={
 type:'self_hosted',name:appName,domain:endpoint,
 destinations:[{type:'public',uri:endpoint}],
 session_duration:'24h',
 app_launcher_visible:false,
 policies:[
  {name:'HI existing owner access',decision:'allow',include:owner.include,
   ...(owner.require?.length?{require:owner.require}:{}),...(owner.exclude?.length?{exclude:owner.exclude}:{})},
  {name:'AZENKA HI schedules service auth',decision:'non_identity',include:[{service_token:{token_id:selected[0].id}}]}
 ]
};
let created;
try{
 const response=await cf(accessKey,'POST',prefix+'/access/apps',body);
 created=response;
 if(!created?.id)throw Error('New Access app response missing ID. Inspect before retrying.');
 const records=await cf(accessKey,'GET',prefix+'/access/apps/'+created.id+'/policies');
 if(!Array.isArray(records)||!records.some(p=>p.decision==='non_identity')||!records.some(p=>p.decision==='allow'))throw Error('Application policies not confirmed.');
 async function protectedPath(path) {
  const r=await fetch('https://homeimprovement.tools'+path,{redirect:'manual',headers:{'Cache-Control':'no-cache'}});
  const loc=r.headers.get('location')||'';
  return r.status===401||r.status===403||([301,302,303,307,308].includes(r.status)&&/cloudflareaccess\.com|\/cdn-cgi\/access\//i.test(loc));
 }
 let protectedAll=false;
 for(let i=0;i<5;i++){
  if(await protectedPath('/api/editorial/schedules')&&await protectedPath('/admin/')&&await protectedPath('/api/editorial/articles')){protectedAll=true;break;}
  await new Promise(resolve=>setTimeout(resolve,2500));
 }
 if(!protectedAll)throw Error('Anonymous protection verification failed; rollback needed.');
 console.log('AZENKA path-specific Access app configured: exactly /api/editorial/schedules.');
 console.log('Owner email policy preserved; Service Auth bound to a disabled, vaulted token. Existing Access app unchanged.');
 console.log('Anonymous API/admin routes still protected. No CMS/Worker/data modified.');
}catch(err){
 if(created?.id){
  try{await cf(accessKey,'DELETE',prefix+'/access/apps/'+created.id);console.error('New Access app rolled back after validation error.');}
  catch{console.error('URGENT: New Access app rollback failed; inspect new app name.');}
 }
 throw err;
}
