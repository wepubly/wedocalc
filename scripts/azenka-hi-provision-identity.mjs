// AZENKA Home Improvement: one-time secure provisioning.
// Never prints/returns client credentials; only encrypted Cloudflare Secrets Store receives them.
// Produces no Access policy, no admin access, no CMS writes.
const acct = process.env.CLOUDFLARE_ACCOUNT_ID;
const key = process.env.AZENKA_SECRETS_STORE_TOKEN;
const gate = process.env.AZENKA_APPROVAL;
const base = 'https://api.cloudflare.com/client/v4/accounts/' + acct;
const tokenName = 'AZENKA-HI-Editorial-Service';
const secretName = 'AZENKA_HI_ACCESS_CREDENTIALS';
if (!/^[a-f0-9]{32}$/.test(acct || '') || !key || gate !== 'AZENKA_HI_APPROVED_20261218')
  throw Error('Missing account, required protected credential or explicit approval gate; no changes made.');
async function call(method,path,body){
  const r = await fetch('https://api.cloudflare.com/client/v4' + path,{
    method,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json'},
    ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  let obj; try { obj=await r.json() } catch { obj=null }
  if(!r.ok || obj?.success !== true) throw Error('Cloudflare '+method+' at approved endpoint failed HTTP '+r.status+'. No secrets were printed.');
  return obj.result;
}
async function list(path) {
  const val=await call('GET',path);
  if (!Array.isArray(val)) throw Error('Unexpected list shape. No credential generated.');
  return val;
}
const stores=await list(base+'/secrets_store/stores');
if(stores.length>1) throw Error('Unexpected multiple Secrets Stores; no changes.');
let store=stores[0];
if(!store){
  store=await call('POST',base+'/secrets_store/stores',{name:'azenka-operations-secrets'});
  if(!/^[0-9a-f]{32}$/.test(store?.id??'')) throw Error('Store creation uncertain; inspect store inventory before any retry.');
  console.log('Created Secrets Store for Azenka (account-level, free beta allowance).');
}else console.log('Reusing existing Cloudflare Secrets Store.');
const storePath=base+'/secrets_store/stores/'+store.id;
const [known,secrets]=await Promise.all([list(base+'/access/service_tokens?per_page=100'),list(storePath+'/secrets?per_page=100')]);
if(known.some(x=>x.name===tokenName)||secrets.some(x=>x.name===secretName))
  throw Error('Existing Azenka identity or secret detected. Reconciliation required. No duplicate created.');
// The token is disabled until a separately reviewed, restricted application policy is ready.
const created=await call('POST',base+'/access/service_tokens',{name:tokenName,duration:'forever',enabled:false,tags:{project:'azenka-hi',purpose:'editorial-api'}});
if(!created?.id||!created?.client_id||!created?.client_secret) throw Error('Uncertain Service Token create response. Manual reconciliation required.');
let stored=false;
try{
  const payload=JSON.stringify({client_id:created.client_id,client_secret:created.client_secret,token_id:created.id});
  const saved=await call('POST',storePath+'/secrets',[{name:secretName,value:payload,scopes:['workers'],comment:'Home Improvement Access credential, disabled until path-scoped Service Auth policy verified'}]);
  stored=Array.isArray(saved)&&saved.some(x=>x.name===secretName && x.id);
  if(!stored) throw Error('Secret Store acknowledgement could not be verified.');
}catch(err){
  // Only revoke the newly generated, disabled credential. Retain store for recovery.
  try{await call('DELETE',base+'/access/service_tokens/'+encodeURIComponent(created.id))}
  catch {throw Error('URGENT: secret save failed; generated token cleanup uncertain. Inspect token by name and disable/revoke it.');}
  throw Error('Secret persistence failed; generated disabled token was revoked. No values were printed.');
}
console.log('AZENKA service identity provisioned: disabled until path-scoped policy, encrypted Worker-scoped secret saved.');
console.log('No Access policy, CMS or site content was changed.');
