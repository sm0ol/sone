#!/usr/bin/env node
/**
 * Sone Anonymous Turnstile Stats (Cloudflare Workers Analytics Engine)
 *
 * Usage:
 *   CLOUDFLARE_ACCOUNT_ID=xxx CLOUDFLARE_API_TOKEN=yyy node scripts/sone-stats.mjs --days 7
 */

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const dataset = process.env.SONE_HITS_DATASET || 'sone_hits';

const daysIdx = process.argv.indexOf('--days');
const days =
  daysIdx !== -1 && Number.isFinite(Number(process.argv[daysIdx + 1]))
    ? Math.max(1, Math.min(90, Math.floor(Number(process.argv[daysIdx + 1]))))
    : 7;

if (!accountId || !apiToken) {
  console.error(
    'Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (with Account Analytics Read permission).\n' +
      'Example:\n' +
      '  CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node scripts/sone-stats.mjs --days 7',
  );
  process.exit(1);
}

async function querySql(sql) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/analytics_engine/sql`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'text/plain',
      },
      body: sql,
    },
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Cloudflare SQL API error (${res.status}): ${body}`);
  }
  const json = await res.json();
  return json.data ?? [];
}

function printTable(title, rows, keyCol) {
  console.log(`\n${title}`);
  console.log('-'.repeat(44));
  if (!rows.length) {
    console.log('  (no data yet)');
    return;
  }
  for (const row of rows) {
    const label = String(row[keyCol] ?? '(none)').padEnd(32);
    const count = String(Math.round(Number(row.hits ?? 0))).padStart(10);
    console.log(`  ${label}${count}`);
  }
}

const interval = `timestamp >= NOW() - INTERVAL '${days}' DAY`;

const [daily, routes, referrers, countries] = await Promise.all([
  querySql(`
    SELECT toDate(timestamp) AS day, SUM(_sample_interval) AS hits
    FROM ${dataset}
    WHERE ${interval}
    GROUP BY day
    ORDER BY day DESC
    LIMIT 30
  `),
  querySql(`
    SELECT blob1 AS route, SUM(_sample_interval) AS hits
    FROM ${dataset}
    WHERE ${interval}
    GROUP BY route
    ORDER BY hits DESC
    LIMIT 20
  `),
  querySql(`
    SELECT blob2 AS referrer, SUM(_sample_interval) AS hits
    FROM ${dataset}
    WHERE ${interval} AND blob2 != 'internal'
    GROUP BY referrer
    ORDER BY hits DESC
    LIMIT 20
  `),
  querySql(`
    SELECT blob3 AS country, SUM(_sample_interval) AS hits
    FROM ${dataset}
    WHERE ${interval}
    GROUP BY country
    ORDER BY hits DESC
    LIMIT 15
  `),
]);

const total = routes.reduce((acc, r) => acc + Math.round(Number(r.hits ?? 0)), 0);
console.log(`\nSone anonymous turnstile (last ${days}d) — ${total} total page loads`);
printTable('By day', daily, 'day');
printTable('Top routes', routes, 'route');
printTable('Top referrers (host only)', referrers, 'referrer');
printTable('Top countries', countries, 'country');
console.log('');
