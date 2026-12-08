import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import FaqSection from '@/components/ui/FaqSection';
import { guides, getGuide } from '@/lib/guides';
import { servicePages } from '@/lib/servicePages';
import { breadcrumbSchema } from '@/lib/schema';

const BASE_URL = 'https://greatodeal.com';

export const dynamicParams = false;

export function generateStaticParams() {
  return guides.map(g => ({ slug: g.slug }));
}

export function generateMetadata({ params }: { params: { slug: string } }): Metadata {
  const guide = getGuide(params.slug);
  if (!guide) return {};
  const url = `${BASE_URL}/guides/${guide.slug}`;
  return {
    title: `${guide.metaTitle} | Greatodeal`,
    description: guide.metaDescription,
    keywords: guide.keywords,
    openGraph: {
      title: guide.metaTitle,
      description: guide.metaDescription,
      url,
      type: 'article',
      publishedTime: guide.published,
      modifiedTime: guide.updated,
      siteName: 'Greatodeal',
      images: [{ url: `${BASE_URL}/opengraph-image`, width: 1200, height: 630, alt: guide.title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: guide.metaTitle,
      description: guide.metaDescription,
      images: [`${BASE_URL}/opengraph-image`],
    },
    alternates: { canonical: url },
  };
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

export default function Page({ params }: { params: { slug: string } }) {
  const guide = getGuide(params.slug);
  if (!guide) notFound();
  const url = `${BASE_URL}/guides/${guide.slug}`;

  const related = guide.relatedServices
    .map(slug => servicePages.find(p => p.slug === slug))
    .filter((p): p is (typeof servicePages)[number] => Boolean(p));
  const otherGuides = guides.filter(g => g.slug !== guide.slug).slice(0, 3);

  const breadcrumbs = breadcrumbSchema([
    { name: 'Home', url: BASE_URL },
    { name: 'Guides', url: `${BASE_URL}/guides` },
    { name: guide.name, url },
  ]);

  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: guide.title,
    description: guide.metaDescription,
    image: `${BASE_URL}/opengraph-image`,
    author: { '@id': `${BASE_URL}/#organization` },
    publisher: { '@id': `${BASE_URL}/#organization` },
    datePublished: guide.published,
    dateModified: guide.updated,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    speakable: { '@type': 'SpeakableSpecification', cssSelector: ['#guide-answer'] },
  };

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: guide.faqs.map(f => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(articleSchema) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />

      <article className="min-h-screen bg-[#090909] text-[#E5E7EB] overflow-x-hidden">
        <header className="relative pt-32 pb-12 overflow-hidden">
          <div className="absolute inset-0">
            <div className="absolute top-20 -left-40 w-[500px] h-[500px] bg-[#6EE7B7]/[0.05] rounded-full blur-[150px]" />
          </div>
          <div className="container max-w-[1920px] relative z-10">
            <nav aria-label="Breadcrumb" className="text-sm text-[#777] mb-8">
              <Link href="/" className="hover:text-[#6EE7B7]">Home</Link>
              <span className="mx-2">/</span>
              <Link href="/guides" className="hover:text-[#6EE7B7]">Guides</Link>
              <span className="mx-2">/</span>
              <span className="text-[#aaa]">{guide.name}</span>
            </nav>
            <div className="max-w-3xl">
              <h1 className="text-4xl sm:text-5xl font-bold mb-6 leading-[1.1] tracking-tight">{guide.title}</h1>
              <p className="text-sm text-[#777] mb-8">
                By the Greatodeal team · Updated <time dateTime={guide.updated}>{formatDate(guide.updated)}</time>
              </p>
              <div className="bg-[#6EE7B7]/[0.04] border border-[#6EE7B7]/20 rounded-2xl p-6 sm:p-7">
                <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#6EE7B7] mb-3">Short answer</p>
                <p id="guide-answer" className="text-lg text-[#ddd] leading-[1.7]">{guide.answer}</p>
              </div>
            </div>
          </div>
        </header>

        <div className="container max-w-[1920px] pb-20">
          <div className="max-w-3xl space-y-14">
            {guide.sections.map(section => (
              <section key={section.heading}>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-5">{section.heading}</h2>
                {section.paragraphs?.map((p, i) => (
                  <p key={i} className="text-lg text-[#999] leading-[1.7] mb-4">{p}</p>
                ))}
                {section.bullets && (
                  <ul className="space-y-2.5 mt-2">
                    {section.bullets.map(b => (
                      <li key={b} className="flex gap-3 text-lg text-[#999] leading-[1.6]">
                        <span className="mt-[0.7em] w-1.5 h-1.5 rounded-full bg-[#6EE7B7] shrink-0" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {section.table && (
                  <div className="mt-4 overflow-x-auto rounded-xl border border-white/[0.06]">
                    <table className="w-full text-left text-base">
                      <thead className="bg-white/[0.03] text-white">
                        <tr>
                          {section.table.headers.map((h, i) => (
                            <th key={i} scope="col" className="px-4 py-3 font-semibold whitespace-nowrap">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {section.table.rows.map((row, r) => (
                          <tr key={r} className="border-t border-white/[0.05]">
                            {row.map((cell, c) => (
                              c === 0
                                ? <th key={c} scope="row" className="px-4 py-3 font-medium text-[#ddd] align-top">{cell}</th>
                                : <td key={c} className="px-4 py-3 text-[#999] align-top">{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ))}

            <section className="bg-white/[0.02] border border-white/[0.05] rounded-2xl p-7 sm:p-8">
              <h2 className="text-2xl font-bold text-white mb-3">Want a quote for your own project?</h2>
              <p className="text-lg text-[#999] leading-[1.7] mb-6">
                Tell us the workflow you have in mind. We map it with you in a free 30-minute consultation and send a clear scope, timeline, and price.
              </p>
              <Link href="/contact" className="btn-primary group inline-flex">
                Get a Free Consultation <ArrowRight className="w-5 h-5 group-hover:translate-x-1.5 transition-transform duration-500" />
              </Link>
            </section>
          </div>
        </div>

        <section className="py-20 bg-[#060606] border-t border-white/[0.04]">
          <div className="container max-w-[1920px]">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-8">Related Services</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-14">
              {related.map(p => (
                <Link key={p.slug} href={`/services/${p.slug}`} className="group bg-white/[0.02] p-6 rounded-2xl border border-white/[0.04] hover:border-[#6EE7B7]/20 transition-all duration-500">
                  <span className="flex items-center justify-between font-semibold text-white/90 group-hover:text-white">
                    {p.name} <ArrowUpRight className="w-4 h-4 text-[#6EE7B7]" />
                  </span>
                  <span className="block text-sm text-[#888] mt-2">{p.h1Accent}</span>
                </Link>
              ))}
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-8">More Guides</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {otherGuides.map(g => (
                <Link key={g.slug} href={`/guides/${g.slug}`} className="group bg-white/[0.02] p-6 rounded-2xl border border-white/[0.04] hover:border-[#6EE7B7]/20 transition-all duration-500">
                  <span className="flex items-center justify-between gap-3 font-semibold text-white/90 group-hover:text-white">
                    {g.title} <ArrowUpRight className="w-4 h-4 text-[#6EE7B7] shrink-0" />
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      </article>

      <FaqSection faqs={guide.faqs} />
    </>
  );
}
