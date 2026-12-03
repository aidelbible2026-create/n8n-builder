# SKILLS — 스킬 시스템

> 스킬 = **성공한 업무 절차를 저장해 두고 다시 쓰는 것.** 매번 처음부터 설명하지 않아도 같은 품질·같은 형식으로 일하게 합니다.

구현: `server/skills.ts` · 화면: **스킬 관리** 탭 · 저장: `data/office.db`의 `skills` 테이블

## 1. 스킬 한 건의 구성

| 항목 | 설명 |
|---|---|
| `name` | 영문 소문자-하이픈 이름 (예: `syllabus-writer`) — Claude 스킬 이름 규칙 |
| `title` | 화면에 보이는 한국어 이름 |
| `description` | 무엇을 하는 스킬이고 **언제 쓰는지** (ATLAS가 이 설명을 보고 선택) |
| `purpose` | 목적 |
| `inputs` | 필요한 입력값 |
| `procedure` | 처리 절차 (순서 있는 단계) |
| `tools` | 사용하는 도구 |
| `output_format` | 출력 형식 |
| `quality_criteria` | 품질 검증 기준 |
| `permissions` | 이 스킬을 쓸 수 있는 직원 |
| `version` / `history` | 저장할 때마다 버전 +1, 변경 메모 기록 |

## 2. 기본 제공 스킬 (9개)

| 이름 | 제목 | 사용 직원 |
|---|---|---|
| `syllabus-writer` | 대학 강의계획서 작성 | NOAH, LUMI |
| `lecture-ppt-planner` | 교수자용 PPT 제작 | PIXEL |
| `paper-analysis` | 연구논문 분석 | LUMI |
| `official-letter` | 공문 작성 | NOAH |
| `meeting-minutes` | 회의록 작성 | NOAH, ATLAS |
| `n8n-automation-design` | n8n 자동화 설계 | CODE |
| `shorts-planner` | 유튜브 쇼츠 기획 | PIXEL |
| `manuscript-polish` | 출판 원고 윤문 | NOAH, PIXEL |
| `quality-verification` | 결과물 품질 검증 | CHECK |

## 3. 스킬이 실제로 쓰이는 방식 (LIVE)

1. ATLAS가 계획을 세울 때 스킬 목록(이름·제목·권한)을 입력으로 받습니다.
2. ATLAS가 하위 업무마다 `skill_id`(스킬 이름 또는 빈 값)를 지정합니다.
3. 담당 직원의 입력에 그 스킬의 **절차 · 출력 형식 · 품질 기준**이 추가됩니다.
4. 결과물은 평소처럼 CHECK 검증과 대표 승인을 거칩니다.

스킬은 "지시문에 덧붙는 업무 표준"입니다. 스킬이 코드를 실행하거나 새 권한을 주지는 않습니다.

## 4. 화면에서 할 수 있는 일

- **조회 · 수정 · 삭제** — 수정하면 버전이 올라가고 이력이 남습니다.
- **새 스킬 만들기** — 빈 양식에서 작성.
- **내보내기** — `SKILL.md` 파일로 저장.
- **가져오기** — `SKILL.md` 내용을 붙여 넣어 등록.
- **실행을 스킬로 전환** — 프로젝트 관리 탭에서 **대표 승인으로 완료된 LIVE 실행**의 "스킬로 저장" 버튼.
  그 실행의 계획(담당·하위 업무 순서)이 절차로 저장됩니다. 승인되지 않은 실행은 전환할 수 없습니다.

## 5. SKILL.md 호환 형식

내보낸 파일은 Claude 스킬 형식(YAML front-matter의 `name`, `description` + Markdown 본문)을 따릅니다.

```markdown
---
name: syllabus-writer
description: "대학 교양/전공 강의계획서를 주차별 구조로 작성한다. 강의계획서, 수업계획서 요청 시 사용."
---

# 대학 강의계획서 작성

## 목적 (Purpose)
학습목표-주차-평가가 정렬된 강의계획서

## 입력값 (Inputs)
- 과목명
- 대상

## 처리 절차 (Procedure)
1. 학습목표 3~5개 정의
2. 주차별 주제·활동·과제 배치

## 사용 도구 (Tools)
- artifact_store

## 출력 형식 (Output format)
Markdown 표(주차/주제/활동/과제)

## 품질 검증 기준 (Quality criteria)
- 학습목표와 평가 정렬

## 권한 (Permissions)
NOAH, LUMI

## 버전 (Version)
v1
```

- Claude Code / Claude 앱에서 쓰려면: 내보낸 파일을 `<스킬이름>/SKILL.md`로 저장해 스킬 폴더에 넣습니다.
- 다른 곳에서 만든 `SKILL.md`를 가져올 때: `name`과 `description`은 필수. 본문에 위 제목(목적/입력값/처리 절차…)이 없으면
  본문 전체의 목록 항목을 절차로 읽습니다. `권한` 섹션이 없으면 사용 직원이 비어 있으니 가져온 뒤 지정하세요.
- **호환 범위(정직한 고지)**: 가져오기/내보내기는 **텍스트 형식 호환**입니다. 스킬 폴더에 함께 들어 있는 스크립트·참고 파일은
  가져오지 않으며 실행하지도 않습니다. 내보내기→가져오기 왕복 보존은 자동 테스트(U04, I08)로 확인했고,
  내보낸 파일을 실제 Claude Code에 설치해 동작시키는 것은 **테스트하지 않았습니다.**

## 6. 좋은 스킬 작성 요령 (강의용)

1. `description`에 **언제 쓰는지**를 적는다 ("~ 요청 시 사용").
2. 절차는 3~7단계, 각 단계는 한 가지 행동.
3. 출력 형식을 구체적으로 (표의 열 이름, 섹션 제목).
4. 품질 기준은 CHECK가 판정할 수 있게 관찰 가능한 문장으로.
5. 권한은 꼭 필요한 직원에게만.
