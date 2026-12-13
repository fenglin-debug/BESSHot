import type { ReactNode } from "react";
export function ContentWidth({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[920px] lg:-mt-6 lg:px-[28px] lg:py-[24px] ${className}`}>{children}</div>;
}
