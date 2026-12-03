import type { AgentId, OfficeEvent } from './types';
import { AGENT_IDS } from './types';
import { AGENTS } from './agents';

/**
 * Short speech-bubble lines for a work event: who says what to whom.
 *
 * These are ON-SCREEN PHRASES ONLY. The work content inside them (task title, review issue,
 * directive text, approval title) is copied from the real event; the polite wrapper around it
 * ("…맡아 주세요", "네, 바로 시작하겠습니다") is a fixed template. Nothing here is model output and
 * nothing here creates work — the director shows a line only after the event that caused it.
 * Meeting statements are different: they come from AGENT_MESSAGE events and are shown verbatim.
 */
export type Talker = AgentId | 'CEO';
export interface DialogueLine {
  speaker: Talker;
  to: Talker | null;
  text: string;
  /** seconds after the conversation starts (lines of one conversation never overlap) */
  at: number;
  /** how long the bubble stays */
  seconds: number;
}

const isAgent = (x: unknown): x is AgentId => AGENT_IDS.includes(x as AgentId);
const callName = (id: Talker) => (id === 'CEO' ? '대표님' : `${AGENTS[id].name}님`);

/** keep a task title short enough for a bubble */
export function shortTitle(raw: unknown, max = 30): string {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  const chars = [...s];
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : s;
}

/** the task title an event is about: explicit data first, then the quoted part of the sentence */
export function titleOf(e: OfficeEvent, sentenceFallback = false): string {
  const d = e.data ?? {};
  if (typeof d.task_title === 'string' && d.task_title) return d.task_title;
  const quoted = /["“「]([^"”」]+)["”」]/.exec(e.current_action ?? '');
  if (quoted) return quoted[1];
  if (!sentenceFallback) return '';
  return (e.current_action ?? '').replace(/^(대표 지시 수신|완료|수정 완료|수정 반영)\s*:\s*/, '').replace(/\s*\(v\d+\)\s*$/, '');
}

/** what each employee says when a task is handed to them */
const ACCEPT: Record<AgentId, string> = {
  ATLAS: '네, 바로 진행하겠습니다.',
  LUMI: '네, 자료부터 조사하겠습니다.',
  NOAH: '네, 문서로 정리하겠습니다.',
  CODE: '네, 바로 개발 시작하겠습니다.',
  PIXEL: '네, 콘텐츠로 만들어 보겠습니다.',
  CHECK: '네, 꼼꼼히 검증하겠습니다.',
};

const line = (speaker: Talker, to: Talker | null, text: string, at: number, seconds: number): DialogueLine => ({ speaker, to, text, at, seconds });
/** a request and its answer, one after the other */
function exchange(a: Talker, b: Talker, ask: string, answer: string): DialogueLine[] {
  const first = Math.min(5, 2.6 + [...ask].length * 0.045);
  return [line(a, b, ask, 0, first), line(b, a, answer, first + 0.2, 2.6)];
}

export function dialogueFor(e: OfficeEvent): DialogueLine[] {
  const actor = isAgent(e.agent_id) ? e.agent_id : null;
  const target = isAgent(e.target_agents?.[0]) ? (e.target_agents![0] as AgentId) : null;
  const title = shortTitle(titleOf(e, e.event_type === 'TASK_RECEIVED' || e.event_type === 'SUBTASK_COMPLETED'));
  const quoted = title ? `「${title}」` : '이 업무';
  switch (e.event_type) {
    case 'TASK_RECEIVED':
      return exchange('CEO', 'ATLAS', `${callName('ATLAS')}, ${quoted} 진행해 주세요.`, '네, 대표님. 계획부터 세우겠습니다.');
    case 'TASK_ASSIGNED':
      if (!actor || !target || actor === target) return [];
      return exchange(actor, target, `${callName(target)}, ${quoted} 맡아 주세요.`, ACCEPT[target]);
    case 'COLLABORATION_REQUESTED':
      if (!actor || !target || actor === target) return [];
      return exchange(actor, target, `${callName(target)}, ${title ? `${quoted} ` : ''}결과물 받아서 이어서 작업할게요.`, '네, 결과물 공유해 두었습니다.');
    case 'REVISION_REQUESTED': {
      if (!target) return [];
      const issue = shortTitle(e.data?.issue ?? e.current_action, 60);
      return exchange('CHECK', target, `${callName(target)}, 수정 부탁드려요: ${issue}`, '네, 바로 수정하겠습니다.');
    }
    case 'SUBTASK_COMPLETED':
      return actor && title ? [line(actor, null, `${quoted} 완료했습니다.`, 0, 3)] : [];
    case 'APPROVAL_REQUIRED': {
      const who = actor ?? 'ATLAS';
      const what = shortTitle(e.data?.title ?? '');
      return [line(who, 'CEO', `대표님, ${what ? `「${what}」 ` : ''}승인 부탁드립니다.`, 0, 5)];
    }
    case 'APPROVAL_RESOLVED': {
      const comment = shortTitle(e.data?.comment ?? '', 50);
      return e.data?.approved
        ? exchange('CEO', 'ATLAS', '승인합니다.', '승인 감사합니다.')
        : exchange('CEO', 'ATLAS', comment ? `반려합니다: ${comment}` : '반려합니다.', '반려 의견 반영하겠습니다.');
    }
    case 'CEO_DIRECTIVE': {
      const text = shortTitle(e.data?.text ?? '', 60);
      if (!target) return text ? [line('CEO', null, `추가 지시: ${text}`, 0, 4)] : [];
      return text
        ? exchange('CEO', target, `${callName(target)}, 추가 지시입니다: ${text}`, '네, 대표님. 추가 지시 확인했습니다.')
        : [line(target, 'CEO', '대표님 추가 지시 확인했습니다.', 0, 3)];
    }
    default:
      return [];
  }
}
