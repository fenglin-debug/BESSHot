import { useEffect } from "react";
import { useLocation } from "react-router";
import { defineWebModule } from "@aihot/web/modules";
import { trackClickAction, trackPageVisit } from "./web/tracker.ts";

function GrowthVisitTracker() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    trackPageVisit(pathname, search);
  }, [pathname, search]);
  return null;
}

export default defineWebModule({
  name: "growth-analytics",
  root: {
    Bottom: GrowthVisitTracker,
  },
  onClick: trackClickAction,
});
