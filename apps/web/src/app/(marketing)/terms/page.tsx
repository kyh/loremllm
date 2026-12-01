import { termsPage } from "#/lib/agent/site-pages.ts";

import { ProsePageView, prosePageMetadata } from "#/components/marketing/prose-page.tsx";

export const metadata = prosePageMetadata(termsPage);

const Page = () => <ProsePageView page={termsPage} />;

export default Page;
