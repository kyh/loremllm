import type {
  BreadcrumbList,
  Graph,
  Organization,
  QuantitativeValue,
  SoftwareApplication,
  SoftwareSourceCode,
  TechArticle,
  VideoObject,
  WebPage,
  WebSite,
} from "schema-dts";

import { ogVideo, siteConfig } from "#/lib/site-config.ts";

import { absoluteUrl } from "./markdown.ts";
import { prosePageImagePath } from "./page-metadata.ts";
import { siteSummary } from "./site-overview.ts";

import type { ProsePage } from "./site-pages.ts";

const ORGANIZATION_ID = `${siteConfig.url}/#organization`;
const WEBSITE_ID = `${siteConfig.url}/#website`;
const APPLICATION_ID = `${siteConfig.url}/#application`;
const VIDEO_ID = `${siteConfig.url}/#video`;
const TRANSPORT_ID = `${siteConfig.url}/docs#transport`;

const pixels = (value: number) =>
  ({ "@type": "QuantitativeValue", unitCode: "E37", value }) satisfies QuantitativeValue;

/**
 * `Organization` is the identity every other node points back at. There is
 * deliberately no `address`: LoremLLM is a personal open-source project with
 * no business premises, and inventing a PostalAddress to satisfy a validator
 * would be worse than omitting one.
 */
export const buildOrganization = () =>
  ({
    "@id": ORGANIZATION_ID,
    "@type": "Organization",
    contactPoint: [
      {
        "@type": "ContactPoint",
        availableLanguage: ["en"],
        contactType: "customer support",
        email: siteConfig.email,
        url: absoluteUrl("/contact"),
      },
      {
        "@type": "ContactPoint",
        availableLanguage: ["en"],
        contactType: "technical support",
        email: siteConfig.email,
        url: `${siteConfig.repository}/issues`,
      },
    ],
    description: siteSummary,
    email: siteConfig.email,
    founder: {
      "@type": "Person",
      name: siteConfig.author.name,
      url: siteConfig.author.url,
    },
    image: `${siteConfig.url}/og.jpg`,
    logo: {
      "@type": "ImageObject",
      height: pixels(96),
      url: `${siteConfig.url}/favicon/favicon-96x96.png`,
      width: pixels(96),
    },
    name: siteConfig.name,
    sameAs: siteConfig.sameAs,
    url: siteConfig.url,
  }) satisfies Organization;

const buildWebSite = () =>
  ({
    "@id": WEBSITE_ID,
    "@type": "WebSite",
    description: siteConfig.description,
    inLanguage: "en-US",
    name: siteConfig.name,
    publisher: { "@id": ORGANIZATION_ID },
    url: siteConfig.url,
  }) satisfies WebSite;

const buildSoftwareApplication = () =>
  ({
    "@id": APPLICATION_ID,
    "@type": "SoftwareApplication",
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "LLM response mocking",
    description: siteSummary,
    featureList: [
      "Collections of input/output pairs matched by embedding similarity",
      "Streaming HTTP API in the AI SDK UI message format",
      "Lorem ipsum and markdown streaming with no account",
      "@loremllm/ai-sdk chat transport for the Vercel AI SDK",
      "@loremllm/eve static mock server for the eve agent framework",
      "eve-protocol host per collection",
    ],
    isAccessibleForFree: true,
    name: siteConfig.name,
    offers: {
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      price: "0",
      priceCurrency: "USD",
    },
    operatingSystem: "Any",
    publisher: { "@id": ORGANIZATION_ID },
    url: siteConfig.url,
  }) satisfies SoftwareApplication;

const buildVideoObject = () =>
  ({
    "@id": VIDEO_ID,
    "@type": "VideoObject",
    contentUrl: ogVideo.url,
    description: ogVideo.description,
    duration: ogVideo.duration,
    height: pixels(ogVideo.height),
    name: ogVideo.name,
    publisher: { "@id": ORGANIZATION_ID },
    thumbnailUrl: ogVideo.poster,
    uploadDate: ogVideo.uploadDate,
    url: ogVideo.url,
    width: pixels(ogVideo.width),
  }) satisfies VideoObject;

export const buildHomeGraph = () =>
  ({
    "@context": "https://schema.org",
    "@graph": [
      buildOrganization(),
      buildWebSite(),
      { ...buildSoftwareApplication(), subjectOf: { "@id": VIDEO_ID } },
      buildVideoObject(),
    ],
  }) satisfies Graph;

const prosePageImageUrl = (page: ProsePage) => absoluteUrl(prosePageImagePath(page));

const buildBreadcrumbList = (page: ProsePage) =>
  ({
    "@id": `${absoluteUrl(page.path)}#breadcrumb`,
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", item: absoluteUrl("/"), name: siteConfig.name, position: 1 },
      { "@type": "ListItem", item: absoluteUrl(page.path), name: page.title, position: 2 },
    ],
  }) satisfies BreadcrumbList;

const buildWebPage = (page: ProsePage) =>
  ({
    "@id": `${absoluteUrl(page.path)}#webpage`,
    "@type": "WebPage",
    about: { "@id": APPLICATION_ID },
    breadcrumb: { "@id": `${absoluteUrl(page.path)}#breadcrumb` },
    description: page.description,
    headline: page.heading,
    inLanguage: "en-US",
    isPartOf: { "@id": WEBSITE_ID },
    name: page.title,
    primaryImageOfPage: {
      "@type": "ImageObject",
      height: pixels(630),
      url: prosePageImageUrl(page),
      width: pixels(1200),
    },
    url: absoluteUrl(page.path),
  }) satisfies WebPage;

const buildTransportSourceCode = () =>
  ({
    "@id": TRANSPORT_ID,
    "@type": "SoftwareSourceCode",
    codeRepository: `${siteConfig.repository}/tree/main/packages/ai-sdk`,
    description:
      "A Vercel AI SDK chat transport that streams mocked responses in the browser, with no server.",
    isPartOf: { "@id": APPLICATION_ID },
    license: "https://opensource.org/licenses/MIT",
    name: "@loremllm/ai-sdk",
    programmingLanguage: "TypeScript",
    publisher: { "@id": ORGANIZATION_ID },
    runtimePlatform: "JavaScript",
    url: siteConfig.npmPackage,
  }) satisfies SoftwareSourceCode;

const buildTechArticle = (page: ProsePage) =>
  ({
    "@id": `${absoluteUrl(page.path)}#article`,
    "@type": "TechArticle",
    about: [{ "@id": APPLICATION_ID }, { "@id": TRANSPORT_ID }],
    author: { "@id": ORGANIZATION_ID },
    description: page.description,
    headline: page.heading,
    image: prosePageImageUrl(page),
    inLanguage: "en-US",
    isPartOf: { "@id": WEBSITE_ID },
    mainEntityOfPage: { "@id": `${absoluteUrl(page.path)}#webpage` },
    name: page.title,
    proficiencyLevel: "Beginner",
    publisher: { "@id": ORGANIZATION_ID },
    url: absoluteUrl(page.path),
  }) satisfies TechArticle;

const buildArticleNodes = (page: ProsePage) =>
  page.structuredDataType === "TechArticle"
    ? [buildTechArticle(page), buildTransportSourceCode()]
    : [];

export const buildProsePageGraph = (page: ProsePage) =>
  ({
    "@context": "https://schema.org",
    "@graph": [
      buildOrganization(),
      buildWebPage(page),
      buildBreadcrumbList(page),
      ...buildArticleNodes(page),
    ],
  }) satisfies Graph;

/**
 * `JSON.stringify` output is dropped into a `<script>` body, so any `<` that
 * could start a `</script>` is escaped. `<` parses back to `<`.
 */
export const serializeJsonLd = (graph: Graph) => JSON.stringify(graph).replaceAll("<", "\\u003c");
