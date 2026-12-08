'use client';

import { useEffect } from 'react';

// Fades in every [data-reveal] element as it scrolls into view. Content is fully
// visible in the server HTML (crawlers and no-JS visitors see everything); only
// elements below the fold are hidden after hydration, so nothing flickers.
// Optional data-reveal-delay="120" staggers items in a grid.
export default function ScrollReveal() {
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const fold = window.innerHeight * 0.92;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'))
      .filter(el => el.getBoundingClientRect().top > fold);
    targets.forEach(el => el.classList.add('reveal-hidden'));

    const timers: number[] = [];
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const el = entry.target as HTMLElement;
        const delay = Number(el.dataset.revealDelay || 0);
        el.style.transitionDelay = `${delay}ms`;
        el.classList.remove('reveal-hidden');
        // Clear the delay afterwards so it does not slow down hover transitions.
        timers.push(window.setTimeout(() => { el.style.transitionDelay = ''; }, delay + 800));
        observer.unobserve(el);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });

    targets.forEach(el => observer.observe(el));
    return () => {
      observer.disconnect();
      timers.forEach(t => window.clearTimeout(t));
      targets.forEach(el => { el.classList.remove('reveal-hidden'); el.style.transitionDelay = ''; });
    };
  }, []);

  return null;
}
