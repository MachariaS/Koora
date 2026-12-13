import { ImageResponse } from 'next/og';

export const alt = 'Koora — People analytics for HR teams';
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
          justifyContent: 'center',
          padding: '80px',
          background: '#0a0a0a',
          color: '#fafafa',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ fontSize: 96, fontWeight: 700, letterSpacing: -2 }}>Koora</div>
        <div style={{ fontSize: 44, marginTop: 24, color: '#a3a3a3', maxWidth: 900 }}>
          People analytics for HR teams and leadership
        </div>
        <div style={{ fontSize: 28, marginTop: 48, color: '#10b981' }}>koorahr.me</div>
      </div>
    ),
    size,
  );
}
