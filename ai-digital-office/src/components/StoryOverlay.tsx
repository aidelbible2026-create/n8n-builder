import { useEffect } from 'react';
import { useStore } from '../state/store';
import { HOMO_ARCHITECTUS, SDAIL } from '../../shared/education';

/** HOMO ARCHITECTUS intro / outro screens for lecture demos. */
export function StoryOverlay() {
  const overlay = useStore((s) => s.overlay);
  const run = useStore((s) => s.run);
  const edu = useStore((s) => s.eduMode);

  // outro after a completed run (education mode)
  useEffect(() => {
    if (!edu || run?.status !== 'completed') return;
    const t = setTimeout(() => useStore.getState().set({ overlay: 'outro' }), 5000);
    return () => clearTimeout(t);
  }, [run?.status, run?.id, edu]);

  if (!overlay) return null;
  const close = () => useStore.getState().set({ overlay: null });
  return (
    <div className="story" onClick={close} role="dialog" aria-label={overlay === 'intro' ? '인트로' : '아웃트로'}>
      <div className="story-inner" onClick={(e) => e.stopPropagation()}>
        <div className="story-kicker">{overlay === 'intro' ? 'AI DIGITAL OFFICE — THE FUTURE OF WORK' : '오늘의 업무를 마치며'}</div>
        {overlay === 'intro' ? (
          <>
            <h1>미래의 회사, AI 직원과 함께 일하다</h1>
            <p className="story-quote">{HOMO_ARCHITECTUS.quote1}</p>
            <div className="story-sdail">
              {(Object.keys(SDAIL) as (keyof typeof SDAIL)[]).map((k) => <div key={k}><b>{k}</b><span>{SDAIL[k].name}</span><small>{SDAIL[k].desc}</small></div>)}
            </div>
            <p className="story-sub">대표(여러분)가 목표를 주면, 6명의 AI 직원이 계획·분담·도구 사용·검증을 거쳐 결과물을 만들고, 최종 결정은 대표가 내립니다.</p>
          </>
        ) : (
          <>
            <h1>{HOMO_ARCHITECTUS.title}</h1>
            <p className="story-quote">{HOMO_ARCHITECTUS.quote2}</p>
            <p className="story-sub">{HOMO_ARCHITECTUS.desc}</p>
            <p className="story-quote small">{HOMO_ARCHITECTUS.quote1}</p>
          </>
        )}
        <button className="primary" onClick={close}>{overlay === 'intro' ? '사무실 입장' : '닫기'}</button>
      </div>
    </div>
  );
}
