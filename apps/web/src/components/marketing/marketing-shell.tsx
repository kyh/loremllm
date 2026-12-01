import type { ReactNode } from "react";

import { LandingFooter } from "./landing-footer.tsx";
import { LandingNav } from "./landing-sections.tsx";

export const MarketingShell = ({ children }: { children: ReactNode }) => (
  <div className="flex min-h-dvh flex-col">
    <LandingNav />
    <main className="grow">{children}</main>
    <LandingFooter />
  </div>
);
