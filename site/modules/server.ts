// The backend of the site's modules, installed by the api and the worker when they start (site/modules/index.ts).
import { FEATURES } from "@aihot/site";
import type { ServerModule } from "@aihot/backend/modules";
import projectTracker from "@aihot/project-tracker/server";
import growthAnalytics from "@aihot/growth-analytics/server";

export const SERVER_MODULES: readonly ServerModule[] = [
  ...(FEATURES.projectTracker ? [projectTracker] : []),
  growthAnalytics,
];
