import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { guides } from '@/lib/guides';
import { breadcrumbSchema } from '@/lib/schema';

const BASE_URL = 'https://greatodeal.com';
const title = 'AI & Automation Guides: Costs, Comparisons & How to Choose';
const description = 'Plain-language guides for business owners: what AI agents and automation cost, n8n vs Zapier vs Make, RAG vs fine-tuning, agentic vs generative AI, and how to choose an AI partner.';

export const metadata: Metadata = {
  title: `${title} | Greatodeal`,
  description,
  keywords: ['AI guides', 'AI agent cost', 'AI automation cost', 'n8n vs Zapier', 'RAG vs fine-tuning', 'agentic AI vs generative AI', 'choose AI development company'],
  openGraph: {
    title,
    description,
    url: `${BASE_URL}/guides`,
    type: 'website',
    images: [{ url: `${BASE_URL}/opengraph-image`, width: 1200, height: 630, alt: 'Greatodeal Guides' }],
  },
  twitter: { card: 'summary_large_image', title, description, images: [`${BASE_URL}/opengraph-image`] },
  alternates: { canonical: `${BASE_URL}/guides` },
};

const breadcrumbs = breadcrumbSchema([
  { name: 'Home', url: BASE_URL },
  { name: 'Guides', url: `${BASE_URL}/guides` },
]);

const listSchema = {
  '@context': 'https://schema.org',
  '@type': 'CollectionPage',
  name: title,
  description,
  url: `${BASE_URL}/guides`,
  isPartOf: { '@id': `${BASE_URL}/#website` },
  mainEntity: {
    '@type': 'ItemList',
    itemListElement: guides.map((g, i) => ({ '@type': 'ListItem', position: i + 1, name: g.title, url: `${BASE_URL}/guides/${g.slug}` })),
  },
};

export default function Page() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(listSchema) }} />
      <div className="min-h-screen bg-[#090909] text-[#E5E7EB] overflow-x-hidden">
        <section className="pt-32 pb-24">
          <div className="container max-w-[1920px]">
            <nav aria-label="Breadcrumb" className="text-sm text-[#777] mb-8">
              <Link href="/" className="hover:text-[#6EE7B7]">Home</Link>
              <span className="mx-2">/</span>
              <span className="text-[#aaa]">Guides</span>
            </nav>
            <div className="max-w-3xl mb-14">
              <h1 className="text-4xl sm:text-5xl font-bold mb-6 leading-[1.1] tracking-tight">AI &amp; Automation Guides</h1>
              <p className="text-lg text-[#999] leading-[1.7]">
                Straight answers to the questions business owners ask before starting an AI project: what it costs, which tools to use, and how to choose who builds it.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {guides.map(g => (
                <Link key={g.slug} href={`/guides/${g.slug}`} className="group bg-white/[0.02] p-7 rounded-2xl border border-white/[0.05] hover:border-[#6EE7B7]/20 hover:-translate-y-1 transition-all duration-500">
                  <h2 className="flex items-start justify-between gap-4 text-xl font-semibold text-white/90 group-hover:text-white">
                    {g.title} <ArrowUpRight className="w-5 h-5 text-[#6EE7B7] shrink-0 mt-1" />
                  </h2>
                  <p className="text-base text-[#888] leading-[1.6] mt-3">{g.metaDescription}</p>
                </Link>
              ))}
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
