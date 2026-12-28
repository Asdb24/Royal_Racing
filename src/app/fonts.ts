import { Familjen_Grotesk, Zen_Kaku_Gothic_New } from 'next/font/google';

export const familjenGrotesk = Familjen_Grotesk({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-familjen-grotesk',
});

export const zenKakuGothicNew = Zen_Kaku_Gothic_New({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  preload: false,
  variable: '--font-zen-kaku-gothic-new',
});
