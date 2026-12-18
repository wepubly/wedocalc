// Home Improvement editorial schedule audit — read-only Cloudflare API queries.
// Does not authenticate as CMS editor and never creates/updates/deletes posts.
import { appendFileSync } from 'node:fs';

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const workerName = 'homeimprovement-editorial';
const projectName = 'homeimprovement-tools';

if (!account || !token) throw new Error('Missing required CI secrets/configuration. No changes made.');

async function cf(method, route, payload) {
  const response = await fetch('https://api.cloudflare.com/client/v4' + route, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.success !== true) {
    throw new Error('Cloudflare ' + method + ' check failed at approved endpoint (HTTP ' + response.status + '). No changes made.');
  }
  return data.result;
}

function bindingId(bindings, name) {
  const binding = (bindings || []).find(b => b.name === name && (b.type === 'd1' || b.type === 'd1_database'));
  return binding?.id || binding?.database_id || null;
}

const prefix = '/accounts/' + encodeURIComponent(account);
const project = await cf('GET', prefix + '/pages/projects/' + projectName);
const worker = await cf('GET', prefix + '/workers/scripts/' + workerName + '/settings');
const pagesDb = project?.deployment_configs?.production?.d1_databases?.DB?.id;
const workerDb = bindingId(worker?.bindings, 'DB');
if (!pagesDb || !workerDb || pagesDb !== workerDb) {
  throw new Error('CMS D1 binding is missing or disagrees between Pages and Worker. Stop without querying.');
}

async function sql(query) {
  // POST is required by Cloudflare's D1 SQL endpoint, but every SQL statement below is SELECT only.
  if (!/^SELECT\s/i.test(query.trim())) throw new Error('Non-SELECT statement rejected');
  const result = await cf('POST', prefix + '/d1/database/' + encodeURIComponent(workerDb) + '/query', { sql: query });
  if (!Array.isArray(result) || !Array.isArray(result[0]?.results)) throw new Error('Unexpected D1 query result');
  return result[0].results;
}

// Use D1 as the source of truth only after matching the live Worker and Pages bindings.
const statuses = await sql("SELECT status, COUNT(*) AS count FROM schedules GROUP BY status ORDER BY status");
const future = await sql("SELECT id, article_id, version, run_at, status FROM schedules WHERE status='queued' AND datetime(run_at) > datetime('now') ORDER BY datetime(run_at) LIMIT 50");
const totalFuture = await sql("SELECT COUNT(*) AS count FROM schedules WHERE status='queued' AND datetime(run_at) > datetime('now')");

// Editorial capability inventory: retrieve aggregate counts, never token hashes or plaintext credentials.
const credentials = await sql("SELECT active, scopes, COUNT(*) AS count FROM agents GROUP BY active, scopes ORDER BY active");
const approvals = await sql("SELECT status, COUNT(*) AS count FROM editorial_reviews GROUP BY status ORDER BY status");
const articles = await sql("SELECT COUNT(*) AS count FROM articles");
const approvalReadiness = await sql("SELECT COUNT(*) AS count FROM articles a JOIN editorial_reviews r ON r.article_id=a.id AND r.version=a.draft_version WHERE r.status='approved' AND a.published_version IS NULL AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.article_id=a.id AND s.version=a.draft_version AND s.status='queued')");
const pendingReviews = await sql("SELECT COUNT(*) AS count FROM articles a JOIN editorial_reviews r ON r.article_id=a.id AND r.version=a.draft_version WHERE r.status='review'");
const readyTitles = await sql("SELECT a.id, a.draft_version, a.published_version FROM articles a JOIN editorial_reviews r ON r.article_id=a.id AND r.version=a.draft_version WHERE r.status='approved' AND a.published_version IS NULL AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.article_id=a.id AND s.version=a.draft_version AND s.status='queued') ORDER BY a.updated_at DESC LIMIT 20");


const n = Number(totalFuture[0]?.count);
if (!Number.isSafeInteger(n) || n < 0) throw new Error('Could not validate future count');

const safeRows = future.map(x => ({
  id: String(x.id),
  article_id: String(x.article_id),
  version: x.version,
  scheduled_at_utc: String(x.run_at),
  status: String(x.status),
}));
const report = [
  '## Home Improvement — read-only schedule audit',
  '',
  '- Checked at (UTC): ' + new Date().toISOString(),
  '- Pages project and editorial Worker: bindings agree',
  '- Future queued schedules: **' + n + '/7 target**',
  '- All schedule statuses: ' + statuses.map(x => String(x.status) + '=' + Number(x.count)).join(', '),
  '- Articles total: '+Number(articles[0]?.count??0),
  '- Approved current-version unpublished articles not queued: '+Number(approvalReadiness[0]?.count??0),
  '- Current-version articles in review: '+Number(pendingReviews[0]?.count??0),
  '- Approved unpublished candidate IDs (max 20): '+readyTitles.map(x=>String(x.id)+'@v'+Number(x.draft_version)).join(', '),
  '- Agent credentials (counts by scopes, no token values): '+credentials.map(x=>'active='+x.active+' scopes='+String(x.scopes).replace(/[^a-zA-Z0-9\[\]", ]/g,'')+' count='+Number(x.count)).join('; '),
  '- Review statuses: '+approvals.map(x=>String(x.status)+'='+Number(x.count)).join(', '),
  '- Writes to CMS/D1: **none**',
  '- This is a direct D1 read, not proof of authenticated CMS API access.',
  '',
  '### Upcoming entries (maximum 50)',
  '',
  '| Schedule ID | Article ID | Version | Date UTC | Status |',
  '|---|---|---|---|---|',
  ...safeRows.map(x => '| ' + x.id + ' | ' + x.article_id + ' | ' + x.version + ' | ' + x.scheduled_at_utc + ' | ' + x.status + ' |'),
  '',
  n > safeRows.length ? 'Additional future entries omitted from table; count remains exact.' : '',
];
appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join('\n') + '\n');
console.log('Read-only audit succeeded; future queued count=' + n + '; articles='+Number(articles[0]?.count??0)+'; active_agent_count='+credentials.filter(x=>Number(x.active)===1).reduce((sum,x)=>sum+Number(x.count),0)+'; active_scope_groups='+credentials.filter(x=>Number(x.active)===1).map(x=>String(x.scopes).replace(/[^a-zA-Z0-9\[\]", ]/g,'')).join('|')+'; review_statuses='+approvals.map(x=>String(x.status)+'='+Number(x.count)).join(',')+'; approved_unpublished_not_queued='+Number(approvalReadiness[0]?.count??0)+'; pending_review_current='+Number(pendingReviews[0]?.count??0)+'.');
