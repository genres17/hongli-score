import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '上国红利投资打分',
  description: '510720 国泰上证国有企业红利ETF 量化打分看板',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
