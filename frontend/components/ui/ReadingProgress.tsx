'use client';

import { useEffect, useRef } from 'react';

// Thin bar across the top of the page showing how far the reader has scrolled.
export default function ReadingProgress() {
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const progress = max > 0 ? Math.min(window.scrollY / max, 1) : 0;
      if (bar.current) bar.current.style.transform = `scaleX(${progress})`;
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div aria-hidden className="fixed top-0 left-0 right-0 h-[3px] z-[70] pointer-events-none">
      <div ref={bar} className="h-full origin-left bg-gradient-to-r from-[#6EE7B7] to-[#3B82F6]" style={{ transform: 'scaleX(0)' }} />
    </div>
  );
}
