import { useEffect, useState } from 'react';
import { useStore, type Tab } from '../state/store';
import { modeInfo } from '../ui';

export const TABS: { id: Tab; label: string }[] = [
  { id: 'monitor', label: '실시간 관제' }, { id: 'command', label: '업무 지시' }, { id: 'studio', label: '실무 스튜디오' }, { id: 'projects', label: '프로젝트 관리' },
  { id: 'staff', label: '직원 관리' }, { id: 'meeting', label: '회의실' }, { id: 'knowledge', label: '지식베이스' },
  { id: 'tools', label: '도구 연동' }, { id: 'skills', label: '스킬 관리' }, { id: 'artifacts', label: '결과물 보관함' },
  { id: 'costs', label: '비용 관리' }, { id: 'lecture', label: '강의 시연' }, { id: 'settings', label: '환경설정' },
];

export const notify = (msg: string) => useStore.getState().set({ toast: msg });

export function TopBar() {
  const tab = useStore((s) => s.tab);
  const run = useStore((s) => s.run);
  const online = useStore((s) => s.serverOnline);
  const live = useStore((s) => s.liveAvailable);
  const pending = useStore((s) => s.approvals.filter((a) => a.status === 'pending').length);
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  const mock = useStore((s) => s.endpointIsMock);
  const user = useStore((s) => s.user);
  const logout = async () => { try { await fetch('/api/auth/logout', { method: 'POST' }); } finally { location.reload(); } };
  const mode = run ? modeInfo(run.mode, mock) : null;
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-title">AI DIGITAL OFFICE</div>
        <div className="brand-sub">THE FUTURE OF WORK · 미래의 회사, AI 직원과 함께 일하다</div>
      </div>
      <nav className="tabs" aria-label="주 메뉴">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => useStore.getState().set({ tab: t.id })}>
            {t.label}{t.id === 'monitor' && pending > 0 && <span className="badge-dot">{pending}</span>}
          </button>
        ))}
      </nav>
      <div className="topbar-right">
        <a className="manual-link" href="manual.html" target="_blank" rel="noopener" title="누구나 쉽게 보는 사용 설명서를 새 창으로 엽니다">📖 설명서</a>
        {mode ? <span className={`mode-badge ${mode.cls}`} title={mode.desc}>{mode.label}</span> : <span className="mode-badge mode-none">대기 중</span>}
        <span className={`conn ${online ? 'on' : 'off'}`} title={online ? '백엔드 서버 연결됨' : '백엔드 서버 오프라인 — DEMO 모드만 사용 가능'}>
          {online ? '● 서버' : '○ 서버 오프라인'}{online && (live ? (mock ? ' · LIVE(모의 서버)' : ' · LIVE 가능') : user?.role === 'member' ? ' · 회원 (보기·DEMO)' : ' · API 키 없음')}
        </span>
        {user && <span className="user-chip" title={user.role === 'admin' ? '대표(관리자)로 로그인했습니다' : '회원으로 로그인했습니다. 보기와 DEMO·REPLAY 시연을 할 수 있습니다.'}>{user.role === 'admin' ? '👑 대표' : `👤 ${user.name}`}<button onClick={logout}>로그아웃</button></span>}
        <span className="clock">{now.toLocaleTimeString('ko-KR', { hour12: false })}</span>
      </div>
    </header>
  );
}
