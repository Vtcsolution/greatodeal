import { ImageResponse } from 'next/og';

// 1200x630 share card used as the Open Graph / Twitter image across the site.
// Social platforms and search previews need a wide image; the logo file alone
// is 253x118 and renders as a tiny or cropped thumbnail.
export const runtime = 'edge';
export const alt = 'Greatodeal: AI Agent Development & Custom Software Company';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px 80px',
          background: 'linear-gradient(135deg, #090909 0%, #0d1512 60%, #10231c 100%)',
          color: '#ffffff',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 40, fontWeight: 700, letterSpacing: -1 }}>
          <div style={{ width: 18, height: 18, borderRadius: 9, background: '#6EE7B7', marginRight: 18 }} />
          Greatodeal
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2 }}>AI Agent Development</div>
          <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2, color: '#6EE7B7' }}>&amp; Custom Software</div>
          <div style={{ fontSize: 30, color: '#a3a3a3', marginTop: 28 }}>
            AI agents · AI automation · Voice agents · RAG · SaaS · Mobile apps
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 26, color: '#8a8a8a' }}>
          <div>greatodeal.com</div>
          <div>Building since 2020</div>
        </div>
      </div>
    ),
    size,
  );
}
