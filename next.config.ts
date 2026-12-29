import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { buildSecurityHeaders } from './src/security/headers';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  skipTrailingSlashRedirect: true,
  experimental: {
    serverActions: {
      bodySizeLimit: '6mb',
    },
  },
  serverExternalPackages: ['pdfkit', 'fontkit', 'unicode-properties'],
  // Invoices read these fonts by path at run time, so the bundler cannot see them.
  outputFileTracingIncludes: {
    '/**': [
      './node_modules/@expo-google-fonts/noto-sans-jp/{400Regular,700Bold}/*.ttf',
      './node_modules/pdfkit/js/pdfkit.js',
    ],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: buildSecurityHeaders({
          isDev: process.env.NODE_ENV === 'development',
          isHttps: false,
        }),
      },
    ];
  },
};

const withNextIntl = createNextIntlPlugin();

export default withNextIntl(nextConfig);
