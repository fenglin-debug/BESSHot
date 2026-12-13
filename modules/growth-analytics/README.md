# `@aihot/growth-analytics`

First-party, privacy-respecting growth attribution and behavior analytics module.

- **Zero PII**: stores only anonymous Beijing-day aggregate counts in `growth_metrics_daily`. No IP addresses, user IDs, cookies, or raw query strings are persisted.
- **No hot-row locks**: buffers deltas in memory (`GrowthAggregator`) with a bounded key cap and flushes every ~10 seconds (and on Fastify `onClose`) via a single sorted `unnest` upsert.
- **Clean metric separation**:
  - Human beacons share the public-route, browser source and bot filters used by the main pageview counter; automated-browser clients with `navigator.webdriver` do not send them.
  - `visit`: anonymous human SPA visits (`first_visit` vs `returning_28d` via local day flag `besshot_visit_days`).
  - `action`: explicit user interactions forwarded from `reportClick(target)` (`cta:*`, `share:*`, `outbound:*`, `tracker:*`), keeping modal open (`cta:report-join-open` / `cta:item-join-open`) separate from QR shown (`cta:qr-wecom-view` / `cta:qr-wechat-view`).
  - `machine`: non-human exits (`rss`, `markdown`, `v1_api`) recorded server-side via `exitServed` and `requestAnswered`.
- **Admin dashboard**: read-only `/admin/growth` page (`adminPageGet` + `GRAY_HEADERS`, protected by `adminPageHandler`) with 7d/30d views and CSV/JSON export for offline reconciliation with manual group-join and conversation logs.

## Integration Wiring

1. **`site/package.json`** (`dependencies`):
   ```json
   "@aihot/growth-analytics": "*"
   ```

2. **`site/modules/index.ts`**:
   ```ts
   import growthAnalytics from "@aihot/growth-analytics";
   export const MODULES: readonly ModuleDeclaration[] = [growthAnalytics];
   ```

3. **`site/modules/server.ts`**:
   ```ts
   import growthAnalytics from "@aihot/growth-analytics/server";
   export const SERVER_MODULES: readonly ServerModule[] = [growthAnalytics];
   ```

4. **`site/modules/web.ts`**:
   ```ts
   import growthAnalytics from "@aihot/growth-analytics/web";
   export const WEB_MODULES: readonly WebModule[] = [growthAnalytics];
   ```

5. **`Dockerfile`** (before `RUN npm ci ...`):
   ```dockerfile
   COPY modules/growth-analytics/package.json modules/growth-analytics/
   ```

6. **Workspace lockfile**: run `npm install` (or `npm install --package-lock-only`) after adding `@aihot/growth-analytics` to `site/package.json` so workspace links and `Dockerfile`'s `npm ci` stay in sync.
