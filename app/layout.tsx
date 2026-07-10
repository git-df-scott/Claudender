import type { Metadata } from 'next';
import { Fraunces } from 'next/font/google';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';

const fraunces = Fraunces({
  subsets: ['latin'],
  axes: ['opsz', 'SOFT'],
  variable: '--font-display',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL('https://claudender.vercel.app'),
  title: 'Claudender — a precise memory for dates',
  description:
    'An MCP server that gives Claude a persistent, structured memory for date-bound facts, with boundary-day arithmetic computed in code instead of guessed in context.',
  openGraph: {
    title: 'Claudender — a precise memory for dates',
    description:
      'Claude keeps ending your trips early. Claudender fixes the boundary-day math with real code.',
    type: 'website',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
