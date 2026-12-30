import { ImageResponse } from 'next/og';

export const alt = 'Royal Racing';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#FAFAF7',
          color: '#0D3323',
          padding: '72px 84px',
          borderTop: '14px solid #14553A',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '20px',
            fontSize: '34px',
            fontWeight: 700,
            color: '#14553A',
          }}
        >
          <div
            style={{
              width: '44px',
              height: '28px',
              borderRadius: '14px',
              border: '4px solid #14553A',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              paddingRight: '8px',
            }}
          >
            <div style={{ width: '4px', height: '14px', backgroundColor: '#9E1B1E' }} />
          </div>
          <span>Royal Racing</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={{ fontSize: '76px', fontWeight: 700, lineHeight: 1.05, color: '#0D3323' }}>
            US &amp; Japan Race Days
          </div>
          <div style={{ fontSize: '32px', lineHeight: 1.35, color: '#3F5249', maxWidth: '880px' }}>
            Trackside seating, QR tickets, and racecourse histories across three languages.
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTop: '2px solid #D8DED8',
            paddingTop: '24px',
            fontSize: '24px',
            color: '#3F5249',
          }}
        >
          <span>Portfolio demo · Test mode only</span>
          <span style={{ color: '#9E1B1E', fontWeight: 700 }}>EN · JA · VI</span>
        </div>
      </div>
    ),
    { ...size },
  );
}
