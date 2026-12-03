# API · MCP 연결 가이드

이 문서는 ① Claude API 키를 넣어 **LIVE 모드**를 켜는 방법, ② n8n·Notion·Webhook 연결, ③ MCP와 그 밖의 서비스를 **어떻게 함께 쓰는지**를 설명합니다.

> 원칙: 설정하지 않았거나 실제 연결을 확인하지 못한 서비스는 화면(도구 연동 탭)에 **절대 "연결됨"으로 표시되지 않습니다.**

## 1. 연결 상태 표시의 뜻

| 표시 | 뜻 |
|---|---|
| 연결됨 | 자격 증명이 있고, 방금 실제로 서비스에 접속해 확인됨 |
| 설정됨(미검증) | 값은 있으나 사전 확인 호출을 하지 않음(예: Webhook은 확인 호출 자체가 외부 전송이므로 하지 않음) |
| 미설정 | 환경변수가 비어 있음 |
| 오류 | 접속 실패(HTTP 코드 표시) |
| 수동 | 자동 연동이 구현되지 않음 — 직원이 만든 결과물을 대표가 직접 해당 서비스에서 사용 |
| 모의 | 테스트용 모의 서버에 연결됨(실제 서비스 아님) |

## 2. Claude API (LIVE 모드)

### 2.1 키 발급과 설정

1. https://platform.claude.com 로그인 → API Keys → 키 생성
2. **Billing에서 결제 수단과 월 한도(spend limit)를 설정** (권장: 처음에는 $10~20)
3. 프로젝트 폴더에서 `.env.example`을 `.env`로 복사하고 키 입력
   ```bash
   cp .env.example .env
   ```
   ```
   ANTHROPIC_API_KEY=여기에_발급받은_키
   ```
4. 서버 재시작 → 화면 상단에 "LIVE 가능", **환경설정** 탭에 모델·예산 표시

키는 서버만 읽습니다. 화면에 입력하는 곳이 없으며 브라우저로 내려가지 않습니다(SECURITY.md).

### 2.2 모델과 비용

| 용도 | 환경변수 | 기본값 | 단가 (입력 / 출력, 100만 토큰당) |
|---|---|---|---|
| ATLAS 계획·통합, CHECK 검증 | `MODEL_HEAVY` | `claude-opus-5-5` | `server/pricing.ts` 참조 |
| 직원 실무, 회의 발언 | `MODEL_STANDARD` | `claude-sonnet-5-5` | `server/pricing.ts` 참조 |

- 단가표는 `server/pricing.ts`에 기준일과 함께 들어 있고 **비용 관리** 탭에 표시됩니다. 요금이 바뀌면 이 파일을 고치세요. 정확한 청구액은 Anthropic 콘솔 기준입니다.
- 예상: 시나리오 1회(하위 업무 4~5개, 회의 1회, 수정 1회, 약 12~15회 호출) **약 $0.3~0.8 (추정)**. 실제 값은 실행 후 화면에 표시됩니다.
- 비용 줄이기: `MODEL_HEAVY`도 표준 모델로 지정, `EFFORT_*`를 `low`로, `MAX_SUBTASKS`·`MAX_REVISIONS_PER_RUN` 낮추기, `ENABLE_WEB_SEARCH=false`.
- 웹 검색(LUMI)은 검색 1,000회당 $10가 추가됩니다(호출당 최대 `WEB_SEARCH_MAX_USES`회).

### 2.3 예산 보호

| 환경변수 | 기본 | 동작 |
|---|---|---|
| `BUDGET_PER_RUN_USD` | 2 | 업무 1건 누적 + 다음 호출 예상이 넘으면 **호출 전** 대표 승인 요청 |
| `BUDGET_DAILY_USD` | 5 | 오늘 누적 기준 동일 |
| `BUDGET_MONTHLY_USD` | 30 | 이번 달 누적 기준 동일 |

승인 창에서 반려하면 그 실행은 추가 호출 없이 중단됩니다.

### 2.4 처음 LIVE를 실행할 때 (아직 실제 키로 검증되지 않았습니다)

이 프로젝트의 LIVE 파이프라인은 모의 서버로 자동 검증했지만 **실제 Anthropic API로는 실행해 보지 못했습니다.**
처음 실행에서 오류가 나면 화면의 오류 메시지와 해결 방안을 확인하세요.

| 증상 | 원인 | 조치 |
|---|---|---|
| "API 인증 실패" | 키 오타·폐기 | `.env` 확인 후 서버 재시작 |
| "API 오류 400 …" | 모델 ID나 요청 항목이 계정/시점과 맞지 않음 | `.env`의 `MODEL_*`를 콘솔의 사용 가능 모델로 변경. 그래도 안 되면 `server/llm.ts`의 요청 항목을 최신 공식 문서와 대조 |
| "API 오류 404 … model" | 해당 모델 사용 권한 없음 | 위와 동일 |
| "요청 한도 초과(429)" | 분당 한도 | 자동 재시도됨. 반복되면 `MAX_PARALLEL_AGENTS=1` |
| "API 연결 실패" | 인터넷·방화벽 | 네트워크 확인, 급하면 DEMO/REPLAY |
| 웹 검색 오류 | 조직에서 웹 검색 도구가 꺼져 있음 | 콘솔에서 허용하거나 `ENABLE_WEB_SEARCH=false` |

## 3. n8n

용도: CODE가 설계한 워크플로(JSON)를 **대표 승인 후** n8n에 생성.

1. n8n → Settings → **n8n API** → API Key 생성
2. `.env`
   ```
   N8N_BASE_URL=https://내-n8n-주소
   N8N_API_KEY=발급받은_키
   ```
3. 서버 재시작 → **도구 연동** 탭에서 상태 확인(연결 확인은 워크플로 목록 1건 조회로 수행)
4. 사용: 결과물 보관함에서 CODE의 워크플로 설계안을 열고 **도구 연동** 탭의 외부 작업 요청 → 승인 창에서 승인 → n8n에 **비활성 상태 워크플로**로 생성됨
5. 워크플로 활성화와 자격 증명 연결은 n8n 화면에서 직접 하세요(앱은 활성화·실행을 하지 않습니다).

수동 방법(연결 없이): 결과물의 ```json 블록을 복사 → n8n 편집기에서 붙여넣기(Import from clipboard).

> 상태: 구현됨. **실제 n8n 서버로의 생성은 테스트하지 않았습니다**(승인 절차와 미설정 시 오류 처리만 자동 테스트).

## 4. Notion

용도: 보고서를 **대표 승인 후** Notion 페이지로 게시.

1. https://www.notion.so/my-integrations 에서 Internal Integration 생성 → 토큰 복사
2. 게시할 상위 페이지에서 `···` → 연결 추가 → 만든 Integration 선택
3. 상위 페이지 URL 끝의 32자리 ID 복사
4. `.env`
   ```
   NOTION_TOKEN=토큰
   NOTION_PARENT_PAGE_ID=페이지ID
   ```
5. 제한: 현재는 제목 + 본문 앞부분(약 1,900자)을 한 문단으로 게시합니다. 전체 문서는 결과물 보관함에서 Markdown으로 내려받아 붙여 넣으세요.

> 상태: 구현됨. **실제 Notion으로의 게시는 테스트하지 않았습니다.**

## 5. 외부 Webhook

용도: 지정한 URL(예: n8n Webhook 노드)에 JSON을 **대표 승인 후** POST.

```
OUTBOUND_WEBHOOK_URL=https://...
```

확인용 사전 호출을 하지 않으므로 "설정됨(미검증)"으로 표시됩니다. 전송할 때마다 승인이 필요합니다.

## 6. MCP (Model Context Protocol)

MCP는 AI 앱과 외부 서비스(Notion, Gmail, n8n, Google Drive …)를 표준 방식으로 연결하는 공개 규약입니다.

**현재 이 앱의 백엔드는 MCP 서버에 직접 연결하지 않습니다(미구현, "수동"으로 표시).** 이유: 에이전트가 메일 발송·파일 수정 같은
권한을 직접 갖게 되면 승인·권한 설계가 훨씬 엄격해야 하기 때문입니다.

지금 MCP와 함께 쓰는 방법:

| 방법 | 설명 |
|---|---|
| Claude 앱 / Claude Code + MCP 커넥터 | AI DIGITAL OFFICE가 만든 결과물(Markdown, n8n JSON, 이메일 초안)을 Claude 앱에 주고 "Notion에 올려 줘", "Gmail 초안으로 만들어 줘"처럼 지시. 커넥터 권한과 승인은 Claude 앱에서 관리 |
| 스킬 내보내기 | 스킬 관리 탭에서 `SKILL.md`로 내보내 Claude 앱/Claude Code의 스킬로 사용 |
| n8n 경유 | CODE가 설계한 워크플로를 n8n에 만들고, n8n이 Gmail·Sheets·Calendar 등과 연동 |

향후 직접 연동 계획: 서버에서 MCP 클라이언트로 원격 MCP 서버에 연결 → 직원별 허용 도구 목록 → 쓰기 동작은 모두 승인 대기열로.

## 7. 그 밖의 서비스 — 현재 상태(정직한 표)

| 서비스 | 상태 | 지금 쓰는 방법 |
|---|---|---|
| ChatGPT (OpenAI) · Gemini | 미구현(슬롯만) | 직원은 모두 Claude로 실행됩니다 |
| Claude Code | 수동 | CODE의 설계안·코드를 Claude Code에 전달해 구현 |
| Gmail | 수동 | NOAH의 이메일 **초안**을 복사해 직접 발송 (앱에는 발송 기능이 없음) |
| Google Calendar | 수동 | NOAH의 일정 초안을 직접 등록 |
| Google Drive · Sheets | 수동 | 결과물을 내려받아 업로드 |
| Higgsfield | 수동 | PIXEL의 이미지·영상 프롬프트를 Higgsfield에서 사용 |
| Vrew | 수동 | PIXEL의 쇼츠 대본을 Vrew에서 편집 |
| Suno | 수동 | 음악 프롬프트를 직접 사용 |

"수동"인 서비스는 화면에서도 "수동"으로 표시되며, 자동으로 동작하는 것처럼 보이지 않습니다.

## 8. 직원별 도구 권한

**도구 연동** 탭 아래의 권한 표에서 확인합니다. 권한을 바꾸려면 `shared/agents.ts`의 `tools`를 수정하세요.
외부로 내보내는 동작(n8n 생성, Notion 게시, Webhook)은 권한이 있어도 **건별 대표 승인**이 필요합니다.

## 9. 앱 자체 API (다른 프로그램에서 호출할 때)

같은 PC에서 `http://localhost:8787/api/...`로 호출할 수 있습니다. 경로 목록은 ARCHITECTURE.md 3.4절.
내 PC 모드에는 로그인이 없으므로 그대로 외부 네트워크에 공개하지 마세요. 온라인 공개 모드(`ADMIN_PASSWORD` 설정)에서는 `POST /api/auth/login` 으로 받은 쿠키가 있어야 호출할 수 있습니다(docs/DEPLOY_ONLINE.md).

```bash
curl -s http://localhost:8787/api/health
```
```bash
curl -s -X POST http://localhost:8787/api/runs -H 'content-type: application/json' -d '{"instruction":"신입생 대상 AI 리터러시 특강 기획안을 만들어 줘","title":"특강 기획"}'
```
