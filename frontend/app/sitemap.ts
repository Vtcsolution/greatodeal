import { MetadataRoute } from 'next';
import { servicePages } from '@/lib/servicePages';
import { guides } from '@/lib/guides';

const BASE_URL = 'https://greatodeal.com';

// Date the static and service page content last changed. Search engines ignore
// lastmod when it is always "now", so bump this only when that content is edited.
const CONTENT_UPDATED = new Date('2026-12-08');

const serviceRoutes: MetadataRoute.Sitemap = servicePages.map(p => ({
  url: `${BASE_URL}/services/${p.slug}`,
  lastModified: CONTENT_UPDATED,
  changeFrequency: 'monthly',
  priority: 0.9,
}));

const guideRoutes: MetadataRoute.Sitemap = [
  { url: `${BASE_URL}/guides`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
  ...guides.map(g => ({
    url: `${BASE_URL}/guides/${g.slug}`,
    lastModified: new Date(g.updated),
    changeFrequency: 'monthly' as const,
    priority: 0.8,
  })),
];

const staticRoutes: MetadataRoute.Sitemap = [
  { url: BASE_URL, lastModified: CONTENT_UPDATED, changeFrequency: 'daily', priority: 1.0 },
  { url: `${BASE_URL}/about`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.9 },
  { url: `${BASE_URL}/zia-shafique`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${BASE_URL}/contact`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.9 },
  { url: `${BASE_URL}/services`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.9 },
  { url: `${BASE_URL}/pricing`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.85 },
  { url: `${BASE_URL}/work`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.85 },
  { url: `${BASE_URL}/industries`, lastModified: CONTENT_UPDATED, changeFrequency: 'weekly', priority: 0.9 },
  { url: `${BASE_URL}/industries/government`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.85 },
  { url: `${BASE_URL}/industries/healthcare`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.85 },
  { url: `${BASE_URL}/industries/fintech`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${BASE_URL}/industries/green-tech`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${BASE_URL}/industries/real-estate`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${BASE_URL}/industries/ai-automation`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${BASE_URL}/industries/business`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${BASE_URL}/industries/ecommerce`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
  { url: `${BASE_URL}/blog`, lastModified: CONTENT_UPDATED, changeFrequency: 'daily', priority: 0.9 },
  { url: `${BASE_URL}/privacy-policy`, lastModified: CONTENT_UPDATED, changeFrequency: 'yearly', priority: 0.3 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001';
  let blogRoutes: MetadataRoute.Sitemap = [];
  try {
    const res = await fetch(`${API_BASE}/api/blogs?limit=500`, { next: { revalidate: 3600 } });
    const data = await res.json();
    if (data.success && data.data) {
      blogRoutes = data.data.map((blog: { _id: string; slug?: string; updatedAt: string }) => ({
        url: `${BASE_URL}/blog/${blog.slug || blog._id}`,
        lastModified: new Date(blog.updatedAt),
        changeFrequency: 'weekly' as const,
        priority: 0.7,
      }));
    }
  } catch { /* fallback to static only */ }

  let workRoutes: MetadataRoute.Sitemap = [];
  try {
    const res = await fetch(`${API_BASE}/api/portfolio/public`, { next: { revalidate: 3600 } });
    const data = await res.json();
    if (data.success && data.data?.isVisible && Array.isArray(data.data.projects)) {
      workRoutes = data.data.projects.map((project: { _id: string; updatedAt: string }) => ({
        url: `${BASE_URL}/work/${project._id}`,
        lastModified: new Date(project.updatedAt),
        changeFrequency: 'monthly' as const,
        priority: 0.65,
      }));
    }
  } catch { /* fallback to static only */ }

  return [...staticRoutes, ...serviceRoutes, ...guideRoutes, ...blogRoutes, ...workRoutes];
}
