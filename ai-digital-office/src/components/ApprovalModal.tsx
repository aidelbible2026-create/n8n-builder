import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { api, engine } from '../state/engine';
import { Markdown } from './markdown';
import { notify } from './TopBar';
import { withAgentNames } from '../../shared/agents';
import type { ApprovalKind } from '../../shared/types';

const KIND_KO: Record<ApprovalKind, string> = {
  final_report: '최종 결과물 승인', budget: '예산 초과 승인', external_action: '외부 작업 실행 승인',
  studio_start: '실무 스튜디오 · 1차 승인 (승인 전에는 아무것도 실행하지 않음)',
  studio_action: '실무 스튜디오 · 2차 승인 (비용·외부 작업)',
  studio_input: '실무 스튜디오 · 대표가 직접 하는 단계',
};

interface CopyItem { label: string; text: string }

async function copyText(label: string, text: string) {
  try { await navigator.clipboard.writeText(text); notify(`${label} 복사했습니다.`); }
  catch { notify(`복사하지 못했습니다. 아래 안내문에서 ${label} 부분을 직접 선택해 복사하세요.`); }
}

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
  useEffect(() => { setComment(''); }, [pending?.id]);

  if (!pending) return null;
  if (minimized === pending.id) {
    return <button className="approval-pill" onClick={() => setMin(null)}>🛎 대표 승인 대기 — {pending.title} (열기)</button>;
  }
  const studio = pending.kind.startsWith('studio_');
  const revisable = pending.kind === 'studio_action' && !!ev?.data?.revisable;
  const input = pending.kind === 'studio_input' ? (ev?.data?.input as { label: string; placeholder: string } | undefined) : undefined;
  const copies = (ev?.data?.copy as CopyItem[] | undefined) ?? [];
  const open = ev?.data?.open as { label: string; url: string } | undefined;

  const send = async (approved: boolean, text: string, done: string) => {
    setBusy(true);
    try {
      await engine.approve(pending.id, approved, text);
      setComment('');
      notify(done);
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };
  const decide = (approved: boolean) => {
    if (!approved && !comment.trim()) { notify(withAgentNames('수정 요청 사유를 입력하세요. ATLAS가 이를 반영합니다.')); return; }
    void send(approved, comment.trim(), approved ? '승인했습니다.' : '수정 요청(반려)을 전달했습니다.');
  };
  const revise = () => {
    if (!comment.trim()) { notify('고칠 점을 아래 칸에 적어 주세요.'); return; }
    void send(false, comment.trim(), '수정 요청을 전달했습니다. 고친 뒤 다시 승인을 요청합니다.');
  };
  const submitInput = () => {
    if (!/https:\/\/\S+/.test(comment)) { notify('곡 링크(https://…)를 붙여 넣어 주세요.'); return; }
    void send(true, comment.trim(), '링크를 제출했습니다.');
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="대표 승인">
      <div className={`modal ${studio ? 'modal-studio' : ''}`}>
        <div className="modal-head">
          <div>
            <div className="modal-kind">{KIND_KO[pending.kind]} · {run!.mode === 'demo' ? 'DEMO 시뮬레이션' : mock ? 'LIVE · 모의 엔드포인트(실제 AI 아님)' : 'LIVE'}</div>
            <h2>{pending.title}</h2>
          </div>
          <button className="ghost" onClick={() => setMin(pending.id)}>사무실 보기 (나중에 결정)</button>
        </div>
        {!studio && pending.detail && <p className="modal-detail">{pending.detail}</p>}
        <div className="modal-body">
          {studio && pending.detail && <div className="studio-detail"><Markdown text={withAgentNames(pending.detail)} /></div>}
          {copies.length > 0 && (
            <div className="copy-row" aria-label="Suno에 붙여 넣을 값 복사">
              {copies.filter((c) => c.text).map((c) => <button key={c.label} onClick={() => copyText(c.label, c.text)}>📋 {c.label} 복사</button>)}
              {open && <a className="open-link" href={open.url} target="_blank" rel="noreferrer noopener">↗ {open.label}</a>}
            </div>
          )}
          {content ? <Markdown text={content} /> : !studio && <p className="note">{ref ? '결과물을 불러오는 중…' : '첨부 결과물 없음 — 위 설명을 확인하세요.'}</p>}
        </div>
        {pending.kind === 'studio_start' && (
          <div className="modal-foot">
            <div className="btn-row">
              <button className="danger" disabled={busy} onClick={() => send(false, '', '취소했습니다. 아무것도 실행하지 않았습니다.')}>취소 (아무것도 실행 안 함)</button>
              <button className="primary" disabled={busy} onClick={() => send(true, '', '승인했습니다. 작업을 시작합니다.')}>승인 — 작업 시작</button>
            </div>
            <p className="note small">이 창에서 [승인]을 누르기 전에는 AI 호출도, 크레딧 사용도, 외부 작업도 일어나지 않습니다.</p>
          </div>
        )}
        {pending.kind === 'studio_action' && (
          <div className="modal-foot">
            {revisable && <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="고치고 싶은 점 (예: 더 밝은 낮 분위기로, 사람은 빼고) — 적은 뒤 [수정 요청]" />}
            <div className="btn-row">
              <button className="danger" disabled={busy} onClick={() => send(false, '', '취소했습니다. 이 단계는 실행하지 않았습니다.')}>취소 (이 단계 실행 안 함)</button>
              {revisable && <button disabled={busy} onClick={revise}>수정 요청 (1회)</button>}
              <button className="primary" disabled={busy} onClick={() => send(true, '', '승인했습니다. 실행합니다.')}>승인 — 실행</button>
            </div>
            <p className="note small">승인하면 위에 적힌 비용·외부 작업이 실제로 일어납니다. 실패해도 자동으로 다시 실행하지 않습니다.</p>
          </div>
        )}
        {pending.kind === 'studio_input' && (
          <div className="modal-foot">
            <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={input?.placeholder ?? 'https://…'} aria-label={input?.label ?? '링크'} />
            <div className="btn-row">
              <button className="danger" disabled={busy} onClick={() => send(false, '', '곡 없이 마칩니다. 가사와 프롬프트는 보관함에 있습니다.')}>곡 없이 마치기</button>
              <button className="primary" disabled={busy} onClick={submitInput}>링크 제출</button>
            </div>
            <p className="note small">Suno에서 곡을 만드는 동안 [사무실 보기]로 창을 접어 둘 수 있습니다. 이 화면을 닫지만 않으면 됩니다.</p>
          </div>
        )}
        {!studio && (
          <div className="modal-foot">
            <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={withAgentNames('수정 요청 사유 또는 승인 메모 (반려 시 필수 — ATLAS가 1회 재통합)')} />
            <div className="btn-row">
              <button className="danger" disabled={busy} onClick={() => decide(false)}>수정 요청 / 반려</button>
              <button className="primary" disabled={busy} onClick={() => decide(true)}>승인</button>
            </div>
            <p className="note small">AI는 제안하고, 사람이 결정합니다. 외부 발송·게시·결제 등은 승인 없이 실행되지 않습니다.</p>
          </div>
        )}
      </div>
    </div>
  );
}
