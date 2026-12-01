import { aboutPage } from "#/lib/agent/site-pages.ts";

import { ProsePageView, prosePageMetadata } from "#/components/marketing/prose-page.tsx";

export const metadata = prosePageMetadata(aboutPage);

const Page = () => <ProsePageView page={aboutPage} />;

export default Page;
