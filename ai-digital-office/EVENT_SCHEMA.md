# EVENT_SCHEMA — 업무 이벤트 규격

> 원칙: **캐릭터가 움직여서 업무가 진행되는 것이 아니라, 실제 업무 이벤트가 발생했기 때문에 캐릭터가 움직인다.**
> 3D 화면(Director)은 이벤트를 받기만 하며, 스스로 업무 이벤트를 만들지 않습니다.

정의 위치: `shared/types.ts` (`OfficeEvent`) · 발행: `server/engine.ts`(LIVE), `shared/demoRunner.ts`(DEMO), `src/state/engine.ts`(REPLAY 재생) · 소비: `src/state/store.ts`(대시보드), `src/office3d/director.ts`(3D 연출)

## 1. 이벤트 한 건의 형태

```jsonc
{
  "event_id": "ev_mb3x9k0a1f3q",          // 고유 ID
  "project_id": "run_mb3x9j…",            // 프로젝트(실행) ID
  "task_id": "S2",                        // 하위 업무 ID. 프로젝트 전체 이벤트면 project_id와 같음
  "agent_id": "NOAH",                     // ATLAS|LUMI|NOAH|CODE|PIXEL|CHECK|CEO|SYSTEM
  "event_type": "DOCUMENT_WRITING",
  "timestamp": "2026-12-03T01:02:03.456Z", // ISO-8601 (UTC)
  "task_status": "in_progress",
  "current_action": "운영 문서 초안 작성", // 화면에 표시하는 한국어 설명 (관찰 가능한 행동만)
  "target_location": "DESK_NOAH",         // 이동 목적지. 없으면 null
  "target_agents": ["LUMI"],              // (선택) 관련 직원: 배정 대상, 회의 참석자, 수정 요청 대상
  "tool_name": null,                      // 도구 호출 이벤트일 때: claude|web_search|artifact_store|json_validator|…
  "result_reference": null,               // 결과물(artifact) ID
  "token_usage": null,                    // 실제 API 응답의 usage (아래 3절). 없으면 null
  "cost": null,                           // USD. 실제 토큰 × 공개 단가. 없으면 null
  "error_message": null,
  "mode": "live",                         // live|demo|replay — 화면 표시의 근거
  "data": { },                            // (선택) 발언 내용, 계획, 판정 등
  "progress": { "done": 1, "total": 4 }   // (선택) 완료된 하위 업무 수 / 전체. 계산 불가면 null
}
```

필수 14개 필드(`event_id` ~ `error_message`)는 모든 이벤트에 항상 존재합니다(값이 없으면 `null`). 자동 테스트 U03·I03이 모든 이벤트에 대해 검사합니다.

## 2. 이벤트 종류와 화면 동작

| event_type | 발행 주체 | 실제로 일어난 일 | 3D 화면 연출 |
|---|---|---|---|
| `TASK_RECEIVED` | ATLAS | 대표의 업무 지시가 백엔드에 접수됨 | ATLAS가 대표실로 걸어가 지시를 듣고 고개를 끄덕임 |
| `PLANNING_STARTED` | ATLAS | 계획 수립용 Claude 호출 시작 | ATLAS가 자리로 돌아가 앉아 타이핑 |
| `PLAN_CREATED` | ATLAS | 계획(JSON)이 검증·저장됨. `data.plan`에 하위 업무 목록 | ATLAS가 메모 작성 |
| `TASK_ASSIGNED` | ATLAS | 하위 업무 1건이 담당자에게 배정됨 (`target_agents[0]`, `data.task_title`) | ATLAS가 담당자 자리로 걸어가 말풍선으로 전달("○○님, 「업무 제목」 맡아 주세요"), 담당자가 대답하고 끄덕임 |
| `RESEARCH_STARTED` | LUMI | 조사 업무 실행 시작 | 자리에 앉아 타이핑(검색) |
| `DOCUMENT_WRITING` | NOAH | 문서 작성 업무 실행 시작 | 자리에 앉아 타이핑 |
| `DEVELOPMENT_STARTED` | CODE | 개발·자동화 설계 실행 시작 | 자리에 앉아 타이핑 |
| `CONTENT_GENERATION_STARTED` | PIXEL | 콘텐츠 기획 실행 시작 | 자리에 앉아 작업 |
| `TOOL_CALL_STARTED` / `TOOL_CALL_FINISHED` | 각 직원 | 도구 1회 호출의 시작/끝. FINISHED에 `token_usage`, `cost`, 오류 | 이름표에 🔧 도구 이름 표시, 도구에 맞는 동작(타이핑/읽기) |
| `COLLABORATION_REQUESTED` | 받는 직원 | 다른 직원의 결과물을 실제 입력으로 전달받음 (`result_reference`) | 받는 직원이 상대 자리로 걸어가 대화 후 복귀 |
| `MEETING_STARTED` | ATLAS | 회의 시작. `target_agents`=참석자, `data.agenda` | 참석자만 회의실로 걸어가 착석, 디스플레이에 안건 |
| `AGENT_MESSAGE` | 발언자 | 에이전트가 실제로 생성한 발언 (`data.text`) | 말풍선·입 움직임, 나머지는 발언자를 바라봄, 디스플레이에 기록 |
| `MEETING_ENDED` | ATLAS | 합의 사항 정리·회의록 저장 (`data.decisions`) | 디스플레이에 결정 사항, 각자 자리로 복귀 |
| `SUBTASK_COMPLETED` | 담당자 | 결과물 저장 완료 (`result_reference`). **진행률이 올라가는 유일한 이벤트** | 끄덕임, 대기 자세 |
| `REVIEW_STARTED` | CHECK | 품질 검증용 Claude 호출 시작 | CHECK가 자리에서 문서를 읽음 |
| `REVISION_REQUESTED` | CHECK | 특정 결과물에 수정 요청 (`data.issue`) | CHECK가 담당자 자리로 걸어가 문제를 설명 |
| `REVIEW_COMPLETED` | CHECK | 품질 검증 보고서 저장 | 자리 복귀 |
| `INTEGRATION_STARTED` | ATLAS | 최종 보고서 통합 호출 시작 | ATLAS 타이핑 |
| `APPROVAL_REQUIRED` | ATLAS | 대표 승인 대기 (`data.kind`: final_report / budget / external_action) | ATLAS가 대표실로 걸어가 보고, 승인 창 표시 |
| `APPROVAL_RESOLVED` | CEO | 대표가 승인 또는 반려 (`data.approved`, `data.comment`) | 승인: 복귀 / 반려: 재작업 |
| `TASK_COMPLETED` | ATLAS | **대표 승인 후에만** 발생. 총비용·토큰 포함 | 완료 표시 |
| `TASK_FAILED` | 해당 직원 | 실패·중단. `error_message`, `data.remedy`(해결 방안) | 오류 표시, ATLAS가 대표실로 보고하러 감 |
| `RUN_PAUSED` / `RUN_RESUMED` | SYSTEM | 일시정지·재개 | 상태 표시 |
| `CEO_DIRECTIVE` | CEO | 대표의 추가 지시·담당자 변경 | 로그 표시 |

업무 이벤트가 없는 직원은 일정 시간 뒤 휴게 공간에서 쉬다가 돌아옵니다. 이것은 **업무 이벤트가 아니며**(상태는 "대기"로 표시), 진행률·로그·비용에 영향을 주지 않습니다.

## 3. token_usage

```jsonc
{ "input_tokens": 1834, "output_tokens": 912, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0,
  "model": "claude-sonnet-5-5",   // 실제 응답한 모델
  "cached_result": false }        // true면 동일 요청 캐시 재사용(API 미호출, 비용 0)
```

- 값은 API 응답의 `usage`를 그대로 옮긴 것입니다. 추정하지 않습니다.
- `cost`는 `server/pricing.ts`의 공개 단가(기준일 표기)로 계산합니다. 단가를 모르는 모델이면 `data.costKnown=false`로 표시하고 0으로 둡니다.
- DEMO 이벤트는 `token_usage`·`cost`가 항상 `null`입니다(가짜 숫자를 만들지 않음).
- 모의 엔드포인트 대상 실행은 `data.endpointIsMock=true`이며 실제 비용 합계에서 제외됩니다.

## 4. 지키는 규칙

1. **허위 이벤트 금지** — LIVE 이벤트는 해당 코드 경로가 실제로 실행될 때만 발행됩니다. 예: 작업 이벤트와 `SUBTASK_COMPLETED` 사이에는 반드시 그 업무의 Claude 호출이 있습니다(테스트 I03).
2. **진행률** = 완료된 하위 업무 수 ÷ 전체. 시간이 지났다고 올라가지 않습니다(테스트 I03·U03).
3. **완료는 승인 뒤에만** — `APPROVAL_RESOLVED(approved=true)` 전에는 `TASK_COMPLETED`가 없습니다.
4. **모드 표시** — 모든 이벤트에 `mode`가 있으며, 화면 상단 띠·배지·승인 창·결과물에 LIVE / DEMO / REPLAY가 표시됩니다.
5. **비공개 추론 비표시** — `current_action`과 `data`에는 계획·도구 호출·발언·결과 같은 관찰 가능한 정보만 담습니다. 모델의 내부 사고 과정은 요청하지도, 저장하지도, 표시하지도 않습니다.
6. **저장** — LIVE 이벤트는 순서 번호와 함께 DB에 저장되며, REPLAY는 이 기록을 그대로 재생합니다(테스트 I05).
7. **말풍선은 이벤트에서만** — 직원 사이의 말풍선(`shared/dialogue.ts`)은 아래 이벤트가 왔을 때만 만들어집니다. 말풍선 속 **업무 제목(`data.task_title`)·수정 요청(`data.issue`)·대표 의견(`data.comment`)·추가 지시(`data.text`)는 이벤트 값 그대로**이고, 그것을 감싸는 인사말("…맡아 주세요", "네, 바로 시작하겠습니다")은 **화면용 정형 문구**입니다(모델 출력이 아님). 회의 발언은 `AGENT_MESSAGE`의 `data.text`를 그대로 보여 줍니다. 도구 호출·계획·대기 이벤트에는 말을 지어내지 않습니다(테스트 U08·B02·B03).
8. **이벤트가 아닌 말풍선은 "잡담" 하나뿐** — 대표 산책(대표 아바타가 할 일이 없을 때 사무실을 돌아다니는 화면 연출) 중의 인사말입니다. `shared/dialogue.ts`의 `STROLL_CHAT`에 적힌 **정형 문구**만 쓰고(직원 이름만 끼워 넣음), 말풍선 머리말에 "· 잡담"이 붙고 노란 점선 테두리로 그려집니다. 이벤트를 만들지 않으므로 로그·DB·REPLAY·비용에 나타나지 않습니다. 종류: `idle`(일 없는 직원과 안부), `working`(일하는 직원에게 한마디 — 직원은 대답하지 않고 계속 일함), `coffee`(커피 권유), `lounge`(휴게 공간 대화), `play`(가위바위보·하이파이브). 업무 이벤트가 오면 잡담은 즉시 끊기고 대표는 걸어서 자리로 돌아갑니다(테스트 U08·B13).

| 이벤트 | 말하는 사람 → 듣는 사람 | 말풍선 |
|---|---|---|
| `TASK_RECEIVED` | 대표 → ATLAS, ATLAS → 대표 | "○○님, 「업무 제목」 진행해 주세요." → "네, 대표님. 계획부터 세우겠습니다." |
| `TASK_ASSIGNED` | 배정자 → 담당자, 담당자 → 배정자 | "○○님, 「업무 제목」 맡아 주세요." → 담당자별 대답 |
| `COLLABORATION_REQUESTED` | 받는 직원 → 결과물 주인, 주인 → 받는 직원 | "○○님, 「결과물 제목」 결과물 받아서 이어서 작업할게요." → "네, 결과물 공유해 두었습니다." |
| `REVISION_REQUESTED` | CHECK → 담당자, 담당자 → CHECK | "○○님, 수정 부탁드려요: (`data.issue`)" → "네, 바로 수정하겠습니다." |
| `SUBTASK_COMPLETED` | 담당자 (혼잣말) | "「업무 제목」 완료했습니다." |
| `APPROVAL_REQUIRED` | 요청자 → 대표 | "대표님, 「승인 제목」 승인 부탁드립니다." |
| `APPROVAL_RESOLVED` | 대표 → ATLAS, ATLAS → 대표 | "승인합니다." / "반려합니다: (`data.comment`)" → 대답 |
| `CEO_DIRECTIVE` | 대표 → 대상 직원, 직원 → 대표 | "○○님, 추가 지시입니다: (`data.text`)" → "네, 대표님. 추가 지시 확인했습니다." |

`data.task_title`이 없는 예전 기록(REPLAY)은 `current_action`의 따옴표 안 제목을 읽습니다.

## 5. 전달 경로

```
LIVE  : server/engine.ts ──emit──▶ DB(events) + SSE /api/stream ──▶ 브라우저 engine.dispatch()
DEMO  : shared/demoRunner.ts (브라우저 안, 서버·API 호출 없음) ──▶ engine.dispatch()
REPLAY: GET /api/runs/:id/events ──(원래 간격으로 재생, 긴 대기는 압축)──▶ engine.dispatch()
                                              engine.dispatch(e) ─┬─▶ store.apply(e)   → 패널·로그·진행률·비용
                                                                  └─▶ director.handle(e) → 캐릭터 작업 큐 → 걷기·앉기·동작
```

## 6. 실무 스튜디오 (`server/studio.ts`)

실무 스튜디오는 **새 이벤트 종류를 만들지 않습니다.** 위의 이벤트를 그대로 쓰므로 3D 연출(`director.ts`)은 바뀌지 않았습니다.

| 쓰는 이벤트 | 실무 스튜디오에서의 뜻 |
|---|---|
| `TASK_RECEIVED` | 요청 접수. 이 뒤 1차 승인 전까지 AI·외부 호출이 없습니다 |
| `APPROVAL_REQUIRED` / `APPROVAL_RESOLVED` | `data.kind` 가 `studio_start`(1차: 시작해도 되는지) · `studio_action`(2차: 크레딧·외부 작업 직전) · `studio_input`(대표가 직접 하는 단계 — Suno 곡 링크 입력) |
| `PLAN_CREATED` · `TASK_ASSIGNED` · `SUBTASK_STARTED` · `SUBTASK_COMPLETED` | 작업 종류별 고정 단계(예: 영상 V1 기획 → V2 규칙 점검 → V3 생성 → V4 기록). 진행률은 여전히 완료된 단계 수로만 계산 |
| `TOOL_CALL_STARTED` / `TOOL_CALL_COMPLETED` | 실제 호출 1건마다 1쌍. `data.tool`: `higgsfield` `chatgpt` `notion` `gsheets` `gmail` `n8n` `rule_check`(규칙 점검 — 서버 안에서만, 토큰 0) |
| `TASK_COMPLETED` | `data.links`(영상·노션·n8n·Suno 주소), `data.notes`(건너뛴 단계·실패한 기록 — 숨기지 않음) |
| `TASK_FAILED` | 취소·상한 초과·외부 오류. 유료 단계는 자동으로 다시 실행하지 않습니다 |

`APPROVAL_REQUIRED.data` 에 더해지는 값: `revisable`(수정 요청 1회 가능 여부), `input`(입력 칸 이름·예시), `copy`(복사 버튼 목록 — Suno 제목·스타일·가사), `open`(여는 링크). 비밀값·계정 정보는 이벤트에 넣지 않습니다.
