import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowRight, ArrowUpRight, BookOpen, CalendarDays, Clock } from 'lucide-react';
import FaqSection from '@/components/ui/FaqSection';
import ReadingProgress from '@/components/ui/ReadingProgress';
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

const sectionId = (heading: string) => heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

export default function Page({ params }: { params: { slug: string } }) {
  const guide = getGuide(params.slug);
  if (!guide) notFound();
  const url = `${BASE_URL}/guides/${guide.slug}`;

  const related = guide.relatedServices
    .map(slug => servicePages.find(p => p.slug === slug))
    .filter((p): p is (typeof servicePages)[number] => Boolean(p));
  const words = [guide.answer, ...guide.sections.flatMap(sec => [
    sec.heading, ...(sec.paragraphs || []), ...(sec.bullets || []), ...(sec.table ? sec.table.rows.flat() : []),
  ]), ...guide.faqs.flatMap(f => [f.question, f.answer])].join(' ').split(/\s+/).length;
  const readMinutes = Math.max(1, Math.round(words / 220));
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

      <ReadingProgress />
      <article className="min-h-screen bg-[#090909] text-[#E5E7EB]">
        <header className="relative pt-32 pb-14 overflow-hidden">
          <div className="absolute inset-0">
            <div className="absolute top-20 -left-40 w-[500px] h-[500px] bg-[#6EE7B7]/[0.05] rounded-full blur-[150px]" />
            <div className="absolute -top-10 right-0 w-[400px] h-[400px] bg-[#3B82F6]/[0.05] rounded-full blur-[150px]" />
          </div>
          <div className="container max-w-[1920px] relative z-10">
            <nav aria-label="Breadcrumb" className="text-sm text-[#777] mb-8">
              <Link href="/" className="hover:text-[#6EE7B7]">Home</Link>
              <span className="mx-2">/</span>
              <Link href="/guides" className="hover:text-[#6EE7B7]">Guides</Link>
              <span className="mx-2">/</span>
              <span className="text-[#aaa]">{guide.name}</span>
            </nav>
            <div className="max-w-3xl hero-rise">
              <div className="inline-flex items-center gap-2 px-4 py-2 bg-white/[0.03] border border-white/[0.06] rounded-full text-sm text-[#6EE7B7] mb-7">
                <BookOpen className="w-4 h-4" /> Guide
              </div>
              <h1 className="text-4xl sm:text-5xl lg:text-[3.4rem] font-bold mb-6 leading-[1.1] tracking-tight">{guide.title}</h1>
              <p className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-[#888] mb-9">
                <span>By the Greatodeal team</span>
                <span className="inline-flex items-center gap-1.5"><CalendarDays className="w-4 h-4 text-[#6EE7B7]" /> Updated <time dateTime={guide.updated}>{formatDate(guide.updated)}</time></span>
                <span className="inline-flex items-center gap-1.5"><Clock className="w-4 h-4 text-[#6EE7B7]" /> {readMinutes} min read</span>
              </p>
              <div className="relative bg-gradient-to-br from-[#6EE7B7]/[0.07] to-[#3B82F6]/[0.03] border border-[#6EE7B7]/20 rounded-2xl p-6 sm:p-8 shadow-[0_24px_60px_-40px_rgba(110,231,183,0.5)]">
                <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#6EE7B7] mb-3">Short answer</p>
                <p id="guide-answer" className="text-lg text-[#ddd] leading-[1.7]">{guide.answer}</p>
              </div>
            </div>
          </div>
        </header>

        <div className="container max-w-[1920px] pb-20 lg:grid lg:grid-cols-[minmax(0,48rem)_16rem] lg:gap-16">
          <div className="space-y-14 min-w-0">
            {guide.sections.map(section => (
              <section key={section.heading} id={sectionId(section.heading)} data-reveal className="scroll-mt-28">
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
                  <div className="mt-5 overflow-x-auto rounded-2xl border border-white/[0.07] bg-white/[0.015]">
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
                          <tr key={r} className="border-t border-white/[0.05] transition-colors duration-300 hover:bg-white/[0.03]">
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

            <section data-reveal className="bg-gradient-to-br from-white/[0.04] to-white/[0.01] border border-white/[0.07] rounded-2xl p-7 sm:p-9">
              <h2 className="text-2xl font-bold text-white mb-3">Want a quote for your own project?</h2>
              <p className="text-lg text-[#999] leading-[1.7] mb-6">
                Tell us the workflow you have in mind. We map it with you in a free 30-minute consultation and send a clear scope, timeline, and price.
              </p>
              <Link href="/contact" className="btn-primary group inline-flex">
                Get a Free Consultation <ArrowRight className="w-5 h-5 group-hover:translate-x-1.5 transition-transform duration-500" />
              </Link>
            </section>
          </div>

          <aside className="hidden lg:block">
            <nav aria-label="On this page" className="sticky top-28 border-l border-white/[0.07] pl-5">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#6EE7B7] mb-4">On this page</p>
              <ul className="space-y-3">
                {guide.sections.map(section => (
                  <li key={section.heading}>
                    <a href={`#${sectionId(section.heading)}`} className="block text-sm text-[#888] leading-snug transition-colors duration-300 hover:text-white">
                      {section.heading}
                    </a>
                  </li>
                ))}
                <li>
                  <a href="#faq" className="block text-sm text-[#888] leading-snug transition-colors duration-300 hover:text-white">Frequently asked questions</a>
                </li>
              </ul>
              <Link href="/contact" className="mt-7 inline-flex items-center gap-2 text-sm font-semibold text-[#6EE7B7] hover:gap-3 transition-all duration-300">
                Get a free quote <ArrowRight className="w-4 h-4" />
              </Link>
            </nav>
          </aside>
        </div>

        <section className="py-20 bg-[#060606] border-t border-white/[0.04]">
          <div className="container max-w-[1920px]">
            <h2 data-reveal className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-8">Related Services</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-14">
              {related.map(p => (
                <Link key={p.slug} href={`/services/${p.slug}`} data-reveal className="group card-lift bg-white/[0.02] p-6 rounded-2xl border border-white/[0.04] hover:border-[#6EE7B7]/20">
                  <span className="flex items-center justify-between font-semibold text-white/90 group-hover:text-white">
                    {p.name} <ArrowUpRight className="w-4 h-4 text-[#6EE7B7]" />
                  </span>
                  <span className="block text-sm text-[#888] mt-2">{p.h1Accent}</span>
                </Link>
              ))}
            </div>
            <h2 data-reveal className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-8">More Guides</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {otherGuides.map(g => (
                <Link key={g.slug} href={`/guides/${g.slug}`} data-reveal className="group card-lift bg-white/[0.02] p-6 rounded-2xl border border-white/[0.04] hover:border-[#6EE7B7]/20">
                  <span className="flex items-center justify-between gap-3 font-semibold text-white/90 group-hover:text-white">
                    {g.title} <ArrowUpRight className="w-4 h-4 text-[#6EE7B7] shrink-0" />
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      </article>

      <div id="faq" className="scroll-mt-24">
        <FaqSection faqs={guide.faqs} />
      </div>
    </>
  );
}
