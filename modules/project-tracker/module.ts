// Overseas energy storage project & tender tracker module addresses.
import { defineModule } from "@aihot/contracts/modules";

export default defineModule({
  name: "project-tracker",
  pages: [
    { path: "tracker", file: "web/tracker.tsx", id: "project-tracker" },
    { path: "tracker", file: "web/admin-tracker.tsx", id: "admin-project-tracker", admin: true, nav: "项目跟踪" },
  ],
  apiPaths: [/^\/api\/tracker(?:\/|$)/],
});
