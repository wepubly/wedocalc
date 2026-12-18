// AZENKA Home Improvement — internal read-only editorial adapter.
// Not deployed: a worker binding must be set to the approved Secrets Store secret.
// The HTTP handler never exposes inventory or credentials.
const endpoint='https://homeimprovement.tools/api/editorial/schedules';
export async function readSchedules(env){
 if(!env?.AZENKA_HI_ACCESS?.get) throw Error('Vault binding missing');
 const raw=await env.AZENKA_HI_ACCESS.get();
 const value=JSON.parse(raw);
 if(typeof value.client_id!=='string'||typeof value.client_secret!=='string') throw Error('Invalid vault credential format');
 const r=await fetch(endpoint,{
  method:'GET',redirect:'manual',headers:{
   'CF-Access-Client-Id':value.client_id,
   'CF-Access-Client-Secret':value.client_secret,
   'Accept':'application/json'
  }
 });
 if(r.status!==200)throw Error('Authenticated schedule GET failed: HTTP '+r.status);
 const data=await r.json().catch(()=>null);
 if(!Array.isArray(data))throw Error('CMS schedule response was not an array');
 const now=Date.now();
 const queued=data.filter(x=>x&&x.status==='queued'&&Number.isFinite(Date.parse(x.run_at??x.runAt))&&Date.parse(x.run_at??x.runAt)>now);
 return {total:queued.length,checkedAt:new Date().toISOString()};
}
export default {
 async fetch(){return new Response('Not found',{status:404});},
 async scheduled(_event,env,_ctx){
  try{
   const stats=await readSchedules(env);
   console.log('AZENKA HI read-only schedule check succeeded; future_queued='+stats.total);
  }catch(error){
   // Only report a static category; no credentials, article bodies or upstream payloads.
   console.error('AZENKA HI schedule check failed (see secured operational incident).');
   throw error;
  }
 }
};
