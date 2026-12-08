// What the site's modules add to the web pages (site/modules/index.ts).
import type { WebModule } from "@aihot/web/modules";
import projectTracker from "@aihot/project-tracker/web";
import growthAnalytics from "@aihot/growth-analytics/web";

export const WEB_MODULES: readonly WebModule[] = [
  projectTracker,
  growthAnalytics,
];
