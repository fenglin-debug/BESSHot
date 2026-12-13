import { ContentWidth } from "../../components/ui/ContentWidth";
import { useState, type ReactNode } from "react";
import type { ReportKind } from "@aihot/contracts/reports";
import { BarButton, PhoneBar, type BackTarget } from "../../components/shell/PhoneBar";
import { OutlineSheet, type OutlineEntry } from "../../components/ui/OutlineSheet";
import { IconList } from "../../components/icons";
import { KindSwitch, ReportPhoneNav } from "./ReportNav";
import type { ArchiveGroup } from "./format";
import { useT } from "../../lib/i18n";

/**
 * Single-column centered report reading flow aligned with 精选 and 全部储能动态 (max-width: 920px).
 * Persistent left archive sidebar is replaced by the header's 「往期期次 ▾」 drawer.
 */
export function ReportLayout({ kind, groups, current, today, outline = [], back, title, children }: {
  kind: ReportKind;
  groups: ArchiveGroup[];
  current: string | null;
  today: string;
  outline?: OutlineEntry[];
  back?: BackTarget;
  title?: string;
  children: ReactNode;
}) {
  const t = useT();
  const [outlineOpen, setOutlineOpen] = useState(false);
  return (
    <ContentWidth>
      {back ? (
        <PhoneBar back={back} title={title} />
      ) : (
        <>
          <PhoneBar
            center={<KindSwitch kind={kind} phone />}
            actions={
              outline.length > 0 && (
                <BarButton label={t("本期目录", "In this issue")} onClick={() => setOutlineOpen(true)}>
                  <IconList size={21} />
                </BarButton>
              )
            }
          />
          <div className="lg:hidden">
            <ReportPhoneNav kind={kind} groups={groups} current={current} today={today} />
          </div>
          {outline.length > 0 && <OutlineSheet title={t("本期目录", "In this issue")} open={outlineOpen} onClose={() => setOutlineOpen(false)} outline={outline} />}
        </>
      )}
      <div className="w-full">{children}</div>
    </ContentWidth>
  );
}
