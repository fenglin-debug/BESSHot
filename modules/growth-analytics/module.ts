import { defineModule } from "@aihot/contracts/modules";

export default defineModule({
  name: "growth-analytics",
  pages: [
    {
      path: "growth",
      file: "web/admin-growth.tsx",
      admin: true,
      nav: "增长归因",
    },
  ],
  apiPaths: [
    /^\/api\/growth\//,
    /^\/api\/admin\/growth\//,
  ],
});
