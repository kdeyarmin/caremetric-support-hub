/**
 * Mint Instantly `report_path` values for county-report links.
 *
 * The emails link https://www.caremetricintel.com/county-report{{report_path}}. Each path is the same token
 * `countyReportPath` already signs for a state launch (server/outreach/county-link.mjs): `/` plus Intel's
 * county-report token, valid 150 days, naming the county FIPS only.
 *
 * The signing key is `HUB_INTEL_FEED_SECRET` from the environment (the same value as Intel's
 * `HUB_MARKETING_FEED_SECRET`). Do not pass the secret on the command line, and do not print it.
 *
 *   node scripts/mint-county-report-paths.mjs --csv leads.csv > report-paths.csv
 *   node scripts/mint-county-report-paths.mjs < leads.csv > report-paths.csv
 *
 * The CSV needs `email` and a five-digit FIPS column named `pa_fips`, `fips`, or `county_fips`.
 * `campaign` and `county` are copied through when present. A `ref` column, when present, is the lead's hidden
 * reference (outreach_link_refs) and is signed into the token as `r`. Rows without an email or a five-digit FIPS
 * are counted on stderr and left out of the signed CSV. A list of FIPS with no email column prints
 * `fips,report_path` instead.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { countyReportPath } from '../server/outreach/county-link.mjs';

const fipsColumns = new Set(['pa_fips', 'fips', 'county_fips', 'countyfips']);
const headerName = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, '_');

/** Parse CSV text, including quoted fields and commas inside them. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const character = source[i];
    if (quoted) {
      if (character === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 1; }
        else quoted = false;
      } else field += character;
      continue;
    }
    if (character === '"') { quoted = true; continue; }
    if (character === ',') { row.push(field); field = ''; continue; }
    if (character === '\n' || character === '\r') {
      if (character === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some(cell => cell !== '')) rows.push(row);
      row = [];
      continue;
    }
    field += character;
  }
  if (field.length || row.length) {
    row.push(field);
    if (row.some(cell => cell !== '')) rows.push(row);
  }
  return rows;
}

/** Lead rows from a CSV. A FIPS-only table has no email. */
export function readLeadRows(csvText) {
  const table = parseCsv(csvText);
  if (!table.length) return [];
  const headers = table[0].map(headerName);
  const emailAt = headers.indexOf('email');
  const fipsAt = headers.findIndex(name => fipsColumns.has(name));
  const campaignAt = headers.indexOf('campaign');
  const countyAt = headers.indexOf('county');
  const refAt = headers.indexOf('ref');
  if (fipsAt < 0) throw new Error('The CSV needs a pa_fips, fips, or county_fips column.');
  return table.slice(1).map(cells => ({
    email: emailAt >= 0 ? String(cells[emailAt] ?? '').trim() : '',
    campaign: campaignAt >= 0 ? String(cells[campaignAt] ?? '').trim() : '',
    county: countyAt >= 0 ? String(cells[countyAt] ?? '').trim() : '',
    fips: String(cells[fipsAt] ?? '').trim(),
    ref: refAt >= 0 ? String(cells[refAt] ?? '').trim() : '',
  }));
}

const csvCell = value => {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Signed paths for the rows that have an email and a five-digit FIPS. `skipped` names why the others were left out. */
export function mintReportPaths(rows, { secret, now = Date.now() } = {}) {
  const signed = [];
  const skipped = [];
  for (const row of rows) {
    const email = String(row.email ?? '').trim().toLowerCase();
    const fips = String(row.fips ?? '').trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { skipped.push({ ...row, email, reason: 'bad_email' }); continue; }
    if (!/^\d{5}$/.test(fips)) { skipped.push({ ...row, email, reason: email ? 'no_fips' : 'no_email' }); continue; }
    if (!email && rows.some(item => String(item.email ?? '').trim())) { skipped.push({ ...row, reason: 'no_email' }); continue; }
    const ref = String(row.ref ?? '').trim();
    const reportPath = countyReportPath({ countyFips: fips, secret, now, ...(ref ? { ref } : {}) });
    if (!reportPath.startsWith('/')) { skipped.push({ ...row, email, reason: 'unsigned' }); continue; }
    signed.push({ email, campaign: row.campaign ?? '', county: row.county ?? '', fips, report_path: reportPath, ...(ref ? { ref } : {}) });
  }
  return { signed, skipped };
}

/** The CSV to upload: email, campaign, county, fips, report_path. FIPS-only input omits the empty lead columns. */
export function reportPathCsv(signed) {
  const withEmail = signed.some(row => row.email);
  const withRef = signed.some(row => row.ref);
  const headers = withEmail ? ['email', 'campaign', 'county', 'fips', 'report_path', ...(withRef ? ['ref'] : [])] : ['fips', 'report_path', ...(withRef ? ['ref'] : [])];
  const lines = [headers.join(',')];
  for (const row of signed) lines.push(headers.map(name => csvCell(row[name])).join(','));
  return `${lines.join('\n')}\n`;
}

function readInput(argv) {
  const fileFlag = argv.indexOf('--csv');
  if (fileFlag >= 0) {
    const file = argv[fileFlag + 1];
    if (!file || file.startsWith('--')) throw new Error('Pass the CSV path after --csv.');
    return readFileSync(file, 'utf8');
  }
  return readFileSync(0, 'utf8');
}

function run(argv = process.argv.slice(2), env = process.env, stdout = console.log, stderr = console.error) {
  if (argv.some(arg => arg === '--secret' || arg.startsWith('--secret='))) {
    throw new Error('Do not pass the feed secret on the command line. Set HUB_INTEL_FEED_SECRET in the environment.');
  }
  const secret = String(env.HUB_INTEL_FEED_SECRET ?? '');
  const rows = readLeadRows(readInput(argv));
  const { signed, skipped } = mintReportPaths(rows, { secret });
  stdout(reportPathCsv(signed).trimEnd());
  const reasons = skipped.reduce((counts, row) => ({ ...counts, [row.reason]: (counts[row.reason] ?? 0) + 1 }), {});
  stderr(`Signed ${signed.length} report paths. Skipped ${skipped.length}${skipped.length ? ` (${Object.entries(reasons).map(([reason, count]) => `${count} ${reason}`).join(', ')})` : ''}.`);
  return skipped.length && !signed.length ? 1 : 0;
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  try {
    process.exitCode = run();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Could not mint report paths.');
    process.exitCode = 1;
  }
}
