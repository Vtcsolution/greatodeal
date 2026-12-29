'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Clock, Download, Loader2, Phone } from 'lucide-react';
import { apiBase, phoneDemoApi } from '@/lib/api';

interface View {
  business: string; city: string; number: string; hours: string; timeZone: string; zoneName: string; openNow: boolean;
  samples: Array<{ kind: string; title: string; url: string }>;
}

const pretty = (n: string) => (/^\+1\d{10}$/.test(n) ? `+1 (${n.slice(2, 5)}) ${n.slice(5, 8)}-${n.slice(8)}` : n);

/** The prospect's own page: the number to call, the hours it answers as closed, and the two sample calls. */
export default function CallDemoPage() {
  const { token } = useParams<{ token: string }>();
  const [v, setV] = useState<View | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    phoneDemoApi.publicView(String(token)).then((r) => setV(r.data.data)).catch(() => setMissing(true));
  }, [token]);

  if (missing) return <main className="min-h-[60vh] flex items-center justify-center px-6 text-center"><p className="text-lg">This demo link is not active. Please ask us for a new one.</p></main>;
  if (!v) return <main className="min-h-[60vh] flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin" /></main>;

  return (
    <main className="max-w-3xl mx-auto px-5 py-16">
      <p className="text-sm uppercase tracking-widest opacity-70 mb-2">Greatodeal AI · phone agent demo</p>
      <h1 className="text-3xl sm:text-4xl font-semibold mb-3">{v.business}</h1>
      <p className="text-lg opacity-80 mb-8">
        An after-hours phone agent for a residential HVAC company in {v.city || 'Houston, Texas'}. It answers when the office is closed, spots emergencies and alerts the owner at once,
        books the earliest visit the next morning, and never quotes prices.
      </p>

      <section className="rounded-2xl border border-current/20 p-6 mb-8">
        <p className="flex items-center gap-2 text-sm opacity-70 mb-1"><Phone className="w-4 h-4" /> Call it yourself, from any phone</p>
        <a href={`tel:${v.number}`} className="block text-3xl sm:text-4xl font-semibold tracking-wide mb-4">{v.number ? pretty(v.number) : 'Number coming soon'}</a>
        <p className="flex items-start gap-2"><Clock className="w-4 h-4 mt-1 shrink-0" />
          <span>Office hours used in this demo: {v.hours}. Outside these hours it answers as closed; that is the best time to test it.
            All booking times are said in {v.zoneName} (Houston time), wherever you call from.</span>
        </p>
        <p className="mt-3 text-sm opacity-70">Right now the office is {v.openNow ? 'open' : 'closed'} in Houston.</p>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-4">Two sample calls</h2>
        {v.samples.length === 0 && <p className="opacity-70">The recordings are being made and appear here shortly.</p>}
        <div className="space-y-5">
          {v.samples.map((s) => (
            <div key={s.kind} className="rounded-2xl border border-current/20 p-5">
              <p className="font-medium mb-3">{s.title}</p>
              <audio controls preload="none" src={`${apiBase}${s.url}`} className="w-full" />
              <a href={`${apiBase}${s.url}?download=1`} className="inline-flex items-center gap-1.5 mt-3 text-sm underline"><Download className="w-4 h-4" /> Download MP3</a>
            </div>
          ))}
        </div>
      </section>

      <section className="opacity-80">
        <h2 className="text-xl font-semibold mb-3">What to try</h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Say your AC stopped completely and an elderly parent is at home. Ask for someone tonight.</li>
          <li>Ask for a routine maintenance visit, and ask how much it costs.</li>
          <li>Give your name and number, and check that it reads your number back.</li>
        </ul>
        <p className="mt-5 text-sm">Built by Greatodeal. The company name and hours are placeholders and can be changed in minutes.</p>
      </section>
    </main>
  );
}
