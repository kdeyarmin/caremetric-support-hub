import { accounts, platformNames, sourceOf } from './inventory.mjs';

const archiveTable = 'private.marketing_performance_archive';
const receiptTable = 'private.marketing_reporting_runs';
const iso = value => new Date(value).toISOString();

function nativeEntries(receipt) {
  if (!receipt) return [];
  const {slot,attempt,report,completed_at:collected} = receipt;
  return [report,report.performance].flatMap((group,groupIndex) => (group?.reports ?? []).map((item,index) => {
    const platform = sourceOf(item);
    return {id:`n.${slot}.${attempt}.${groupIndex}.${index}`,platform:platformNames[platform] ?? 'Support Hub',
      brand:accounts[platform]?.[item.account] ?? item.account,account:item.account,origin:'Support Hub',
      name:item.name,since:group.since,until:group.until,capturedAt:iso(collected),state:item.state,
      detail:item.detail ?? null,columns:item.columns,rowCount:item.rows.length,rows:item.rows};
  }));
}

const archiveFields = 'id,provider,platform,account,name,since_date::text,until_date::text,captured_at,source_cache_at,detail,columns,blank_rows,jsonb_array_length(data_rows) as count';
function archivedEntry(row) {
  return {id:'a.' + row.id,platform:platformNames[row.platform],brand:accounts[row.platform]?.[row.account] ?? row.account,
    account:row.account,origin:row.provider,name:row.name,since:row.since_date,until:row.until_date,capturedAt:iso(row.captured_at),
    state:row.count ? 'Reported' : row.blank_rows ? 'Blank result' : 'No rows',
    detail:[row.detail,row.blank_rows ? 'The provider returned ' + row.blank_rows + ' entirely blank row(s).' : '',
      row.source_cache_at ? 'Provider cache from ' + iso(row.source_cache_at) + '.' : ''].filter(Boolean).join(' ') || null,
    columns:row.columns,rowCount:row.count,...(row.data_rows ? {rows:row.data_rows} : {})};
}
function metadata(entry) {
  const copy = {...entry};
  delete copy.rows;
  return copy;
}

export function marketingExplorer(pool) {
  async function catalog(day) {
    const [run,saved,dates] = await Promise.all([
      pool.query(`select slot,attempt,completed_at,report from ${receiptTable} where ($1::text is null or report->>'until'=$1)
        order by slot desc,attempt desc limit 1`,[day ?? null]),
      pool.query(`select ${archiveFields} from ${archiveTable} order by platform,account,name,since_date desc`),
      pool.query(`select distinct report->>'until' as day from ${receiptTable} order by day desc`),
    ]);
    return {days:dates.rows.map(r=>r.day),nativeDay:run.rows[0]?.report.until ?? null,
      reports:[...nativeEntries(run.rows[0]).map(metadata),...saved.rows.map(archivedEntry)]};
  }
  async function read(id) {
    if (id.startsWith('a.')) {
      const {rows} = await pool.query(`select ${archiveFields},data_rows from ${archiveTable} where id=$1::uuid`,[id.slice(2)]);
      return rows[0] ? archivedEntry(rows[0]) : null;
    }
    const [,slot,attempt] = id.split('.');
    const {rows} = await pool.query(`select slot,attempt,completed_at,report from ${receiptTable} where slot=$1 and attempt=$2`,[slot,attempt]);
    return nativeEntries(rows[0]).find(entry=>entry.id === id) ?? null;
  }
  return {catalog,read};
}
