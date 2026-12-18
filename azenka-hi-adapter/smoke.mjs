// Ephemeral-only smoke handler: never deploy this file as production entrypoint.
// Accepts a cryptographically random probe token passed only to a temporary remote preview.
import {readSchedules} from './worker.mjs';
export default {
  async fetch(request,env) {
    if (!env?.PROBE_NONCE || request.headers.get('X-Azenka-Probe') !== env.PROBE_NONCE) {
      return new Response('Not found',{status:404});
    }
    try {
      const result=await readSchedules(env);
      if(!Number.isSafeInteger(result.total)||result.total<0)throw Error('Invalid count');
      return new Response(JSON.stringify({ok:true, futureQueued:result.total}),{
        status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}
      });
    } catch(error) {
      // Do not emit secrets, upstream bodies, or actual authentication headers.
      const msg=String(error?.message||'');
      const kind=/HTTP 401/.test(msg)?'upstream_401':/HTTP 403/.test(msg)?'upstream_403':
        /HTTP 404/.test(msg)?'upstream_404':/vault|binding/i.test(msg)?'vault_binding':
        /array|JSON/i.test(msg)?'unexpected_response':'other';
      return new Response(JSON.stringify({ok:false,category:kind}),{
        status:502,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}
      });
    }
  }
};