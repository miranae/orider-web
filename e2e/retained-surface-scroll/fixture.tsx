import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RetainedSurfaceActivity } from '../../src/embedded/RetainedSurfaceActivity';

// 선수 프로필(AthletePage)처럼 효과가 돌 때마다 목록을 비우고 비동기로 다시 읽는 표면.
// 다시 보일 때 효과가 재실행되면 [delay]ms 동안 짧은 자리표시만 남아 문서가 줄어든다.
const params = new URLSearchParams(location.search);
const delay = Number(params.get('delay') ?? '1500');
const rows = Number(params.get('rows') ?? '40');

let hidden = false;
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
// 앱이 백그라운드로 갔다(외부 브라우저 열기) 돌아오는 것을 흉내 낸다.
(window as unknown as { setDocumentHidden: (next: boolean) => void }).setDocumentHidden = (next) => {
  hidden = next;
  document.dispatchEvent(new Event('visibilitychange'));
};

function Surface() {
  const [items, setItems] = useState<number[] | null>(null);
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    setItems(null);
    const timer = window.setTimeout(() => { setItems(Array.from({ length: rows }, (_, i) => i)); setLoads(n => n + 1); }, delay);
    return () => window.clearTimeout(timer);
  }, []);
  return <main data-testid="surface" data-loads={loads}>
    <h1 style={{ height: 200, margin: 0 }}>선수 프로필</h1>
    {items === null
      ? [1, 2, 3].map(i => <div key={i} data-testid="skeleton" style={{ height: 400 }} />)
      : items.map(i => <div key={i} data-testid="row" style={{ height: 100, borderBottom: '1px solid #ccc' }}>활동 {i}</div>)}
  </main>;
}

createRoot(document.getElementById('root')!).render(
  <RetainedSurfaceActivity foreground scrollKey="athlete-profile"><Surface /></RetainedSurfaceActivity>,
);
