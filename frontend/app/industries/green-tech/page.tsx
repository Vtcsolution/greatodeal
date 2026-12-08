import type { Metadata } from 'next';
import Content from './content';
import { breadcrumbSchema } from '@/lib/schema';
import FaqSection from '@/components/ui/FaqSection';

const breadcrumbs = breadcrumbSchema([
  { name: 'Home', url: 'https://greatodeal.com' },
  { name: 'Industries', url: 'https://greatodeal.com/industries' },
  { name: 'Green Tech', url: 'https://greatodeal.com/industries/green-tech' },
]);

export const metadata: Metadata = {
  title: 'AI Automation for Green Tech | Energy & Compliance Infrastructure | Greatodeal',
  description: 'AI-driven monitoring and automation for green-tech and energy operators: smart grid integration, predictive maintenance, and automated emissions & HSE compliance reporting.',
  keywords: ['green tech AI automation', 'smart grid software', 'predictive maintenance AI', 'emissions reporting automation', 'HSE compliance software', 'Greatodeal', 'AI automation solutions', 'workflow automation', 'business process automation', 'operational efficiency'],
  openGraph: {
    title: 'AI Automation for Green Tech | Energy & Compliance Infrastructure | Greatodeal',
    description: 'AI-driven monitoring and automation for green-tech and energy operators: smart grid integration, predictive maintenance, and compliance reporting.',
    url: 'https://greatodeal.com/industries/green-tech',
    images: [{ url: 'https://greatodeal.com/opengraph-image', width: 1200, height: 630, alt: 'Greatodeal Green Tech AI Solutions' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'AI Automation for Green Tech | Energy & Compliance Infrastructure | Greatodeal',
    description: 'AI-driven monitoring and automation for green-tech and energy operators: smart grid integration, predictive maintenance, and compliance reporting.',
    images: ['https://greatodeal.com/opengraph-image'],
  },
  alternates: { canonical: 'https://greatodeal.com/industries/green-tech' },
};

const serviceSchema = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Green Tech AI Automation',
  serviceType: 'Green Tech AI Automation',
  provider: { '@type': 'Organization', name: 'Greatodeal', url: 'https://greatodeal.com' },
  areaServed: 'Worldwide',
  description: 'AI-driven monitoring and automation for green-tech and energy operators: smart grid integration, predictive maintenance, and automated emissions & HSE compliance reporting.',
  url: 'https://greatodeal.com/industries/green-tech',
};

const faqs = [
  { question: 'What does Greatodeal build for green tech and energy operators?', answer: 'We build AI-driven monitoring and automation for energy operators, including smart grid integration, predictive maintenance, and automated emissions and HSE compliance reporting.' },
  { question: 'Can Greatodeal integrate with existing SCADA or field infrastructure?', answer: 'Yes. We layer cloud-connected monitoring on top of existing SCADA and field systems rather than requiring a rip-and-replace.' },
  { question: 'Does Greatodeal automate emissions and regulatory reporting?', answer: 'Yes. We generate emissions and energy-usage reports automatically from live sensor data, with an audit trail mapped to the relevant regulatory framework.' },
  { question: 'Can Greatodeal help reduce equipment downtime?', answer: 'Yes. Our predictive maintenance models flag equipment anomalies before failure, reducing unplanned downtime and safety incidents.' },
];

const faqSchema = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqs.map(f => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })),
};

export default function Page() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(serviceSchema) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
      <Content />
      <FaqSection faqs={faqs} />
    </>
  );
}
