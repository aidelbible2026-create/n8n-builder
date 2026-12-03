import { useState } from 'react';
import { useNames, useStore } from '../state/store';
import { engine } from '../state/engine';
import { AGENT_IDS, type AgentId } from '../../shared/types';
import { AGENTS } from '../../shared/agents';
import { setCamera } from './OfficeView';
import { notify } from './TopBar';

/**
 * 대표 지시 창 — the always-visible line where the 대표 types what they want done.
 *
 *  · a LIVE run is in progress → the text is sent at once as an 추가 지시 (real, `/api/runs/:id/directive`)
 *  · nothing is running and LIVE is available → a new LIVE run starts — after one explicit confirmation,
 *    because it calls the real Claude API (cost)
 *  · LIVE is not available (no key / member / offline) → only the labelled DEMO walk-through can run,
 *    and the line says so. Nothing here pretends to be real work.
 */
export function CommandDock() {
  useNames();
  const run = useStore((s) => s.run);
  const live = useStore((s) => s.liveAvailable);
  const online = useStore((s) => s.serverOnline);
  const mock = useStore((s) => s.endpointIsMock);
  const member = useStore((s) => s.user?.role === 'member');
  const [text, setText] = useState('');
  const [to, setTo] = useState<AgentId | 'ALL'>('ALL');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeLive = !!run && run.mode === 'live' && !['completed', 'failed'].includes(run.status);
  const kind: 'directive' | 'live' | 'demo' = activeLive ? 'directive' : live ? 'live' : 'demo';
  const whyDemo = !online ? '서버 오프라인' : member ? '회원은 LIVE를 시작할 수 없습니다' : '서버에 Claude API 키가 없습니다';
  const chip = kind === 'demo' ? { cls: 'demo', label: 'DEMO 예시', title: `지금은 실제 AI에게 시킬 수 없습니다 (${whyDemo}). 입력한 문장으로 "일반 업무 흐름 예시"만 보여 줍니다 — 실제 작업·AI 출력 아님, 비용 0원.` }
    : mock ? { cls: 'mock', label: '모의 서버', title: '서버가 모의(테스트) 엔드포인트에 연결되어 있습니다 — 실제 Claude 출력이 아닙니다.' }
      : { cls: 'live', label: 'LIVE 실제 AI', title: '실제 Claude API로 직원들이 일합니다. 사용한 만큼 비용이 발생합니다.' };
  const name = (id: AgentId) => AGENTS[id].name;
  const placeholder = kind === 'directive' ? `진행 중인 업무에 추가 지시 — ${to === 'ALL' ? '전 직원' : name(to)}에게 바로 전달됩니다 (Enter)`
    : kind === 'live' ? '직원들에게 시킬 일을 적으세요 — 예) 다음 주 특강 안내문과 홍보 문구를 만들어 줘 (Enter)'
      : `시킬 일을 적으면 DEMO 예시로 보여 줍니다 — 실제 AI 작업은 아직 꺼져 있습니다 (${whyDemo})`;

  const withTarget = (t: string) => (to === 'ALL' ? t : `${t}\n\n[대표 지정] 이 업무는 ${name(to)}(${AGENTS[to].titleKo})이(가) 중심이 되어 수행하도록 배정해 주세요.`);
  const watch = () => { useStore.getState().set({ tab: 'monitor' }); if (useStore.getState().autoCamera) setCamera('cinematic'); };

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    if (kind !== 'directive' && t.length < 5) { notify('시킬 일을 5자 이상 적어 주세요.'); return; }
    if (kind === 'live') { setConfirm(t); return; } // real API → one explicit confirmation first
    setBusy(true);
    try {
      if (kind === 'directive') {
        await engine.directive(to === 'ALL' ? null : to, t);
        notify(`${to === 'ALL' ? '전 직원' : name(to)}에게 전달했습니다 — 다음 작업 단계부터 반영됩니다.`);
      } else {
        engine.startDemo('D', t);
        watch();
        notify('DEMO 예시로 시작했습니다 — 실제 AI 작업이 아닙니다.');
      }
      setText('');
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };

  const startLive = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      await engine.startLive(withTarget(confirm), confirm.slice(0, 60), 'D');
      setText(''); setConfirm(null);
      watch();
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };

  if (confirm) {
    return (
      <div className="cmd-dock confirm" role="group" aria-label="LIVE 시작 확인">
        <span className={`cmd-chip ${chip.cls}`}>{chip.label}</span>
        <span className="cmd-confirm-text" title={confirm}>
          <b>{mock ? '모의 서버로' : '실제 Claude API로'} 새 업무를 시작할까요?</b> {mock ? '' : '비용이 발생합니다(예산 상한 안에서 실행). '}
          「{confirm.length > 70 ? confirm.slice(0, 70) + '…' : confirm}」{to !== 'ALL' ? ` · 담당 지정 ${name(to)}` : ''}
        </span>
        <button className="primary" disabled={busy} onClick={startLive}>▶ 시작</button>
        <button disabled={busy} onClick={() => setConfirm(null)}>취소</button>
      </div>
    );
  }
  return (
    <form className="cmd-dock" aria-label="대표 지시 창" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <span className={`cmd-chip ${chip.cls}`} title={chip.title}>{chip.label}</span>
      <select value={to} onChange={(e) => setTo(e.target.value as AgentId | 'ALL')} disabled={kind === 'demo'} aria-label="받는 직원"
        title={kind === 'demo' ? 'DEMO는 정해진 예시 흐름이라 담당 지정이 반영되지 않습니다' : kind === 'directive' ? '추가 지시를 받을 직원' : '특정 직원을 고르면 그 직원 중심으로 배정하도록 지시문에 덧붙입니다'}>
        <option value="ALL">{kind === 'directive' ? '전 직원' : `${name('ATLAS')} 총괄 (알아서 배분)`}</option>
        {AGENT_IDS.filter((id) => kind === 'directive' || id !== 'ATLAS').map((id) => <option key={id} value={id}>{name(id)} · {AGENTS[id].titleKo}</option>)}
      </select>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label="대표 지시 입력" maxLength={2000} />
      <button className="primary" type="submit" disabled={busy || !text.trim()}>{kind === 'directive' ? '지시 보내기' : kind === 'live' ? '▶ 시키기' : '▶ DEMO 예시'}</button>
    </form>
  );
}
