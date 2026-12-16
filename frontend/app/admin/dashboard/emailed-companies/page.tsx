'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import Emailed from '../find-companies/Emailed';

/** Emailed companies: how many emails went out, and who opened, clicked and replied. */
export default function EmailedCompaniesPage() {
  const [filter, setFilter] = useState<string | null>(null);

  useEffect(() => {
    setFilter(new URLSearchParams(window.location.search).get('filter') || 'all');
  }, []);

  return (
    <div className="max-w-[1550px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8 text-[#f6f4ee]">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h1 className="text-xl font-medium">Emailed companies</h1>
          <p className="text-sm text-[#b3ae9f]">Every email that was sent, and who opened, clicked and replied. A company stays here for good and is never emailed a first time again.</p>
        </div>
        <Link href="/admin/dashboard/find-companies" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#8fd18c] hover:underline">
          <ArrowLeft className="w-4 h-4" /> Find companies
        </Link>
      </div>
      {filter && <Emailed startFilter={filter} />}
    </div>
  );
}
