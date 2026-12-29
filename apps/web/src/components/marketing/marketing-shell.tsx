import type { ReactNode } from "react";

import { Footer } from "./footer.tsx";
import { LandingNav } from "./sections.tsx";

export const MarketingShell = ({ children }: { children: ReactNode }) => (
  <div className="flex min-h-dvh flex-col">
    <LandingNav />
    <main className="grow">{children}</main>
    <Footer />
  </div>
);
