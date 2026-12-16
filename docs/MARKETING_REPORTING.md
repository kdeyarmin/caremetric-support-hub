# Native marketing reporting

Open **Administration → Analytics → Marketing performance** to select a source, brand and account. Direct collections cover 28 complete Eastern dates alongside the seven-day health checks. Google reports audience, channel, campaign, landing page, content, device, geography and events. Search Console reports final web-search results by day, query, page, country and device. Paid delivery, social publications, saved Hub requests and live billing trials each retain their own measurement. The collection date selector opens earlier Hub receipts. CSV exports include the source, account, dates, status and available metrics.

**Saved Supermetrics history** opens a dated, read-only copy of the provider report. Some sources supply monthly figures and others have shorter publication or search windows. Individual reports show the covered dates, collection time and available provider-cache date. Unique users and reach can overlap across rows. A source may supply a measured zero, an empty result, a blank row or a partial read. Direct source failures stay visible even when historical figures exist.

Platform administrators can open **Administration → Analytics → Growth & operations → Marketing reporting health**. This panel and its CSV rows use their own seven complete Eastern dates. Provider reporting time zones and attribution can differ. The Hub reads the sources directly. A Supermetrics subscription is unnecessary for this panel.

## Deployment and verification

Apply the marketing reporting migration and deploy the server and UI together. The application role can read aggregate acquisition counts and maintain private reporting receipts. The collector runs at startup and checks every five minutes for a new six-hour UTC interval. An advisory lock prevents duplicate runs across replicas. The dashboard identifies overdue receipts, new findings and previously flagged conditions. Findings appear inside the owner dashboard. The collector sends no messages and changes no campaigns.

Bing Webmaster reads Intel search clicks and impressions with the server-side `HUB_BING_WEBMASTER_API_KEY`.

The Hub checks the public Intel paths `/county-report`, `/compare` and `/start` even when an advertising account is unavailable. Each platform's delivery report separately determines which URLs ran in ads during the reporting window.

The collector uses the Hub's Google service account, Google Ads settings, and resolved social connections. Grant the service account GA4 Viewer and Search Console access for each inventory property. Microsoft Advertising needs server-side `HUB_MSADS_CLIENT_ID`, `HUB_MSADS_REFRESH_TOKEN`, `HUB_MSADS_DEVELOPER_TOKEN` and the Microsoft Advertising **customer** ID in `HUB_MSADS_CUSTOMER_ID`. Confidential clients also need `HUB_MSADS_CLIENT_SECRET`. The account being reported is fixed to Intel 189422935. Obtain authorization from a reporting user with access to that account. Renew provider tokens through the relevant account when required. Use separate Page and Ads credentials where the existing LinkedIn configuration calls for them.

After deployment, compare a completed date range with each platform account. Confirm account and currency, actual media IDs and publish times, and the distinction between an empty result and measured zero. Google and Microsoft destination reports use delivered ads. Facebook and LinkedIn destination checks join delivery to ad creative. Unknown destinations are recorded. Checks follow up to five redirects on the fixed CareMetric site allowlist with a 15-second deadline. UTM values, contact details, response bodies and credentials are excluded from landing-page receipts. Marketplace and unclassified Meta campaigns appear separately in the marketing panel.

A missing signup row and a live billing trial can coexist. Review the separate event counts, key events, saved requests, billing classifications and source dates before diagnosing a tracking problem. The historical AI property is expected to be quiet while both redirects and Advisors tracking work. Search Console final dates may trail other sources. A 200 response verifies reachability only.

Detailed health receipts are retained for approximately 90 days. The Hub also keeps the last 28-day performance collection for each reporting date in a private history table. The date selector can open these snapshots after the corresponding health receipt expires. An unavailable provider or missing permission appears on its own row. Compare source-level results before retiring any existing monitoring. A successful deployment without provider readback does not establish parity.

The account detail shows the provider's failure category and numeric code when available. A partial media read retains the verified publication IDs and dates. A blank view count means the provider supplied no measurement. A corrected collector can create another receipt in the same six-hour interval and preserves the original run.

After reconnecting a source, select **Recheck reporting** in the marketing health panel. The Hub saves a fresh receipt, with at least ten minutes between manual runs and up to three receipts per six-hour interval.

Facebook and Instagram reporting first use the linked Facebook Page credential. An administrator can supply a Page-specific reporting token in `HUB_REPORTING_META_PAGE_TOKEN_<numeric Page ID>` when different businesses manage Pages separately. Advisors Instagram uses its linked Advisors Facebook Page. The reporting reader uses these credentials only for GET requests. Assign only the intended reporting assets and Page/Instagram insight permissions.

LinkedIn organization reporting uses the Page connection by default. If the organization administrator authorized a separate connection for reporting, set `HUB_REPORTING_LINKEDIN_TOKEN` or the organization-specific `HUB_REPORTING_LINKEDIN_TOKEN_<numeric organization ID>`. LinkedIn's organic share statistics require its organization-admin scope on the selected organization. Dates on this report are UTC dates returned by LinkedIn. The Hub uses these optional tokens only to read share statistics.
