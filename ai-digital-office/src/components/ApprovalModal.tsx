import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { api, engine } from '../state/engine';
import { Markdown } from './markdown';
import { notify } from './TopBar';
import { withAgentNames } from '../../shared/agents';

const KIND_KO = { final_report: '최종 결과물 승인', budget: '예산 초과 승인', external_action: '외부 작업 실행 승인' } as const;

export function ApprovalModal() {
  const run = useStore((s) => s.run);
  useStore((s) => s.names);
  const mock = useStore((s) => s.endpointIsMock);
  const approvals = useStore((s) => s.approvals);
  const events = useStore((s) => s.events);
  const artifacts = useStore((s) => s.artifacts);
  const [minimized, setMin] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [content, setContent] = useState<string | null>(null);

  const pending = run && run.mode !== 'replay' ? approvals.find((a) => a.status === 'pending' && (a.run_id === run.id)) : undefined;
  const ev = pending ? [...events].reverse().find((e) => e.event_type === 'APPROVAL_REQUIRED' && ((e.data?.approval_id as string) ?? e.event_id) === pending.id) : undefined;
  const ref = ev?.result_reference ?? null;

  useEffect(() => {
    setContent(null);
    if (!ref) return;
    const local = artifacts.find((a) => a.id === ref);
    if (local?.content) { setContent(local.content); return; }
    api<{ content: string }>(`/api/artifacts/${ref}`).then((a) => setContent(a.content)).catch(() => setContent(null));
  }, [ref, artifacts]);

  if (!pending) return null;
  if (minimized === pending.id) {
    return <button className="approval-pill" onClick={() => setMin(null)}>🛎 대표 승인 대기 — {pending.title} (열기)</button>;
  }
  const decide = async (approved: boolean) => {
    if (!approved && !comment.trim()) { notify(withAgentNames('수정 요청 사유를 입력하세요. ATLAS가 이를 반영합니다.')); return; }
    setBusy(true);
    try {
      await engine.approve(pending.id, approved, comment.trim());
      setComment('');
      notify(approved ? '승인했습니다.' : '수정 요청(반려)을 전달했습니다.');
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="대표 승인">
      <div className="modal">
        <div className="modal-head">
          <div>
            <div className="modal-kind">{KIND_KO[pending.kind]} · {run!.mode === 'demo' ? 'DEMO 시뮬레이션' : mock ? 'LIVE · 모의 엔드포인트(실제 AI 아님)' : 'LIVE'}</div>
            <h2>{pending.title}</h2>
          </div>
          <button className="ghost" onClick={() => setMin(pending.id)}>사무실 보기 (나중에 결정)</button>
        </div>
        {pending.detail && <p className="modal-detail">{pending.detail}</p>}
        <div className="modal-body">
          {content ? <Markdown text={content} /> : <p className="note">{ref ? '결과물을 불러오는 중…' : '첨부 결과물 없음 — 위 설명을 확인하세요.'}</p>}
        </div>
        <div className="modal-foot">
          <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={withAgentNames('수정 요청 사유 또는 승인 메모 (반려 시 필수 — ATLAS가 1회 재통합)')} />
          <div className="btn-row">
            <button className="danger" disabled={busy} onClick={() => decide(false)}>수정 요청 / 반려</button>
            <button className="primary" disabled={busy} onClick={() => decide(true)}>승인</button>
          </div>
          <p className="note small">AI는 제안하고, 사람이 결정합니다. 외부 발송·게시·결제 등은 승인 없이 실행되지 않습니다.</p>
        </div>
      </div>
    </div>
  );
}
