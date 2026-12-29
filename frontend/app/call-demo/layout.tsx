import type { Metadata } from 'next';

// A prospect's private demo page: never in search results.
export const metadata: Metadata = {
  title: 'Your AI phone agent demo | Greatodeal',
  robots: { index: false, follow: false },
};

export default function CallDemoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
