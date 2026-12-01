import { privacyPage } from "#/lib/agent/site-pages.ts";

import { ProsePageView, prosePageMetadata } from "#/components/marketing/prose-page.tsx";

export const metadata = prosePageMetadata(privacyPage);

const Page = () => <ProsePageView page={privacyPage} />;

export default Page;
