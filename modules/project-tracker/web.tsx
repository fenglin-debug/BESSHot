// Web sockets for project-tracker: desktop sidebar, phone tab bar, /more tools.
import type { SVGProps } from "react";
import { defineWebModule } from "@aihot/web/modules";
import { TrackProjectButton } from "./web/personal-projects.tsx";
import { L } from "@aihot/web/lib/i18n";

function IconTracker({ size = 18, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 9.5h17M9 9.5v10M13 13.5h4.5M13 16.5h3" />
    </svg>
  );
}

export default defineWebModule({
  name: "project-tracker",
  sidebar: {
    sectionKey: "intelligence",
    section: L("情报", "Intelligence"),
    items: [
      {
        to: "/tracker",
        label: L("项目跟踪", "Project Tracker"),
        icon: IconTracker,
      },
    ],
  },
  tabs: [
    {
      key: "tracker",
      to: "/tracker",
      label: L("项目", "Projects"),
      icon: IconTracker,
    },
  ],
  tools: [
    {
      to: "/tracker",
      label: L("海外储能项目与招标跟踪", "Overseas BESS Project Tracker"),
      icon: <IconTracker size={20} />,
    },
  ],
  projectLead: TrackProjectButton,
});
