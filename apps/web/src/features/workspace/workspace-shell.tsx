'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
export function WorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const archive = pathname.startsWith('/archive');
  const links = [
    { href: '/', label: '시장' },
    ...(archive ? [{ href: '/archive', label: '개인 워크스페이스' }] : []),
    { href: '/watchlist', label: '관심종목' },
    { href: '/portfolio', label: '가상 포트폴리오' },
  ];
  return (
    <>
      <a className="workspace-skip" href="#workspace-content">
        본문 바로가기
      </a>
      <header className="workspace-header">
        <div className="workspace-header-inner">
          <Link className="workspace-brand" href="/" aria-label="StockFlow 홈">
            StockFlow
          </Link>
          <nav aria-label="주요 메뉴">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                prefetch={false}
                aria-label={link.label + ' 메뉴'}
                aria-current={pathname === link.href ? 'page' : undefined}
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <span className="workspace-mode">
            {archive ? '개인용 · 저장 일봉' : '데모 · Mock 시세'}
          </span>
        </div>
      </header>
      <div id="workspace-content" tabIndex={-1}>
        {children}
      </div>
    </>
  );
}
