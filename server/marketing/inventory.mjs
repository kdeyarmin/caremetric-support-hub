export const properties = {Intel:'564321623', Advisors:'564313870', CareBase:'564318607', 'Historical AI':'519325745'};
export const organizations = {Intel:'147049306', Advisors:'111034576', Practice:'144098881', Breathe:'144119176', CareBase:'144120143'};
// The Facebook Pages the reports read. Penn Home Health, Penn Hospice and Breeder Exchange are not part of the Hub's marketing
// reports (owner, 2026-12-18): they are never read; their names stay only to label reports saved before then.
export const pages = {Advisors:'921764454357420'};
const retiredPages = {'Penn Home Health':'965649979963863','Penn Hospice':'858105510970282','Breeder Exchange':'876688485521294'};
const brands = {Intel:'CareMetric Intel', Advisors:'CareMetric Healthcare Advisors', CareBase:'CareMetric CareBase',
  'Historical AI':'CareMetric AI (historical)', Practice:'CareMetric Practice', Breathe:'CareMetric Breathe'};
const namesById = inventory => Object.fromEntries(Object.entries(inventory).map(([name,id]) => [id,brands[name] ?? name]));
export const accounts = {
  GAWA:namesById(properties),
  GW:{'https://www.caremetricintel.com/':brands.Intel,'sc-domain:caremetricadvisors.com':brands.Advisors,
    'sc-domain:cmcarebase.com':brands.CareBase,'sc-domain:caremetricai.com':brands['Historical AI']},
  BW:{'https://www.caremetricintel.com/':brands.Intel}, AW:{'3021386768':'CareMetric'}, AC:{'189422935':brands.Intel},
  LIA:{'561614589':brands.Intel,'559389115':brands.CareBase,'561678365':brands.CareBase},
  FA:{act_1184381443678342:'CareMetric AI'}, LIP:namesById(organizations), FB:namesById({...pages,...retiredPages}),
  IGI:{'17841480097789214':brands.Advisors}, HUB:{'caremetric-intel':brands.Intel,'564321623':brands.Intel},
  SITE:{'www.caremetricintel.com':brands.Intel,'caremetricai.com':brands['Historical AI']},
};
export const sites = Object.keys(accounts.GW);
export const intelPaidSources = ['google / cpc','bing / cpc','linkedin / paid','linkedin / paid-social','facebook / paid','facebook / cpc','instagram / paid'];
export const platformNames = {GAWA:'Google Analytics 4', GW:'Google Search Console', BW:'Bing Webmaster Tools', AW:'Google Ads',
  AC:'Microsoft Advertising', LIA:'LinkedIn Ads', FA:'Meta Ads', LIP:'LinkedIn Pages', FB:'Facebook Pages', IGI:'Instagram Insights',
  HUB:'Support Hub', SITE:'Public landing pages'};

// Older receipts predate platform identifiers. The two shared IDs need the report name to disambiguate them.
export function sourceOf(report) {
  if (report.platform) return report.platform;
  if (report.name === 'Bing Webmaster') return 'BW';
  if (report.name === 'Hub GA4 setting' || report.name === 'Intel Hub acquisition') return 'HUB';
  return Object.keys(accounts).find(platform => Object.hasOwn(accounts[platform],report.account));
}
