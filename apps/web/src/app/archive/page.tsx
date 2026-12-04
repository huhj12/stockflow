import { notFound } from 'next/navigation';
import { ArchiveDashboard } from '../../features/archive/archive-dashboard';
import { archiveBaseUrl } from '../../features/archive/server';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'StockFlow | 개인용 저장 일봉',
  robots: { index: false, follow: false },
};
export default function ArchivePage() {
  if (!archiveBaseUrl()) notFound();
  return <ArchiveDashboard />;
}
