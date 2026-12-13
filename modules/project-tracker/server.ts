// Server sockets for project-tracker: HTTP routes and sitemap.
import { defineServerModule } from "@aihot/backend/modules";
import { registerTrackerRoutes } from "./api/routes.ts";
import { trackerSitemapInfo } from "./backend/store.ts";

export default defineServerModule({
  name: "project-tracker",
  http: registerTrackerRoutes,
  sitemap: {
    entries: async (withRevisions) => {
      const info = await trackerSitemapInfo();
      return [
        {
          loc: "/tracker",
          lastmod: info.lastmod,
          ...(withRevisions ? { revision: info.revision } : {}),
          changefreq: "daily",
          priority: 0.8,
        },
      ];
    },
  },
});
