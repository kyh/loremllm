import { contactPage } from "#/lib/agent/site-pages.ts";

import { ProsePageView, prosePageMetadata } from "#/components/marketing/prose-page.tsx";

export const metadata = prosePageMetadata(contactPage);

const Page = () => <ProsePageView page={contactPage} />;

export default Page;
