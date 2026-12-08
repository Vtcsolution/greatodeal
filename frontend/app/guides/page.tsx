import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, BookOpen } from 'lucide-react';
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
        <section className="relative pt-32 pb-24">
          <div className="absolute inset-0 pointer-events-none overflow-hidden">
            <div className="absolute top-20 -left-40 w-[500px] h-[500px] bg-[#6EE7B7]/[0.05] rounded-full blur-[150px]" />
            <div className="absolute top-40 -right-40 w-[400px] h-[400px] bg-[#3B82F6]/[0.05] rounded-full blur-[150px]" />
          </div>
          <div className="container max-w-[1920px] relative z-10">
            <nav aria-label="Breadcrumb" className="text-sm text-[#777] mb-8">
              <Link href="/" className="hover:text-[#6EE7B7]">Home</Link>
              <span className="mx-2">/</span>
              <span className="text-[#aaa]">Guides</span>
            </nav>
            <div className="max-w-3xl mb-14 hero-rise">
              <div className="inline-flex items-center gap-2 px-4 py-2 bg-white/[0.03] border border-white/[0.06] rounded-full text-sm text-[#6EE7B7] mb-7">
                <BookOpen className="w-4 h-4" /> Guides
              </div>
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold mb-6 leading-[1.1] tracking-tight">AI &amp; Automation <span className="bg-gradient-to-r from-[#6EE7B7] via-[#34D399] to-[#3B82F6] bg-clip-text text-transparent">Guides</span></h1>
              <p className="text-lg text-[#999] leading-[1.7]">
                Straight answers to the questions business owners ask before starting an AI project: what it costs, which tools to use, and how to choose who builds it.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {guides.map((g, i) => (
                <Link key={g.slug} href={`/guides/${g.slug}`} data-reveal data-reveal-delay={(i % 2) * 90} className="group card-lift flex flex-col bg-white/[0.02] p-7 sm:p-8 rounded-2xl border border-white/[0.05] hover:border-[#6EE7B7]/20">
                  <span className="font-mono text-xs text-[#6EE7B7] mb-4">{String(i + 1).padStart(2, '0')}</span>
                  <h2 className="flex items-start justify-between gap-4 text-xl font-semibold text-white/90 group-hover:text-white">
                    {g.title} <ArrowUpRight className="w-5 h-5 text-[#6EE7B7] shrink-0 mt-1 transition-transform duration-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </h2>
                  <p className="text-base text-[#888] leading-[1.6] mt-3">{g.metaDescription}</p>
                  <span className="mt-6 text-sm font-semibold text-[#6EE7B7] opacity-80 group-hover:opacity-100 transition-opacity duration-300">Read the guide</span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
