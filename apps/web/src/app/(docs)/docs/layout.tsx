import { DocsLayout } from "fumadocs-ui/layouts/docs";

import { BrandMark } from "#/components/marketing/landing-sections.tsx";
import { siteConfig } from "#/lib/site-config.ts";
import { source } from "#/lib/source.ts";

const Layout = ({ children }: LayoutProps<"/docs">) => (
  <DocsLayout
    tree={source.getPageTree()}
    githubUrl={siteConfig.repository}
    nav={{
      title: (
        <span className="text-sm font-medium">
          <BrandMark />
        </span>
      ),
    }}
    links={[
      { text: "Home", url: "/" },
      { text: "Dashboard", url: "/dashboard" },
    ]}
    themeSwitch={{ enabled: false }}
  >
    {children}
  </DocsLayout>
);

export default Layout;
