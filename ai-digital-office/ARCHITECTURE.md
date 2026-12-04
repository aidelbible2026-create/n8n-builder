# ARCHITECTURE — 구조 설명

## 1. 전체 그림

```
┌──────────────────────────── 브라우저 (React 19 + Three.js) ────────────────────────────┐
│  대시보드 UI (src/components)          3D 사무실 (src/office3d)                          │
│   상단 메뉴 13 · 우측 직원 패널          World ─ 렌더링·카메라·조명·이름표                  │
│   하단 미니맵·로그·사용량               Director ─ 이벤트 → 캐릭터 작업 큐                 │
│   승인 창 · 교육 카드 · 인트로           Character ─ 걷기·앉기·동작 (절차적 애니메이션)      │
│            ▲                                   ▲          NavGrid ─ A* 길찾기              │
│            └──────── store(zustand) ◀── engine.dispatch(event) ──┘                        │
│                                    ▲            ▲             ▲                           │
│                          LIVE: SSE │  DEMO: DemoRunner  REPLAY: 저장 이벤트 재생           │
└────────────────────────────────────┼───────────────────────────────────────────────────┘
                                     │ HTTP / SSE (같은 PC, localhost)
┌────────────────────────────────────┼──────── 서버 (Node 22 + Express 5) ────────────────┐
│  index.ts  REST API · SSE 스트림 · 정적 파일(dist)                                        │
│  engine.ts LiveRun: 계획→배정→회의→실행(DAG·병렬)→검증→수정→통합→승인                     │
│  llm.ts    Claude 호출(공식 SDK) · 캐시 · 예산 검사 · 재시도 · 사용량 기록                 │
│  memory.ts / skills.ts / connectors.ts / pricing.ts / db.ts(node:sqlite) / config.ts(.env)│
└────────────────────────────────────┼───────────────────────────────────────────────────┘
                                     ▼
                     Anthropic Messages API (LIVE 모드에서만)      [승인 후] n8n · Notion · Webhook
```

핵심 설계 한 줄: **백엔드가 "실제로 한 일"을 이벤트로 내보내고, 화면은 그 이벤트를 보여 주기만 한다.**

## 2. 세 가지 실행 모드

| | LIVE | DEMO | REPLAY |
|---|---|---|---|
| 이벤트 출처 | 서버 `LiveRun` (실제 Claude 호출) | 브라우저 `DemoRunner` (사전 작성 시나리오) | DB에 저장된 LIVE 이벤트 |
| 인터넷·API 키 | 필요 | 불필요 | 불필요 (서버는 필요) |
| 비용 | 실제 과금 | 0원 | 0원 |
| 결과물 | 실제 AI 생성물 | "DEMO 예시" 표시가 붙은 예시 문서 | 원본 실행의 결과물 |
| 화면 표시 | 붉은 LIVE 띠 | 노란 DEMO 띠 | 보라 REPLAY 띠 + 원본 일시 |
| 속도·단계 실행 | 0.5×~4×(걷기·연출 간격만, AI 호출 시간은 그대로) · 단계 실행 없음 | 0.5×~4×, 단계 실행 | 0.5×~4×, 단계 실행 |

세 모드 모두 같은 `OfficeEvent` 규격(EVENT_SCHEMA.md)과 같은 3D 연출 코드를 사용합니다.

## 3. 백엔드

### 3.1 LiveRun 파이프라인 (`server/engine.ts`)

| 단계 | 내용 | 상한 |
|---|---|---|
| 계획 | ATLAS가 구조화 출력(JSON 스키마)으로 목표·하위 업무·선행 관계·회의 여부 작성 → `sanitizePlan`으로 정규화 | 하위 업무 6 |
| 예산 사전 검사 | 예상 비용이 업무 예산을 넘으면 대표 승인 요청 | — |
| 배정 | 하위 업무마다 `TASK_ASSIGNED` | — |
| 회의 | 계획이 요구할 때만. 참석자가 차례로 실제 발언 → ATLAS가 합의 사항 정리 → 회의록 저장 | 1회 · 1라운드 · 최대 5명 |
| 실행 | 선행 관계(DAG) 순서. 독립 업무는 병렬, 직원 1명은 한 번에 1건. 선행 결과물은 요약해 입력으로 전달 | 동시 3 |
| 검증 | CHECK가 전체 결과물을 한 번에 판정(JSON) | — |
| 수정 | 수정 요청된 결과물만 담당자가 재작성(v2) | 2회 |
| 통합 | ATLAS가 최종 보고서 작성 | — |
| 승인 | 대표 승인 대기. 반려+의견이면 1회 재작성 후 재요청 | 재작성 1회 |

실패 처리: 하위 업무 1건이 실패하면 그 업무에 의존하는 업무만 건너뛰고 나머지는 계속합니다. 전부 실패하거나 계획·통합이 실패하면
`TASK_FAILED`에 원인과 해결 방안을 담아 보고합니다. 성공한 것처럼 꾸미지 않습니다.

### 3.2 Claude 호출 (`server/llm.ts`)

- 공식 SDK `@anthropic-ai/sdk`의 Messages API 사용. 구조화 출력은 `output_config.format`(JSON 스키마), 난이도는 `output_config.effort`.
- 호출 순서: ① 동일 요청 캐시 확인(있으면 API 미호출) → ② 예산 검사(업무/일/월) → ③ 호출 → ④ `response.usage`로 비용 계산·기록.
- 일시 오류(429·5xx·네트워크)는 SDK 자동 재시도 + 자체 재시도. 인증·형식 오류는 재시도하지 않음.
- 모델이 요청을 거절하면 서버 측 대체 모델(`fallbacks: "default"`, 베타)을 사용하도록 요청하며, 엔드포인트가 이 필드를 거부하면 필드를 빼고 계속합니다.
- 웹 검색은 Claude **서버 도구**(Anthropic이 실행)이며 LUMI의 호출에만 붙습니다.

### 3.3 저장 (`server/db.ts`, `data/`)

SQLite 한 파일(`data/office.db`) + 결과물 Markdown 파일(`data/artifacts/<실행ID>/`).

| 테이블 | 내용 |
|---|---|
| `runs` | 실행 목록, 상태, 계획, 총 토큰·비용, 모의 엔드포인트 여부 |
| `events` | 모든 LIVE 이벤트(순서 번호 포함) — REPLAY의 원본 |
| `artifacts` | 결과물 색인(버전) |
| `approvals` | 승인 요청과 결과 |
| `usage` | 호출별 토큰·비용 |
| `cache` | 동일 요청 결과 캐시 |
| `memory` | 장기 메모리 (회사 / 직원 / 대표 선호 / 프로젝트) |
| `skills` | 스킬과 버전 이력 |
| `audit` | 감사 로그 |

### 3.35 실무 스튜디오 (`server/studio.ts` · `server/hub.ts` · `server/n8nFlow.ts` · `shared/studio.ts`)

`StudioRun` 은 `LiveRun` 을 물려받아 같은 이벤트·승인·예산·기록 장치를 쓰고, 파이프라인(`main()`)만 작업 종류별로 바꿉니다.

```
실무 스튜디오 탭 ─ POST /api/studio/runs ─▶ StudioRun
   접수 ─▶ [1차 승인 studio_start] ─▶ 작업 종류별 흐름 ─▶ [2차 승인 studio_action] ─▶ 실제 실행 ─▶ 기록 ─▶ 보고
            (이 전에는 호출 0)                          (크레딧·n8n 저장 직전)
 video    PIXEL 기획(Claude 1회) → CHECK 규칙 점검(토큰 0) → 견적(무료) → 2차 승인 → Higgsfield 생성 1회 → 완성 확인(토큰 0) → NOAH 기록
 case     일반 LIVE 파이프라인(계획→실행→검증→통합→최종 승인) → 최종 승인 뒤 NOAH 기록
 workflow CODE 설계(Claude 1회) 또는 붙여 넣은 JSON(0회) → 정적 점검 → 2차 승인 → n8n 에 꺼진 상태로 저장 → 시험용 사본 실행·삭제 → (오류면 분석 1회 → 다시 승인) → 기록
 music    ChatGPT 초안(허브, 선택) → PIXEL 완성(Claude 1회) → 규칙 점검 → [studio_input: 대표가 Suno 에서 제작·링크 입력] → 기록
```

- **연결 허브**(`server/hub.ts`): n8n 웹훅 워크플로 하나가 대표의 계정(Higgsfield MCP·노션·구글시트·지메일·OpenAI)을 갖고, 앱 서버는 `HUB_URL`·`HUB_SECRET` 만 압니다. `POST HUB_URL`(헤더 `x-hub-secret`) `{ action, … }` → `{ ok, … }`. 동작 8종: `ping` `higgsfield_quote` `higgsfield_generate` `higgsfield_status` `openai_chat` `notion_page` `sheets_append` `gmail_draft`(초안만). 기록 위치는 허브 안에 고정(노션 DB 하나·시트 하나).
- **n8n 직접 호출**(`server/n8nFlow.ts`): 공개 REST API(`N8N_BASE_URL`·`N8N_API_KEY`)로 저장·켜기·끄기·삭제·실행 기록 조회. 저장본은 항상 꺼진 상태. 시험은 트리거를 웹훅으로 바꾼 **사본**으로 하고(안전 모드는 바깥으로 나가는 노드를 끔) 끝나면 사본을 끄고 지웁니다.
- 비용 장치: 1차 승인 전 호출 0 · 붙여 넣은 JSON 은 AI 0회 · 작업당 AI 수정 1회 · 영상 크레딧 상한(`STUDIO_MAX_VIDEO_CREDITS`, 허브에서도 100 으로 한 번 더 제한) · 유료 단계 자동 재시도 없음 · 기존 업무당·일·월 예산.

### 3.4 API 요약

| 경로 | 용도 |
|---|---|
| `GET /api/stream` | SSE 이벤트 스트림 |
| `GET /api/health` | LIVE 가능 여부, 모델, 예산, 제한 |
| `POST /api/runs` · `GET /api/runs[/:id[/events]]` | LIVE 시작 · 기록 조회 |
| `POST /api/runs/:id/control|directive|reassign` | 일시정지·재개·중단 / 추가 지시 / 담당자 변경 |
| `GET /api/approvals` · `POST /api/approvals/:id` | 승인 목록 · 승인/반려 |
| `POST /api/external-actions` | 외부 작업 요청(항상 승인 대기로 생성) |
| `GET /api/artifacts[/:id[/download]]` | 결과물 |
| `GET/POST/PUT/DELETE /api/memory` | 메모리 |
| `GET/POST/DELETE /api/skills`, `/export`, `/import`, `/from-run/:runId` | 스킬 |
| `GET /api/costs` · `/api/connectors` · `/api/audit` | 비용 · 연결 상태 · 감사 로그 |
| `GET /api/studio` · `POST /api/studio/runs` | 실무 스튜디오: 연결 여부·한도(비밀값 없음) · 작업 요청(대표만, 접수만 하고 1차 승인을 기다림) |
| `GET /api/auth/me` · `POST /api/auth/login` · `POST /api/auth/logout` | 온라인 공개 모드(`ADMIN_PASSWORD` 설정 시)의 로그인. 이때 위의 모든 경로는 로그인 쿠키가 필요하고, 회원 역할은 GET만 가능(`/api/audit` 제외) — `server/auth.ts` |

## 4. 프론트엔드

### 4.1 상태와 이벤트 흐름

`src/state/engine.ts`의 `dispatch(event)` 한 곳으로 모든 모드의 이벤트가 들어와 ① `store.apply`(직원 상태·로그·진행률·회의·승인·비용),
② `director.handle`(3D 연출) 순으로 처리됩니다. 화면 구성 요소는 store만 읽습니다.

### 4.2 3D 사무실 (`src/office3d`)

| 파일 | 역할 |
|---|---|
| `layout.ts` | 사무실 좌표의 단일 원본: 벽·문·가구·책상·좌석·방 (28 m × 18 m) |
| `office.ts` / `textures.ts` | 사무실 메시·재질·조명·모니터/회의 디스플레이 (모두 코드 생성) |
| `nav.ts` | 0.2 m 격자 A* + 장애물 0.3 m 여유 + 직선화(string pulling). 벽·가구 본체용 `solid` 격자 별도 |
| `humanoid.ts` | 사람 모델: 임시(PROXY) 생성기 + GLB 로더(Mixamo 본 매핑) — 같은 본 인터페이스 |
| `pose.ts` | 자세 합성: 걷기 주기, 앉기, 타이핑·읽기·쓰기·말하기·듣기·발표·대기·오류, 호흡·깜박임 |
| `character.ts` | 한 사람의 상태 기계: 서기→돌기→걷기→(앉기)→동작. 경로 추종, 동료 회피, 막힘 처리 |
| `director.ts` | 이벤트 → 직원별 작업 큐(어디로 가서, 무엇을 하고, 얼마나 머무는지). 좌석·방문 자리 배정. `debugTrace()`로 어떤 이벤트가 어떤 동작을 만들었는지 추적 |
| `world.ts` | 렌더러·후처리·그림자, 카메라 9종(추적·클로즈업·대표 추적은 벽 뒤에 놓이지 않도록 자리를 고름), 이름표·말풍선(CSS2D), 클릭 선택, 고정 간격 시뮬레이션 |

업무가 아닌 움직임(이벤트를 만들지 않음 — 로그·DB·비용에 나타나지 않음)
- **휴식**: 할 일이 없는 직원은 잠시 뒤 휴게 공간으로 가서 쉬고, 업무가 오면 즉시 돌아옵니다.
- **대표 산책**(`director.ts`의 `tickCeo`): 대표 아바타는 할 일이 없으면 자리에서 일어나 직원 자리·창가·휴게 공간을 걸어서 돌아봅니다. 일 없는 직원과는 인사·가위바위보·커피 타임(휴게 공간까지 같이 걸어감)을 하고, 일하는 직원에게는 한마디만 건넵니다(직원은 계속 일함). 말풍선은 `shared/dialogue.ts`의 `STROLL_CHAT` 정형 문구이며 "잡담"으로 표시됩니다. 지시·보고·승인이 생기면 걸어서 자리로 돌아가고, 승인 대기 중·대표 시점 카메라·일시정지·`🚶 산책` 끔 상태에서는 나가지 않습니다(B13).

화면에서 일 시키기 — **대표 지시 창**(`src/components/CommandDock.tsx`, 실시간 업무 로그 아래에 항상 표시)
- LIVE 실행 중: 적은 내용을 진행 중인 업무에 **추가 지시**로 즉시 전달(`POST /api/runs/:id/directive`, 받는 직원 선택 가능).
- 실행 없음 + LIVE 가능: 확인 줄에서 **[▶ 시작]을 눌러야** 새 LIVE 업무 시작(`POST /api/runs`). 확인 전에는 서버·AI 호출이 없습니다.
- LIVE 불가(API 키 없음·서버 꺼짐): "DEMO 예시"로 표시하고 미리 준비된 DEMO만 시작합니다(실제 AI 작업 아님).

움직임 원칙
- **순간이동 없음**: 위치는 걷기 단계에서만 바뀝니다. 다른 자리에 앉아 있으면 먼저 일어섭니다.
- **미끄러짐 없음**: 발걸음 주기는 실제 이동 거리로 진행됩니다.
- **프레임 속도 독립**: 시뮬레이션은 최대 0.04초 고정 간격으로 나눠 진행하므로 FPS가 낮아도 같은 결과가 나옵니다. 한 프레임에 최대 2.5초 분량까지 따라잡으므로 1 FPS 미만에서도 실제 시간과 어긋나지 않습니다(탭이 숨겨졌던 긴 공백은 재생하지 않음).
- **이벤트가 화면보다 빠를 때**(API 응답이 걷는 시간보다 빠른 경우): 건너뛰거나 순간이동하지 않고 ① 빠른 걸음(1.3배) ② 대화 시간 단축 ③ "책상으로 돌아가기" 같은 채움 동작 생략으로 따라잡습니다. 책상 작업은 최소 5초간 보여 준 뒤 다음 동작으로 넘어갑니다. 이미 끝난 회의에는 가지 않습니다.
- **서버의 연출 간격**: 서버는 걷는 시간을 고려해 단계 사이에 최소 간격을 둡니다(`server/engine.ts`의 `pace`/`paceSince`). `paceSince`는 "그 단계가 최소 N초는 걸리도록"만 보장하므로, 실제 API가 그보다 오래 걸리면 추가 지연이 없습니다.
- **재생 속도 연동**: DEMO/REPLAY 속도를 올리면 걷는 속도도 같이 올라가(최대 3배) 이벤트가 동작을 앞지르지 않습니다. LIVE에서도 같은 속도 설정을 쓰며, 화면이 서버에 속도를 알려(`POST /api/runs/:id/control` `{action:'speed', value}`) 서버의 연출 간격(`pace`)이 같은 비율로 줄어듭니다. 실제 API 호출 시간과 영상 완성 확인 주기(`pace(…, true)`)는 줄지 않습니다.
- **충돌**: 정지한 동료는 경로 계획에서 장애물로 취급, 마주치면 대기·우회, 5초 이상 막히면 좁혀 지나가기(벽·가구 본체는 절대 통과 불가).

### 4.3 캐릭터 교체 구조

`Character`는 17개 본 이름(hips, spine, chest, neck, head, 양팔·양다리)만 알고 있습니다. 임시 모델과 GLB 모델이 같은 인터페이스를
제공하므로, `public/assets/characters/<이름>.glb`가 있으면 모델만 바뀌고 애니메이션·길찾기·연출은 그대로입니다.

## 5. 왜 이렇게 만들었나 (주요 결정)

| 결정 | 이유 |
|---|---|
| 웹(Three.js) 기반 | 강의실 PC에 설치 없이 브라우저로 시연. Unity/Unreal은 빌드·설치·사양 부담이 큼 |
| 절차적 애니메이션 | 모션 파일 없이 걷기·앉기·타이핑을 만들 수 있고, 라이선스 문제가 없으며, GLB로 바꿔도 그대로 동작 |
| 이벤트 한 규격으로 3모드 통일 | LIVE와 DEMO가 다른 코드를 타면 "시연에서만 되는" 기능이 생김 |
| 에이전트 = 역할별 Claude 호출 + 서버가 흐름 제어 | 순서·병렬·상한·승인을 코드가 보장. 모델이 임의로 도구를 반복 호출하지 못함 |
| SQLite + 파일 | 설치 없이 한 PC에서 동작, 백업은 `data/` 폴더 복사 |
| 키는 서버 `.env`만 | 브라우저에 키가 내려가지 않도록 |

## 6. 알려진 구조적 한계

- 사무실은 하나(동시에 LIVE 1건). 내 PC 모드는 로그인 없음. 온라인 공개 모드(`ADMIN_PASSWORD`)에서는 `server/auth.ts`가 대표/회원 두 역할을 서명 쿠키로 구분하고, 회원은 읽기와 브라우저 안 DEMO·REPLAY만 가능 — 사용자별 데이터 분리는 없음.
- 서버를 재시작하면 진행 중이던 LIVE 실행은 이어지지 않습니다(기록은 남고 REPLAY 가능).
- 에이전트는 "한 번의 호출로 결과물을 쓰는" 방식입니다. 코드 실행·파일 편집 같은 다단계 도구 사용은 하지 않습니다.
- 외부 서비스 자동 연동: 일반 LIVE 는 n8n·Notion·Webhook 3종(모두 승인 필요). 실무 스튜디오는 연결 허브를 거쳐 Higgsfield·노션·구글시트·지메일 초안·ChatGPT, 그리고 n8n REST 를 씁니다(모두 승인 뒤). Suno 는 공개 API 가 없어 대표가 직접 만듭니다. 그 밖은 수동 절차로 표시합니다.
- 실무 스튜디오 작업도 서버 메모리에서 진행됩니다. 승인이나 Suno 링크를 기다리는 동안 서버가 다시 켜지면(무료 Render 는 15분 무접속 시 잠듦) 그 작업은 사라집니다 — 이미 쓴 크레딧·저장한 워크플로는 각 서비스에 남습니다.
- JS 번들이 약 1.1 MB(압축 0.3 MB)로 큰 편입니다(Three.js 포함, 분할 미적용).
