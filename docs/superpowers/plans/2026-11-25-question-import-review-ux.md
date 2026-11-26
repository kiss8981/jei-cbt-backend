# Plan: AI 문제 가져오기 — 검토 화면 단순화와 HTTP 접속 오류 수정

- 작성일: 2026-11-25 / 작성: Claude (계획 전용, 구현은 Codex)
- 선행 문서: `jei-cbt/docs/superpowers/plans/2026-11-24-ai-question-import.md`(기능 전체 계획), `jei-cbt/docs/question-import-report.md`(구현 보고)
- **Complexity**: Medium~Large (A부: 프런트 검토 화면 재구성과 목록·상세 API 소폭 확장 / B부: 추출기·프롬프트·조립 단계 확장. **A·B 모두 DB 스키마 변경 없음**)
- 이 문서는 두 부분이다. **A부(1~3장과 Tasks 1~9)** 는 검토 화면과 HTTP 오류, **B부(문서 끝 "Part B")** 는 등록할 수 없는 문항을 기존 유형으로 바꿔 등록하는 작업이다. 둘은 서로 독립적으로 진행할 수 있다. Task 1(HTTP 오류 수정)은 2026-11-25에 이미 끝났다.

## Summary

구현된 기능을 사용자가 직접 써 본 결과 두 가지 문제가 나왔다. (1) 문항 검토 화면이 개발자가 봐도 이해하기 어렵다. (2) "승인한 문항 등록"을 누르면 `crypto.randomUUID()`에서 오류가 난다. 이 계획은 검토 화면을 **"원본과 맞는지 보고, 맞으면 다음"** 한 가지 흐름으로 다시 만들고, HTTP(IP 주소) 접속에서 깨지는 브라우저 기능 사용을 고친다.

## 사용자와 확정한 결정 (2026-11-25)

| # | 주제 | 결정 |
|---|---|---|
| U1 | 화면 구성 | **2단 + "확인할 것" 카드.** 왼쪽 원본, 오른쪽 학생에게 보일 모습. 오류·정답 근거·유사 문제는 탭에 숨기지 않고 문제 위 카드에 쉬운 말과 버튼으로 모은다. 문항 목록은 진행 표시로 대체하고 필요할 때만 펼친다 |
| U2 | 등록 시점 | **같은 화면에서 모아 등록.** "확인 완료"는 등록 대기로 쌓이고, 검토 화면 아래 "N문제 등록하기"로 언제든 한 번에 등록한다. 별도 "등록 목록" 단계는 없앤다 |
| U3 | 고급 기능 | 나누기·합치기·세트·그림 이동은 **"문제 구성 고치기" 메뉴 하나로 숨긴다.** 번호 대신 그림 미리보기와 쉬운 문장으로 고르게 한다 |

## 1. 문제 진단

### 1.1 `crypto.randomUUID()` 오류 (확인된 원인)

- `jei-cbt-frontend/src/app/admin/(auth)/question-imports/_components/CommitStep.tsx:116`에서 `crypto.randomUUID()`를 호출한다.
- 이 함수는 브라우저가 **보안 컨텍스트(HTTPS 또는 localhost)** 일 때만 제공한다. 현재 프런트는 `jei-cbt-frontend/.env`의 `NEXT_PUBLIC_URL=http://192.168.0.7:3001`, 즉 **IP 주소 + HTTP**로 열리므로 함수가 없어 `TypeError`가 난다.
- 백엔드는 `requestKey`의 형식을 검사하지 않는다(`admin.question-import-commit.service.ts`, 통합 테스트도 `'partial-set-round-one'` 같은 임의 문자열 사용). 따라서 프런트만 고치면 된다.
- 같은 원인으로 걸리는 곳:
  - `_components/UnsupportedTable.tsx:49` `navigator.clipboard.writeText` — HTTP에서는 실패(복사 버튼이 동작하지 않음).
  - `src/lib/http/apis/admin/question-import.ts:33-35` `crypto.subtle.digest` — 없으면 `null`로 넘어가도록 이미 방어돼 있어 오류는 없지만, **같은 파일 재업로드 경고가 HTTP에서는 뜨지 않는다.**

### 1.2 검토 화면이 어려운 이유 (코드로 확인)

| 원인 | 근거 |
|---|---|
| 한 화면에 조작 요소가 너무 많고 전부 같은 무게로 보인다 | `ReviewStep.tsx`: 3단 패널, 패널마다 탭(원문/정답 근거, 목록/유사 문제, 미리보기/편집), 필터 버튼 8개(43-52행), 하단 버튼 7개(585-650행), 접힌 "문항 구조 교정" |
| 내부 용어가 그대로 노출된다 | 원문 블록 번호 `b118`(`SourcePanel.tsx:42`), 그림 번호(`ItemOperationsMenu.tsx:171-175`), `등록 불가 · LISTENING_VIDEO`(`ReviewStep.tsx:376-380`), "AI 신뢰도 87%"(`ItemPreview.tsx:45-49`), "출처 충돌/근거 없음"(`review.ts:39-46`), "같은 단위 동일"(`DuplicatePanel.tsx:6-12`), "N번 관리자"(`SourcePanel.tsx:144`) |
| 버튼이 왜 꺼져 있는지 알려 주지 않는다 | 승인 버튼의 `disabled` 조건 5개(`ReviewStep.tsx:626-634`)에 대한 설명이 화면에 없다 |
| 한 가지 일을 하려면 여러 곳을 다녀야 한다 | 유사 문제: 오른쪽 탭 → "그래도 등록" → 토스트 → 하단 승인(`ReviewStep.tsx:471-481`). 정답 확정: "정답 확정" → 편집 폼 → 저장 → 승인 |
| 개념이 많다 | 승인·보류·제외·등록·회차·작업 종료·요청 추적. 승인 후 다른 단계(등록 목록)로 가서 체크박스로 회차 대상을 고르고 다시 등록(`CommitStep.tsx`) |
| 학생 화면과 닮지 않았다 | 미리보기가 보기 상자 나열 + 초록 테두리이고 "정답은 ②"라는 문장이 없다(`ItemPreview.tsx:22-41`) |
| 진행 상황이 보이지 않는다 | "몇 개 중 몇 번째"가 없다. 단축키도 화면에 안내가 없다 |
| 브라우저 기본 창 사용 | `window.prompt`(분리 번호 입력), `window.confirm` 여러 곳 |

## 2. 설계

### 2.1 원칙

1. 선생님이 할 일은 한 가지다: **"AI가 읽은 결과가 원본과 맞나요?"** 맞으면 한 번 누르고 다음으로 간다.
2. 사람이 봐야 하는 문제만 먼저 보여 준다. AI가 문제없다고 본 문항은 한 번에 처리하도록 권한다.
3. 해야 할 일은 **한 곳("확인할 것" 카드)** 에 쉬운 말로, 바로 누를 버튼과 함께 둔다.
4. 버튼이 눌리지 않을 때는 **이유를 버튼 옆에** 적는다.
5. 내부 식별자(블록 번호, 그림 번호, 영문 코드, 신뢰도 수치)는 화면에 보이지 않는다.
6. API와 DB의 상태값은 그대로 두고 **화면 표기만** 바꾼다.

### 2.2 용어 (화면 표기만 변경, 한 파일에 모음)

`_components/review/review-labels.ts`에 정의하고 모든 화면이 이것만 쓴다.

| 내부 값 | 지금 표기 | 새 표기 |
|---|---|---|
| `PENDING` | 미검토 | 확인 전 |
| `APPROVED` | 승인 | 확인 완료 (등록 대기) |
| `HELD` | 보류 | 나중에 |
| `EXCLUDED` | 제외 | 등록 안 함 |
| `REGISTERED` | 등록 완료 | 등록됨 |
| `UNSUPPORTED` | 등록 불가 | 등록할 수 없는 문제 |
| 액션 `APPROVE` | 승인 후 다음 | 맞아요, 다음 문제 |
| 액션 `HOLD` | 보류 | 나중에 볼게요 |
| 액션 `EXCLUDE` | 제외 | 등록 안 함 |
| 액션 `RESET` | (없음) | 다시 확인하기 |
| 회차 등록 | 승인한 N문항 등록 | N문제 등록하기 |
| 작업 종료 | 작업 종료 | 이 가져오기 끝내기 |
| 문항 구조 교정 | 문항 구조 교정 | 문제 구성 고치기 |
| AI 원본으로 되돌리기 | AI 원본으로 되돌리기 | AI가 처음 읽은 내용으로 되돌리기 |

등록할 수 없는 이유(`unsupportedReason`) 표기:

| 값 | 표기 |
|---|---|
| LISTENING_AUDIO | 소리를 들어야 풀 수 있는 문제예요 |
| LISTENING_VIDEO | 동영상을 봐야 풀 수 있는 문제예요 |
| DRAG_DROP | 끌어다 놓는 방식의 문제예요 |
| COMBO_BOX | 목록에서 여러 항목을 고르는 방식의 문제예요 |
| COMPOSITE_ANSWER | 답을 여러 칸에 나눠 쓰는 문제예요 |
| DEPENDS_ON_PREVIOUS | 앞 문제의 답을 알아야 풀 수 있는 문제예요 |
| NO_CONTENT | 문제 내용을 읽지 못했어요 |
| OTHER / 그 외 | 지금 시스템에서 지원하지 않는 방식의 문제예요 |

### 2.3 단계 구성

`ImportStepper`의 3단계(단위·세트 확인 → 문항 검토 → 등록 목록)를 **2단계**로 줄인다.

1. **과목 연결** — 기존 `SectionUnitStep`. 이름과 문구만 정리한다(2.9).
2. **문제 확인·등록** — 새 검토 화면. 등록 버튼과 등록 내역이 이 화면 안에 있다.

`COMPLETED`/`EXPIRED` 작업은 등록 내역과 요약만 보여 준다.

### 2.4 검토 화면 구성

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ 확인이 필요한 문제 23개 중 4번째      [확인 필요 23] [나중에 3] [확인 완료 120] [등록 안 함 39] │
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░  (등록할 수 있는 문제 중 확인을 마친 비율)        [문제 목록] [도움말] │
├──────────────────────────────────────────────────────────────────────────────┤
│ (조건부) 한 번에 확인 배너: "문제없어 보이는 132문제가 있어요. [132문제 한 번에 확인 완료]"   │
├──────────────────────────────────────────────────────────────────────────────┤
│ 확인할 것  (없으면 이 카드 자체가 보이지 않음)                                              │
│  ! 정답표 두 곳의 정답이 달라요. 맞는 정답을 골라 주세요.  [② 회차별 정답표] [③ 통합 정답표] [정답표 보기] │
│  ! 비슷한 문제가 이미 있어요 (숫자가 달라요).           [비교 보기] [그래도 등록] [등록 안 함]      │
├───────────────────────────────────┬──────────────────────────────────────────┤
│ 원본                               │ 학생에게 보일 모습                 [고치기] │
│  1회차 수리활용 · 12번              │  (세트면 공통 지문 카드)                    │
│  (원문 글, 그림, 표 — 번호 표시 없음) │  문제 글 / 그림                            │
│                                    │  ① …  ② … (정답)  ③ …  ④ …               │
│                                    │  정답: ② 14,600원   해설: (있을 때만)       │
│                                    │  보기를 누르면 그 보기가 정답이 됩니다.       │
├───────────────────────────────────┴──────────────────────────────────────────┤
│ [← 이전 문제]   [문제 구성 고치기 ▾]        [등록 안 함] [나중에 볼게요] [맞아요, 다음 문제 →] │
│ (버튼이 꺼져 있으면 이유: "위의 '확인할 것' 2개를 먼저 해결해 주세요")                        │
├──────────────────────────────────────────────────────────────────────────────┤
│ 확인 완료한 120문제를 지금 등록할 수 있어요.                          [120문제 등록하기] │
│ ▸ 등록 내역 (2번, 80문제)                                                               │
└──────────────────────────────────────────────────────────────────────────────┘
```

- 폭이 좁으면(컨테이너 65rem 미만) 원본 → 결과 순서로 세로로 쌓는다. 탭 전환은 쓰지 않는다.
- 하단 결정 버튼 줄은 화면 아래에 고정(sticky)한다. 기본 강조 버튼은 "맞아요, 다음 문제" 하나뿐이다.
- 문항 목록은 평소에 보이지 않는다. "문제 목록"을 누르면 옆에서 열리는 패널(Sheet)에 검색과 목록이 나온다.

### 2.5 묶음(버킷)과 순서

화면의 네 묶음은 내부 상태를 이렇게 합친다. 백엔드 목록 API에 `bucket` 조건과 개수를 추가한다(3.2).

| 묶음 | 포함 | 비고 |
|---|---|---|
| 확인 필요 (`todo`) | `PENDING` + 등록 가능 | 기본으로 열리는 묶음. 문서 순서 |
| 나중에 (`later`) | `HELD` | |
| 확인 완료 (`done`) | `APPROVED`(등록 대기) + `REGISTERED`(등록됨) | 줄마다 "등록 대기"/"등록됨" 표시 |
| 등록 안 함 (`skipped`) | `EXCLUDED` + 등록할 수 없는 문제 | 등록할 수 없는 문제는 이유 표시. 번호·문제명 목록 내려받기/복사는 여기 |

- "이전/다음"과 "N개 중 M번째"는 **지금 보고 있는 묶음 안에서** 계산한다.
- "맞아요, 다음 문제"를 누르면 그 문항은 `done`으로 옮겨 가고, 누르기 전에 받아 둔 다음 문항으로 이동한다. 묶음이 비면 "확인이 필요한 문제를 모두 봤어요" 화면과 등록 버튼을 보여 준다.

### 2.6 "확인할 것" 카드

`_components/review/review-checks.ts`에 **순수 함수** `buildChecks(item): Check[]`를 둔다. 화면은 이 결과만 그린다.

```ts
type Check = {
  id: string;
  tone: 'block' | 'warn' | 'info';   // block이 하나라도 있으면 "맞아요"를 누를 수 없음
  title: string;                      // 쉬운 한국어 한 문장
  detail?: string;
  actions: CheckAction[];             // 그 자리에서 해결하는 버튼
  resolved?: boolean;
};
```

만드는 순서와 내용(위에 있을수록 먼저 보인다):

| 조건 | tone | 문구 | 버튼 |
|---|---|---|---|
| 등록할 수 없는 문제 | block | "이 문제는 등록할 수 없어요. {이유}" | (없음. 결정 버튼은 "등록 안 함"만 강조) |
| 같은 단위에 똑같은 문제(`SAME_UNIT_EXACT`) | block | "똑같은 문제가 이미 등록되어 있어요." | [기존 문제 보기] |
| 내용은 같고 정답만 다름(`ANSWER_MISMATCH`) | block | "같은 문제가 이미 있는데 정답이 달라요. (기존 ③ / 이번 ②)" | [비교 보기] [이번 정답이 맞아요, 등록] [등록 안 함] |
| 정답 없음(`answerStatus=NONE`) | block | "정답을 찾지 못했어요. 오른쪽에서 정답인 보기를 눌러 주세요." (단답형은 "정답을 입력해 주세요") | (오른쪽 결과에서 해결) |
| 정답 충돌(`CONFLICT`) | block | "정답표마다 정답이 달라요. 맞는 정답을 골라 주세요." | 근거의 서로 다른 값마다 [값 · 출처 이름], [정답표 보기] |
| 다른 단위에 똑같은 문제(`OTHER_UNIT_EXACT`) | block | "다른 과목에 똑같은 문제가 있어요." | [비교 보기] [그래도 등록] [등록 안 함] |
| 비슷한 문제(`NEAR`) | block | "비슷한 문제가 이미 있어요." + 차이 메모("숫자가 달라요" 등) | [비교 보기] [그래도 등록] [등록 안 함] |
| 오류 이슈(`severity=error`) | block | 코드별 쉬운 문구(아래 표) | 코드별 버튼 |
| 정답표 일부 누락(`PARTIAL_MISSING`) | warn | "정답표 한 곳에는 이 번호가 없어요. 정답 {값}이 맞는지 확인해 주세요." | [정답표 보기] |
| 경고 이슈(`severity=warning`) | warn | 코드별 쉬운 문구 | 필요 시 [고치기] |
| 정보 이슈 | info | 코드별 쉬운 문구 | |

- "그래도 등록"을 누르면 그 항목이 "그래도 등록하기로 했어요 [되돌리기]"로 바뀌고 block이 풀린다. 결정값(`duplicateDecision=REGISTER`)은 지금처럼 `APPROVE` 요청에 함께 보낸다. "등록 안 함"은 지금처럼 바로 `EXCLUDE`(+`SKIP`) 후 다음 문항으로 간다.
- 정답 충돌에서 값을 고르면 `PUT …/items/:itemId`에 그 정답을 반영한 초안과 `confirmAnswer: true`를 보낸다(기존 API).
- `HINT` 등급은 카드에 넣지 않는다.
- "비교 보기"는 대화상자(기존 `DuplicatePanel`의 비교 표시를 옮김)로, "정답표 보기"는 대화상자(기존 `SourcePanel`의 정답 근거 표시를 옮김, 해당 칸 강조)로 연다.

이슈 코드별 문구(없는 코드는 백엔드가 준 `message`를 그대로 보여 준다):

| 코드 | 문구 | 버튼 |
|---|---|---|
| TITLE_EMPTY | 문제 글이 비어 있어요. | [고치기] |
| CHOICES_TOO_FEW | 보기가 2개보다 적어요. | [고치기] |
| CHOICE_EMPTY | 내용이 비어 있는 보기가 있어요. | [고치기] |
| ANSWER_UNCONFIRMED | (위의 정답 없음/충돌 항목으로 대체, 중복 표시하지 않음) | |
| ANSWER_OUT_OF_RANGE | 정답표의 정답 번호가 보기 개수보다 커요. 정답을 골라 주세요. | (결과에서 해결) |
| BLANK_MISMATCH | 빈칸 개수와 정답 개수가 맞지 않아요. | [고치기] |
| UNIT_UNRESOLVED | 어느 과목(능력단위)에 넣을지 정해지지 않았어요. | 그 자리에서 고르는 선택 상자 |
| ASSET_MISSING | 그림을 불러오지 못했어요. | [고치기] |
| DUPLICATE_BLOCKED | (위의 똑같은 문제 항목으로 대체) | |
| TEXT_MISMATCH | AI가 읽은 글이 원본과 조금 달라요. 원본과 비교해 주세요. | |
| CHOICE_PARSE_FALLBACK | 보기를 나누는 데 확신이 없어요. 보기가 맞는지 확인해 주세요. | |
| CHOICE_IMAGE_AMBIGUOUS | 보기와 그림의 짝이 맞는지 확인해 주세요. | [그림 위치 바꾸기] |
| TABLE_AS_TEXT | 표를 그림으로 만들지 못해 글로 넣었어요. | [고치기] |
| TYPE_NEEDS_CHECK | 문제 종류가 맞는지 확인해 주세요. | [고치기] |
| EQUATION_PRESENT | 수식이 들어 있어요. 제대로 보이는지 확인해 주세요. | |
| UNRENDERED_SHAPES | 원본의 도형 일부를 옮기지 못했어요. 원본과 비교해 주세요. | |
| ANSWER_OPEN_ENDED | 정답표에 "등"이 있어 적힌 답만 정답으로 넣었어요. | [고치기] |
| ANSWER_PARTIAL_MISSING | (위의 정답표 일부 누락 항목으로 대체) | |
| LOW_CONFIDENCE | AI가 자신 없어 한 문제예요. 원본과 꼼꼼히 비교해 주세요. | |
| OCR_TEXT | 스캔한 문서라 글자를 잘못 읽었을 수 있어요. | |
| CHOICE_COUNT_UNUSUAL | 보기 개수가 보통(4~5개)과 달라요. | |
| APPROVAL_RESET | 내용이 바뀌어서 다시 확인이 필요해요. | |

위 표의 코드는 최초 계획서 기준이다. 구현 전에 백엔드가 실제로 내보내는 코드(`assemble/draft.validator.ts`와 리뷰 서비스)를 읽어 표와 대조하고, 표에 없는 코드는 문구를 추가한다.

### 2.7 원본과 결과

**원본(왼쪽)** — `ReviewSource`
- 블록 번호와 블록별 테두리를 없애고 글·그림·표를 원문 순서대로 깔끔하게 보여 준다. PDF는 페이지 그림에 문항 영역을 강조한다.
- 평소에는 "여기서 나누기"가 보이지 않는다. "문제 구성 고치기 → 이 문제를 둘로 나누기"를 고르면 **나누기 모드**가 되어 블록 사이에 "여기서 나누기" 선이 나타나고, 위에 "나눌 위치를 눌러 주세요 [취소]"가 뜬다. 위치를 누르면 새 문제의 번호를 묻는 대화상자가 열린다(`window.prompt` 대신).

**결과(오른쪽)** — `ReviewResult`
- 제목은 "학생에게 보일 모습". 학습자 컴포넌트와 같은 모양으로 그린다(세트 공통 지문 카드 → 문제 글·그림 → 보기).
- 정답 보기는 테두리 강조 + "정답" 표시, 그리고 아래에 **"정답: ② 14,600원"** 한 줄을 적는다. 단답형은 "정답: Credit Card (그 밖에 인정: …)".
- **보기를 누르면 그 보기가 정답이 된다**(선다형·OX, 수정 가능한 문항만). 누르면 `PUT`으로 저장하고 "정답을 ②로 바꿨어요 [되돌리기]" 토스트를 띄운다. 복수 정답은 "정답이 여러 개예요" 체크를 켠 뒤 여러 개 고른다.
- "고치기"는 기존 `ItemEditor`를 **옆에서 열리는 패널(Sheet)** 로 연다(결과를 편집 폼으로 바꿔치기하지 않는다). 폼의 라벨도 쉬운 말로 바꾼다: 유형 → "문제 종류"(값도 한국어: 객관식, OX, 단답형 …), 추가 지문 → "문제 아래에 붙는 글" 등. 그림 순서·삭제·추가는 그림 미리보기로 한다.
- "AI 신뢰도"는 보여 주지 않는다. 하위영역·성취기준은 "자세히" 접힘 안으로 옮긴다.

### 2.8 한 번에 확인, 결정 버튼, 등록

**한 번에 확인 배너** — `BulkConfirmBanner`
- `counts.todoClean > 0`이고 `todo` 묶음일 때 보인다. "AI가 읽은 내용에 문제가 없어 보이는 132문제가 있어요. [132문제 한 번에 확인 완료] [하나씩 볼게요]"
- 누르면 대화상자에서 기준을 쉬운 말로 설명한다: 정답표와 정답이 일치, 비슷한 문제 없음, 확인할 것 없음. "등록하기 전에는 언제든 다시 확인으로 되돌릴 수 있어요."
- "하나씩 볼게요"는 이 작업에서 배너를 숨긴다(`sessionStorage`).
- 기존 `POST …/items/bulk-review { action: 'APPROVE', filter: 'CLEAN' }`를 그대로 쓴다.

**결정 버튼 줄** — `ReviewActions`
- 확인 전/나중에: [등록 안 함] [나중에 볼게요] [맞아요, 다음 문제 →]
- 확인 완료(등록 대기): "확인 완료한 문제예요." [다시 확인하기]
- 등록됨: "등록된 문제예요." [등록된 문제 열기]
- block인 확인할 것이 남아 있으면 "맞아요"를 누를 수 없고, 버튼 바로 옆에 **"위의 '확인할 것' N개를 먼저 해결해 주세요"** 를 적는다. 저장하지 않은 수정이 있으면 "고친 내용을 먼저 저장해 주세요"를 적는다.
- 단축키(A/Enter, H, X, J/K, E)는 유지하고 "도움말"에 적는다.

**등록 막대** — `RegisterBar` (기존 `CommitStep`의 등록 로직을 옮김)
- "확인 완료한 N문제를 지금 등록할 수 있어요. [N문제 등록하기]" — 등록 대기(`APPROVED`)가 0이면 "확인 완료한 문제가 생기면 여기서 등록할 수 있어요."
- 누르면 확인 대화상자: 등록할 문제 수, 과목별 수, 새로 만들어질 능력단위, 경고가 있는 문제 수(있으면 "경고를 확인했습니다" 체크).
- **문항별 체크박스로 회차 대상을 고르는 UI는 없앤다.** 등록에서 빼고 싶으면 그 문항을 "다시 확인하기"나 "나중에 볼게요"로 돌린다.
- 요청 키는 `createRequestKey()`(3.1)로 만든다. 500개를 넘으면 500개씩 나눠 순서대로 등록하고 진행을 보여 준다(묶음마다 새 요청 키).
- 응답을 받지 못한 요청이 남아 있으면(`sessionStorage`), 화면에 들어올 때 **자동으로 같은 요청을 다시 보내 결과를 확인**하고 "등록 결과를 확인하는 중…"만 보여 준다. 그래도 실패하면 "등록 결과를 확인하지 못했어요. [다시 확인]" 하나만 둔다. "요청 추적 지우기" 버튼은 없앤다.
- 등록 후: "80문제를 등록했어요." + [등록된 문제 보기](문제 조회 화면, 이 가져오기로 필터) + 남은 수.
- **등록 내역**: 접힌 영역 "등록 내역 (2번, 80문제)"에 기존 `CommitHistory`를 넣는다. "회차"라는 말은 "N번째 등록"으로 바꾼다.
- "이 가져오기 끝내기"(기존 작업 종료)는 페이지 머리말의 더보기 메뉴로 옮기고, 대화상자에서 "남은 문제는 등록되지 않습니다"를 설명한다.
- 개발용 지표(기대/발견/평균 검토 시간)는 화면에서 빼고 "자세히" 안에 둔다.

**문제 구성 고치기** — `StructureMenu` (기존 `ItemOperationsMenu`)
- 메뉴 항목: 다음 문제와 합치기 / 이 문제를 둘로 나누기 / 묶음 문제(세트)에 넣기·빼기 / 그림 위치 바꾸기 / 등록할 수 있는 문제로 바꾸기(또는 반대) / AI가 처음 읽은 내용으로 되돌리기.
- 각 항목은 대화상자로 진행한다. **그림 위치 바꾸기**는 그림 미리보기 옆에 "문제 그림 / 묶음 공통 그림 / 보기 ① …" 선택 상자를 두는 방식으로 바꾼다(그림 번호를 고르지 않는다).
- `window.confirm`/`window.prompt`는 모두 대화상자로 바꾼다.

**처음 안내** — `ReviewGuide`
- 처음 들어오면 3줄 안내 카드: "① 왼쪽 원본과 오른쪽을 비교해요 ② 맞으면 [맞아요, 다음 문제] ③ 다 보면 아래 [등록하기]". 닫으면 다시 보이지 않는다(`localStorage`). "도움말" 버튼으로 다시 열 수 있고 단축키도 여기에 적는다.

### 2.9 과목 연결 단계 문구

`SectionUnitStep`은 구조를 바꾸지 않고 문구만 정리한다. 구현 시 파일을 읽고 아래 원칙으로 고친다.
- 단계 이름 "단위·세트 확인" → "과목 연결". 안내 문장: "문서의 각 부분을 어느 능력단위에 넣을지 골라 주세요."
- 대조표는 숫자가 모두 맞으면 한 줄 요약("정답표의 문제 수와 찾은 문제 수가 같아요")만 보이고, 어긋난 구간만 펼쳐 보여 준다.
- 영문 코드나 내부 구간 종류명이 보이면 한국어로 바꾼다.

## 3. 변경 사항

### 3.1 HTTP 접속 오류 수정 (프런트)

- `src/utils/request-key.ts` 신규
  ```ts
  /** 등록 요청 키. HTTPS·localhost가 아니어도 동작해야 한다. */
  export function createRequestKey(): string {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
    const bytes = new Uint8Array(16);
    if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
    else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  ```
  `crypto.getRandomValues`는 보안 컨텍스트가 아니어도 쓸 수 있다.
- `src/utils/clipboard.ts` 신규 — `copyText(text): Promise<boolean>`. `navigator.clipboard`가 있으면 쓰고, 없거나 실패하면 화면 밖 `textarea`를 만들어 `document.execCommand("copy")`로 복사한다. 결과에 따라 "복사했어요"/"복사하지 못했어요. 내려받기를 이용해 주세요" 토스트.
- 프런트 전체에서 `crypto.randomUUID`, `navigator.clipboard` 직접 호출을 위 함수로 바꾼다(현재 각 1곳).

### 3.2 백엔드 (목록·상세 API 소폭 확장)

`jei-cbt/src/admin/question-import/admin.question-import-review.service.ts`

- 목록(`GET /:id/items`)에 `bucket=todo|later|done|skipped` 조건 추가. 기존 조건(`reviewStatus`, `issue`, `dup` 등)은 그대로 둔다.
- `counts`에 추가: `todo`, `todoClean`(지금의 `clean`과 같은 기준), `later`, `waiting`(APPROVED), `registered`, `done`(= waiting + registered), `skipped`(EXCLUDED + 등록할 수 없는 문제), `supportedTotal`(등록할 수 있는 문제 전체). 기존 키는 유지한다.
- 상세(`GET /:id/items/:itemId`)에 `?bucket=`을 받아 **그 묶음 안에서의** `prevId`, `nextId`, `position { index, total }`를 돌려준다. `bucket`이 없으면 지금처럼 동작한다. 구현 전에 현재 `prevId/nextId` 계산 코드를 읽고 같은 방식(문서 순서)으로 확장한다.
- 묶음 판정은 서비스의 함수 하나(`bucketOf(item)`)로 두고 목록·개수·상세가 모두 이것을 쓴다.
- (선택) 같은 파일 재업로드 경고를 HTTP에서도 살리려면, 추출 단계에서 파일 해시가 비어 있을 때 서버가 계산해 `fileSha256`에 채우고 작업 상세에 `duplicateOfJobId`를 내려준다. 프런트는 분석 현황 화면에 "같은 파일로 만든 가져오기가 이미 있어요 [열기]"를 보여 준다.
- DTO와 스펙을 함께 고친다. **엔티티·DB 변경 없음.**

### 3.3 프런트 파일

`jei-cbt-frontend/src/app/admin/(auth)/question-imports/_components/` 기준.

| 파일 | 작업 | 내용 |
|---|---|---|
| `review/review-labels.ts` | CREATE | 2.2의 표기 전부 |
| `review/review-checks.ts` | CREATE | `buildChecks(item)` 순수 함수(2.6) |
| `review/ReviewScreen.tsx` | CREATE | 검토 화면 전체 조립(기존 `ReviewStep` 대체) |
| `review/ReviewTopBar.tsx` | CREATE | 진행 문장, 진행 막대, 묶음 칩, 문제 목록·도움말 버튼 |
| `review/BulkConfirmBanner.tsx` | CREATE | 한 번에 확인 |
| `review/ReviewChecks.tsx` | CREATE | "확인할 것" 카드 |
| `review/ReviewSource.tsx` | CREATE | 원본(기존 `SourcePanel`의 원문 부분, 나누기 모드) |
| `review/ReviewResult.tsx` | CREATE | 학생에게 보일 모습(기존 `ItemPreview` 대체, 보기 눌러 정답 지정) |
| `review/AnswerSheetDialog.tsx` | CREATE | 정답표 보기(기존 `SourcePanel`의 정답 근거 부분) |
| `review/DuplicateCompareDialog.tsx` | CREATE | 비교 보기(기존 `DuplicatePanel`) |
| `review/ItemListSheet.tsx` | CREATE | 문제 목록 패널(검색, 묶음별 목록) |
| `review/ReviewActions.tsx` | CREATE | 결정 버튼 줄과 꺼진 이유 |
| `review/StructureMenu.tsx` | CREATE | 문제 구성 고치기(기존 `ItemOperationsMenu`) |
| `review/RegisterBar.tsx` | CREATE | 등록 막대와 대화상자(기존 `CommitStep`의 등록 로직) |
| `review/ReviewGuide.tsx` | CREATE | 처음 안내와 도움말 |
| `ImportStepper.tsx` | UPDATE | 2단계로, 검토 단계에 `ReviewScreen` |
| `ImportProgress.tsx` | UPDATE | 완료·만료 작업은 요약과 등록 내역만. 머리말 더보기에 "이 가져오기 끝내기" |
| `ItemEditor.tsx` | UPDATE | Sheet 안에서 열리도록, 라벨 정리 |
| `UnsupportedTable.tsx` | UPDATE | `copyText` 사용, "등록 안 함" 묶음 안에서 쓰이도록 문구 정리 |
| `CommitHistory.tsx` | UPDATE | "회차" → "N번째 등록" |
| `SectionUnitStep.tsx` | UPDATE | 2.9 문구 |
| `ReviewStep.tsx`, `SourcePanel.tsx`, `DuplicatePanel.tsx`, `ItemOperationsMenu.tsx`, `ItemPreview.tsx`, `CommitStep.tsx` | DELETE | 새 컴포넌트로 옮긴 뒤 삭제(남은 참조가 없는지 `tsc`로 확인) |
| `src/lib/store/stores/question-import-review-store.ts` | UPDATE | `filter` → `bucket`, `phase`는 1·2만 |
| `src/lib/http/apis/dtos/admin/question-import/review.ts` | UPDATE | `bucket`, 새 `counts`, `position` 타입. `reviewLabels`/`answerLabels`는 `review-labels.ts`로 이동 |
| `src/lib/http/apis/admin/question-import.ts` | UPDATE | 상세 조회에 `bucket` 전달 |
| `src/utils/request-key.ts`, `src/utils/clipboard.ts` | CREATE | 3.1 |

## Patterns to Mirror

| Category | Source | Pattern |
|---|---|---|
| 데이터 조회 | `_components/ReviewStep.tsx:93-98` | `useSWR(key, importGet)`, 상세는 `revalidateOnFocus: false` |
| 변경 요청 | `_components/ReviewStep.tsx:131-142` | `importMutate(path, "post", body)` 후 `active.mutate(result, { revalidate: false })`, `list.mutate()` |
| 오류 표시 | `_components/ReviewStep.tsx:144-146` | `toast.error((error as Error).message)` (sonner) |
| 대화상자 | `_components/CommitStep.tsx:361-398` | `components/ui/dialog`의 `Dialog`/`DialogContent`/`DialogTitle`/`DialogDescription` |
| 옆 패널 | `src/components/ui/sheet` | shadcn `Sheet`(있는지 먼저 확인. 없으면 `Dialog`로 대체하고 계획과 다른 점을 보고서에 적는다) |
| 패널 스타일 | `_components/ImportPage.tsx:18-19` | `importPanel` 클래스, `cn()` |
| 좁은 화면 대응 | `_components/ReviewStep.tsx:250,293` | 컨테이너 쿼리 `@container/review`, `@min-[65rem]/review:` |
| 요청 재시도 보관 | `_components/CommitStep.tsx:87-105` | `sessionStorage`에 대기 요청 보관, 실패해도 메모리 값 유지 |
| 백엔드 목록 조건 | `admin.question-import-review.service.ts:152-182` | 메모리에서 필터와 개수 계산 |
| 백엔드 테스트 | `jei-cbt/src/admin/question-import/*.spec.ts` | Jest, 소스 옆 spec |

프런트에는 테스트 러너가 없다(기존 관례). `review-checks.ts`와 `request-key.ts`는 순수 함수로 두어 나중에 테스트를 붙일 수 있게 한다.

## Tasks

### Task 1: HTTP 접속 오류 수정
- **Action**: 3.1의 `request-key.ts`, `clipboard.ts`를 만들고 호출부를 바꾼다. 이 단계에서는 기존 `CommitStep`/`UnsupportedTable`에 먼저 적용해 **등록이 바로 되게** 한다.
- **Validate**: `npx tsc --noEmit`, `npm run lint`. `http://192.168.0.7:3001`로 열어 "등록"과 "복사"가 오류 없이 동작.

### Task 2: 백엔드 묶음(bucket) 지원
- **Action**: 3.2의 `bucketOf`, 목록 `bucket` 조건, 새 `counts`, 상세의 묶음 내 `prevId/nextId/position`.
- **Mirror**: 기존 목록 필터 방식.
- **Validate**: 리뷰 서비스 spec에 묶음 분류·개수·이전/다음 케이스 추가. `npm test -- --runInBand`, `npm run build`, `npm run lint`.

### Task 3: 표기와 확인할 것 로직
- **Action**: `review-labels.ts`, `review-checks.ts`. 2.2와 2.6의 표를 옮기되, 백엔드의 실제 코드와 대조해 빠진 것을 채운다.
- **Validate**: `tsc`. 모든 `unsupportedReason`·이슈 코드·유사 등급에 문구가 있고, 없는 코드는 백엔드 `message`로 대체되는지 코드로 확인.

### Task 4: 검토 화면 뼈대
- **Action**: `ReviewScreen`, `ReviewTopBar`, `ReviewSource`, `ReviewResult`(읽기 전용부터), `ReviewActions`, 스토어의 `bucket` 전환, `ImportStepper` 2단계.
- **Validate**: 원본과 결과가 2단으로 보이고 블록 번호·그림 번호·영문 코드·신뢰도가 화면에 없음. 묶음 전환과 이전/다음, "N개 중 M번째"가 맞음.

### Task 5: 확인할 것 카드와 그 자리 해결
- **Action**: `ReviewChecks`, `AnswerSheetDialog`, `DuplicateCompareDialog`, 결과에서 보기를 눌러 정답 지정, 정답 충돌 값 선택, 과목 선택.
- **Validate**: 정답 없음·정답 충돌·비슷한 문제·등록할 수 없는 문제 각각에서 화면을 옮기지 않고 해결되고, 해결 전에는 "맞아요" 옆에 이유가 보임.

### Task 6: 한 번에 확인, 문제 목록, 안내
- **Action**: `BulkConfirmBanner`, `ItemListSheet`, `ReviewGuide`.
- **Validate**: 한 번에 확인 후 확인 필요 개수가 줄고 확인 완료로 옮겨 감. 문제 목록에서 검색해 이동 가능.

### Task 7: 등록 막대와 내역
- **Action**: `RegisterBar`(등록 대화상자, 500개 단위 분할, 대기 요청 자동 재확인), 등록 내역 접힘, "이 가져오기 끝내기" 이동. `CommitStep` 삭제.
- **Validate**: 확인 완료 문제를 같은 화면에서 등록. 등록 직후 버튼을 다시 눌러도 중복 등록되지 않음. 네트워크를 끊어 응답을 놓친 뒤 새로고침하면 자동으로 결과가 확인됨.

### Task 8: 고치기 패널과 문제 구성 고치기
- **Action**: `ItemEditor`를 Sheet로, 라벨 정리. `StructureMenu`(대화상자, 그림 미리보기 선택, 나누기 모드). `window.prompt/confirm` 제거.
- **Validate**: `question-imports` 폴더에서 `window.prompt`, `window.confirm` 검색 결과가 없음. 나누기·합치기·그림 이동이 대화상자로 동작.

### Task 9: 과목 연결 문구와 정리
- **Action**: 2.9. 옛 컴포넌트 삭제, 안 쓰는 타입·라벨 제거.
- **Validate**: 아래 Validation 전체.

## Validation

```bash
# 백엔드
cd jei-cbt
npm run build
npm run lint
npm test -- --runInBand

# 프런트
cd ../jei-cbt-frontend
npm run lint
npx tsc --noEmit
npm run build
```

화면 점검(사용자가 띄워 둔 개발 서버 `http://192.168.0.7:3001`에서):
1. 가져오기 작업을 열어 과목 연결 → 문제 확인으로 들어간다.
2. 한 번에 확인 → 확인 필요 문제를 "맞아요/나중에/등록 안 함"만으로 끝까지 본다.
3. 정답 없는 문제, 정답 충돌 문제, 비슷한 문제를 각각 "확인할 것" 카드에서 해결한다.
4. 같은 화면에서 등록하고, 등록 내역과 문제 조회 화면에서 확인한다.
5. 나중에 묶음의 문제를 확인 완료로 바꿔 두 번째 등록을 한다.
6. 등록 안 함 묶음에서 등록할 수 없는 문제 목록을 복사·내려받는다.

## 구현 시 지킬 것

- **커밋하지 않는다.** 브랜치도 바꾸지 않는다. 변경은 작업 트리에 둔다.
- 사용자가 띄워 둔 개발 서버를 끄거나 다시 시작하지 않는다. 이 계획은 DB 스키마를 바꾸지 않는다. 엔티티를 고쳐야 할 것 같으면 고치지 말고 보고서에 적는다.
- API와 DB의 상태값·경로는 유지한다. 바꾸는 것은 화면 표기와 3.2의 추가 항목뿐이다.
- 기존 기능(수동 등록, 엑셀, 학습자 화면)은 건드리지 않는다.
- 끝나면 `jei-cbt/docs/question-import-report.md`에 "검토 화면 개선" 절을 추가해 한 일, 검증 결과, 확인하지 못한 것, 계획과 다르게 한 곳을 적는다.

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| 검토 화면을 새로 만들면서 기존 동작(버전 충돌 처리, 저장 안 한 수정 경고, 서명 URL 재발급)이 빠짐 | 중 | 옛 컴포넌트를 지우기 전에 기능 목록을 대조. `SignedImage`, `onDirty`, `version` 처리는 그대로 재사용 |
| 보기를 눌러 정답이 바뀌는 것이 실수를 부름 | 중 | 누를 때마다 "정답을 ②로 바꿨어요 [되돌리기]" 토스트, 정답 줄을 항상 표시, 등록됨 문항은 누를 수 없음 |
| 한 번에 확인으로 틀린 문항이 섞여 등록됨 | 중 | 기준을 대화상자에서 설명, 등록 전 되돌리기 가능, 기준은 지금 서버의 `clean` 판정 그대로(정답 근거 일치·유사 없음·신뢰도 0.85 이상) |
| 묶음 안에서의 이전/다음이 승인 직후 어긋남 | 중 | 승인 전에 받아 둔 `nextId`로 이동, 이동 후 목록·개수 재조회 |
| 문항별 등록 대상 선택이 없어져 불편 | 낮 | "다시 확인하기"/"나중에 볼게요"로 뺄 수 있음을 등록 대화상자에 안내 |
| `Sheet` 등 필요한 UI 컴포넌트가 없음 | 낮 | 먼저 `src/components/ui` 확인, 없으면 `Dialog`로 대체하고 보고 |
| 쉬운 표기 때문에 용어가 기존 문서와 달라짐 | 낮 | 표기는 `review-labels.ts` 한 곳에 모아 나중에 바꾸기 쉽게 함 |

## Acceptance

- [ ] `http://192.168.0.7:3001`(HTTP, IP 접속)에서 문제 등록과 목록 복사가 오류 없이 된다.
- [ ] 검토 화면에 블록 번호, 그림 번호, 영문 코드(`LISTENING_VIDEO` 등), "AI 신뢰도"가 보이지 않는다.
- [ ] 평소에 보이는 버튼은 이전 문제, 문제 구성 고치기, 등록 안 함, 나중에 볼게요, 맞아요, 고치기, 문제 목록, 도움말, 등록하기뿐이다.
- [ ] 버튼을 누를 수 없을 때는 항상 그 이유가 버튼 옆에 적혀 있다.
- [ ] 정답 확정과 비슷한 문제 결정이 "확인할 것" 카드와 결과 영역에서 끝난다(다른 탭·단계로 가지 않는다).
- [ ] 확인 완료한 문제를 같은 화면에서 등록할 수 있고, 별도 "등록 목록" 단계가 없다.
- [ ] 검토 화면에서 `window.prompt`/`window.confirm`을 쓰지 않는다.
- [ ] 백엔드 테스트·빌드·린트와 프런트 린트·타입 검사·빌드가 통과한다.
- [ ] DB 스키마 변경이 없다.

---

# Part B: 등록할 수 없는 문항을 기존 유형으로 바꿔 등록

## B1. 배경과 조사 결과

지금은 끌어다 놓기·펼쳐지는 선택지 문항을 전부 "등록할 수 없는 문제"로 분류한다. 사용자가 실제 결과를 보고 "연결형이나 선다형으로 옮기면 되지 않느냐"고 제안했고, 샘플을 그림까지 열어 확인한 결과 **대부분 기존 유형으로 옮길 수 있다.**

샘플 공개집에서 정답이 보기 번호(1~5)가 아닌 문항은 26개다(회차별 정답표 기준).

| 원래 방식 | 샘플 문항 | 옮길 유형 | 수 |
|---|---|---|---|
| 빈칸 ㉠㉡㉢에 보기를 끌어다 놓기, 보기 수 = 빈칸 수 | 1회 국어 29, 수리 20 / 2회 국어 27·37, 영어 18, 수리 10, 문제해결 13 | 연결형(MATCHING) | 7 |
| 빈칸 하나에 보기 중 하나를 끌어다 놓기 | 1회 영어 27 | 선다형 | 1 |
| 대상 하나를 여러 자리 중 한 곳에 놓기 | 1회 수리 28 (P 사원 → ㉠/㉡/㉢, 정답 ㉠) | 선다형(보기 = 자리 표시) | 1 |
| 여러 대상 중 하나에 스티커 놓기 | 2회 수리 30 (정답 "B사 제품") | 선다형(보기를 그림에서 읽음) | 1 |
| 펼쳐지는 선택지 하나 | 1회 영어 26 (Economy) / 2회 국어 48 (단가), 영어 17 (Credit Card) | 선다형(보기 = 펼침 목록) | 3 |
| 보기가 빈칸보다 많은 끌어 놓기 | 1회 국어 43 (보기 4, 빈칸 3), 문제해결 23 (보기 4, 빈칸 2) | 이번에는 등록 불가 유지(B2 R7) | 2 |
| 펼쳐지는 선택지 여러 개 | 2회 문제해결 5 (용량·총 수량·가격) | 이번에는 등록 불가 유지(B2 R7) | 1 |
| 낱말·숫자를 직접 쓰기 | 1회 국어 50, 영어 49·50, 수리 37·50 / 2회 국어 44, 영어 27·41, 수리 20·40 | 단답형(이미 지원, 정답 처리 보완 필요) | 10 |

듣기 문항과 겹치는 것은 계속 등록할 수 없다(음성·동영상이 필요하므로). 위 문항 중 어느 것이 듣기와 겹치는지는 확인하지 않았다.

**문서 구조에서 확인한 사실**
- `<보기>`의 보기는 전부 **글자가 든 작은 그림**이다(예: `image25` = "가맹점 수 확대에 관한 건"). 글자는 문서에 텍스트로 없으므로 Codex가 그림을 읽어야 한다.
- 정답표에는 정답인 보기의 글이 그대로 적혀 있다(예: `㉠: 판매 수수료 조정에 관한 건, ㉡: …`). → **그림에서 읽은 글자를 정답표와 대조해 검증할 수 있다.**
- `<보기>`는 `표 1×1 → 표 1×2 → [묶음 도형("보기" 제목) | 보기 그림이 든 표]` 구조다.
- 펼쳐지는 선택지 문항은 그림이 2~3장이고 마지막 그림이 펼쳐진 목록이다(예: `image72` = Type ▾ / Economy / Regular / Express / Next day).

**함께 찾은 문제 3가지**

| # | 문제 | 근거 | 영향 |
|---|---|---|---|
| F1 | **빈칸 표시가 사라지는 그림** — 그림 위에 ㉠㉡㉢ 글상자를 얹은 묶음 개체를 추출기가 그림과 글상자로 따로 떼어 낸다 | 묶음 개체 구성 = `pic` 1개 + `rect` 2~3개(각 rect에 `offset`과 글자). `hwpx.extractor.ts:302-309`는 container의 자식을 평탄화. 해당: 1회 수리 28(`image151`), 국어 43(`image40`), 문제해결 23(`image219`), 2회 영어 18(`image277`) | 학생이 어디가 ㉠인지 볼 수 없다. 연결형·선다형으로 바꿔도 풀 수 없는 문제가 된다 |
| F2 | **단답형 정답이 잘못 들어간다** — `isit(visit)`, `nvitation(Invitation)`, `hange(change)`, `oon(soon)`, `이전, 이사`를 통째로 한 정답으로 넣는다 | `answer-matcher.ts:57-103` `parseAnswerValue`는 `(유사정답: …)` 형식만 나눈다 | 학생이 "visit"을 써도 오답 처리된다. 샘플 5문항 |
| F3 | **구간 이름에 회차가 없다** — 검토 화면에 "(1) 의사소통 국어 문항 · 29번"으로 나와 1회차인지 2회차인지 알 수 없다 | 문서 소제목을 그대로 label로 씀 | 두 회차의 같은 번호를 구분할 수 없다 |

## B2. 변환 규칙

원칙
1. **AI는 유형과 보기·정답만 정한다.** 발문과 자료의 글은 고치지 않는다(기존 원칙 유지).
2. 그림에서 읽은 글자는 **정답표의 글로 검증**하고, 일치하면 정답표의 글(타이핑된 원문)을 쓴다.
3. 검증에 실패하면 **바꾸지 않고 등록할 수 없는 문제로 둔다.** 잘못 옮기는 것보다 옮기지 않는 편이 낫다.
4. 바뀐 문항은 반드시 사람이 확인한다(경고 이슈를 붙여 "한 번에 확인" 대상에서 빠지게 한다).

| 규칙 | 조건 | 결과 | 서버 검증(실패 시 등록 불가 유지) |
|---|---|---|---|
| R1 빈칸 채우기 → 연결형 | 빈칸 2개 이상, 보기 수 = 빈칸 수, 보기를 한 번씩만 사용 | `MATCHING`. 왼쪽 = 빈칸 표시(`㉠`), 오른쪽 = 보기 글 | 정답표의 빈칸별 글이 읽은 보기와 1:1로 대응(정규화 후 일치 또는 유사도 0.9 이상). 빈칸 표시가 문제 그림에 보임(F1 해결 전제) |
| R2 빈칸 하나 → 선다형 | 빈칸 1개, 보기 2개 이상 | `MULTIPLE_CHOICE`. 보기 = 보기 글, 정답 = 정답표와 일치하는 보기 | 정답표 글이 보기 중 정확히 하나와 대응 |
| R3 자리 고르기 → 선다형 | 대상 1개를 표시된 자리 중 한 곳에 놓음 | `MULTIPLE_CHOICE`. 보기 = 자리 표시(㉠, ㉡, ㉢), 정답 = 정답표의 표시 | 정답표 값이 자리 표시 중 하나. 자리 표시가 문제 그림에 보임 |
| R4 대상 고르기 → 선다형 | 여러 대상 중 하나를 고름(스티커, 클릭) | `MULTIPLE_CHOICE`. 보기 = 자료 그림에서 읽은 대상 이름 | 정답표 글이 보기 중 정확히 하나와 대응. 보기 2개 이상. `OPTION_TEXT_FROM_IMAGE` 경고 |
| R5 펼침 목록 하나 → 선다형 | 펼쳐지는 선택지 1개 | `MULTIPLE_CHOICE`. 보기 = 목록의 항목(머리 줄 "Type ▾" 같은 제목 제외), 정답 = 정답표와 일치하는 항목 | 정답표 글이 항목 중 정확히 하나와 대응. 목록 그림은 문제 사진에서 뺌 |
| R6 단답 정답 정리 | 단답형 | 아래 B3.5 | |
| R7 여러 문항으로 나눠야 하는 경우 | 보기 수 > 빈칸 수, 또는 펼침 목록 여러 개 | **이번에는 등록할 수 없는 문제로 유지.** 이유를 쉬운 말로 표시("보기가 빈칸보다 많아 연결형으로 옮길 수 없어요" / "고르는 칸이 여러 개라 한 문제로 옮길 수 없어요") | 후속 선택 작업 B6 |
| R8 글자를 못 읽은 보기 | 그림의 글자를 읽지 못함(`legible=false`) | 선다형(R2·R5)이면 **보기를 그림 그대로** 사용(`content` = 마커, `assetId` = 보기 그림). 연결형(R1)은 그림 보기를 지원하지 않으므로 등록 불가 유지 | |

기본값으로 정한 것(사용자가 정해 달라고 한 부분)
- **R7은 이번 범위에서 변환하지 않는다.** 샘플 372문항 중 3문항뿐이고, 지금 연결형은 "남는 보기"를 담을 수 없다(채점이 `짝 수 = 답한 짝 수`를 요구: `app.question-shared.service.ts:218-232`, 엑셀도 `왼쪽 수 × 2 = 전체 수`를 요구: `question-excel.codec.ts:344-349`). 억지로 넣으면 채점과 엑셀이 깨진다. 나누어 등록하는 방식은 B6에 설계만 두고 기본으로 끈다.
- **발문의 "끌어다 놓으시오" 같은 문장은 자동으로 바꾼다(사용자 확정).** AI가 아니라 서버가 정해진 치환 규칙으로만 바꾸고, 검토 화면에서 원문으로 되돌릴 수 있다(B3.4의 9번, B4).

사용자 확정(2026-11-25): R7의 3문항은 등록할 수 없는 문제로 유지 / 발문 문장은 자동으로 바꿈 / 그림에서 읽은 보기는 글자로 넣고 경고 / 단답 정답 오류가 있는 문제는 테스트로만 등록했으므로 **이미 등록된 문제를 정정하는 작업은 하지 않는다.**
- **보기 글은 글자로 옮기는 것을 기본**으로 하고(검색·유사 문제 검사에 필요), 읽지 못했을 때만 그림 보기로 둔다.

## B3. 파이프라인 변경

엔티티의 enum 값을 늘리지 않는다(= DB 변경 없음). 새 단계의 체크포인트·사유·그림 종류는 아래처럼 기존 값을 재사용한다.

### B3.1 추출기: 묶음 개체를 한 장으로 합치기 (F1)

`jei-cbt/src/admin/question-import/extract/hwpx.extractor.ts`
- `container`가 **그림 1개 + 글자가 든 글상자 1개 이상**으로 이루어져 있으면 자식을 따로 내보내지 말고 **한 장의 그림으로 합성**한다(`@napi-rs/canvas`, 표 렌더러와 같은 폰트).
  - 바탕: 그림을 container 크기에 맞춰 그림.
  - 글상자: 각 `rect`의 `offset`과 크기를 container 좌표 비율로 환산해 흰 바탕 + 붉은 테두리 상자를 그리고 글자를 가운데에 쓴다. 크기 속성(`orgSz`/`curSz`/`sz` 중 어느 것에 값이 있는지)은 구현 시 실제 XML을 읽어 확인한다.
  - 합성 그림은 새 asset으로 저장하되 `kind`는 기존 `EMBEDDED`를 쓰고 `sourceRef`에 `{ composite: true, binItemId, labels: ['㉠','㉡','㉢'] }`를 남긴다.
- IR에는 그림 블록 하나로 넣고 `overlayLabels: string[]`을 붙인다. 글상자를 별도 `box` 블록으로 내보내지 않는다.
- 직렬화(`ir.serializer.ts`): `[b77|IMG a12 449x170 labels=㉠,㉡,㉢]`.
- 그 밖의 묶음 개체(그림이 없거나 여러 장)는 지금처럼 처리한다.
- "보기" 제목만 든 묶음 도형은 내용이 없으므로 지금처럼 글상자로 둔다.

### B3.2 문항 분리(SEGMENT) 확장

`ai/schemas/segment.schema.json`의 문항에 **`task` 객체를 필수 항목으로 추가**한다.

```jsonc
"task": {
  "type": "object",
  "properties": {
    "kind": { "type": "string",
      "enum": ["none", "fill_slots", "fill_one", "place_one", "pick_target", "dropdown", "multi_dropdown"] },
    "slotLabels": { "type": "array", "items": { "type": "string" } },
    "optionRefs": { "type": "array", "items": { "type": "string" } },
    "listRefs":   { "type": "array", "items": { "type": "string" } }
  },
  "required": ["kind", "slotLabels", "optionRefs", "listRefs"],
  "additionalProperties": false
}
```

`ai/prompts/segment.md`에 아래 문단을 **추가**한다(기존 4번째 줄의 "콤보박스, 드래그앤드롭 … 표시하세요"를 대체).

```text
보기를 끌어다 놓거나 펼쳐지는 목록에서 고르는 문항은 interaction을 drag_drop 또는 combo_box로 표시하고 task를 채우세요. 그 밖의 문항은 task.kind를 none으로 하고 나머지는 빈 배열로 두세요.
- task.kind
  · fill_slots: 빈칸이 둘 이상이고 보기를 하나씩 끌어다 넣는다.
  · fill_one: 빈칸이 하나이고 보기 중 하나를 끌어다 넣는다.
  · place_one: 대상 하나(사람, 스티커 등)를 표시된 여러 자리 중 한 곳에 놓는다.
  · pick_target: 여러 대상 중 하나를 고른다(스티커 붙이기, 클릭).
  · dropdown: 펼쳐지는 선택지가 하나다.
  · multi_dropdown: 펼쳐지는 선택지가 둘 이상이다.
- task.slotLabels: 빈칸이나 자리를 가리키는 표시(㉠, ㉡, ⓐ …)를 원문 순서대로 적으세요. 그림 블록에 labels=… 가 있으면 그것을 쓰고, 문서에서 확인할 수 없으면 빈 배열로 두세요.
- task.optionRefs: <보기> 상자 안의 보기를 하나씩 가리키는 블록 ID를 원문 순서대로 적으세요. 보기가 그림이면 그 그림 블록의 ID입니다. 이 블록들은 materials와 choices에 넣지 마세요.
- task.listRefs: 펼쳐지는 목록의 내용을 보여 주는 블록 ID를 목록마다 하나씩 적으세요. 이 블록들도 materials에 넣지 마세요.
- "보기"라는 제목만 든 글상자와 빈칸 표시만 든 글상자는 자료가 아닙니다. materials에 넣지 마세요.
- 끌어다 놓는 대상이 하나뿐이고 그 그림이 <보기>에 있으면(place_one) 그 그림도 optionRefs에 넣으세요.
발문이 "쓰시오"로 끝나고 보기가 없으면 short_text입니다. 빈칸이 그림 안에 있어도 같습니다.
```

### B3.3 새 단계 CONVERT (문항별, 그림 첨부)

대상: `task.kind`가 `none`이 아니고 듣기(음성·동영상)·선행 의존이 아닌 문항. **문항 하나당 Codex 호출 1회**이며 그 문항의 그림만 첨부한다(자료 그림 → 보기 그림 → 목록 그림 순서). 샘플 기준 약 16회.

- 실행 위치: ANSWERS 다음, ASSEMBLE 앞(정답표 원문이 있어야 하므로).
- 체크포인트: `question_import_chunk`에 **`stage='SEGMENT'`, `chunkIndex = 100000 + 문항 순번`** 으로 저장한다(enum에 새 값을 추가하지 않기 위해 기존 값을 재사용. 상수로 정의하고 주석으로 남긴다).
- 진행률 단계 이름: 화면에는 "문항 유형 맞추기"로 표시(`ImportProgress`의 단계 목록에 추가. `job.stage` 문자열 컬럼이라 스키마 변경 없음).
- 신규 파일: `ai/prompts/convert.md`, `ai/schemas/convert.schema.json`, `ai/convert-pass.ts`(또는 `ai-pass.service.ts`에 메서드 추가).
- PDF 문서도 같은 단계를 쓴다. 그림 대신 문항 영역을 잘라 낸 그림을 첨부한다.

입력 프롬프트 형식(공통 머리말 뒤에 붙음):

```text
<question number="29" region="1회차 의사소통 국어">
<stem>틴업 치킨 기획 팀에서 근무하는 이루리 씨가 팀장의 지시에 따라 안내문을 작성하였다. <보기>에서 ㉠~㉢에 들어갈 적절한 내용을 골라 끌어다 놓으시오.</stem>
<material>팀장 : 이루리 씨, 틴업 치킨의 202X년 지점 관리 계획과 … 적어 주시면 돼요.</material>
<task kind="fill_slots" slots="㉠,㉡,㉢" options="3" lists="0" />
<answer-key>㉠: 판매 수수료 조정에 관한 건, ㉡: 법적 업무 지원 방안에 관한 건, ㉢: 가맹점 수 확대에 관한 건</answer-key>
<images>1: 자료 / 2: 보기 1 / 3: 보기 2 / 4: 보기 3</images>
</question>
```

`ai/prompts/convert.md` 전문:

```text
컴퓨터 화면에서 보기를 끌어다 놓거나 펼쳐지는 목록에서 고르는 문항 하나를, 선택지를 누르거나 짝을 잇는 방식의 문제로 옮깁니다.
<question> 안에는 발문, 자료 글, 빈칸 표시, 정답표에 적힌 정답 원문이 있고, 첨부한 그림의 순서와 역할은 <images>에 적혀 있습니다.

1. 그림의 글자 읽기
- 보기 그림과 목록 그림에 적힌 글자를 한 글자도 바꾸지 말고 그대로 읽어 options에 적으세요. 맞춤법, 띄어쓰기, 대소문자, 문장부호를 고치지 마세요. 여러 줄이면 공백 하나로 이으세요.
- 펼쳐지는 목록의 맨 위 제목 줄(예: "Type ▾")은 보기가 아닙니다. 넣지 마세요.
- 글자가 흐리거나 잘려 확실하지 않으면 legible을 false로 하고 읽힌 데까지만 적으세요. 짐작으로 채우지 마세요.
- 보기가 글자가 아니라 그림(사진, 도형)이면 text를 빈 문자열로, legible을 false로 하세요.

2. 정답 대조
- <answer-key>의 내용과 읽은 보기를 대조해 어느 보기가 정답인지 정하세요. 정답표에 없는 내용을 추측해 정답으로 만들지 마세요.
- 정답표의 글과 보기의 글이 띄어쓰기나 문장부호만 다르면 같은 것으로 봅니다. 뜻이 비슷하다는 이유로 같다고 보지 마세요.

3. decision 고르기
- matching: 빈칸이 둘 이상이고, 보기 수가 빈칸 수와 같고, 보기가 한 번씩만 쓰일 때. slots에 빈칸 표시를 원문 순서대로, pairs에 빈칸 표시와 보기 번호(1부터)를 정답표대로 짝지으세요.
- single_choice: 고를 수 있는 것이 여럿이고 정답이 그중 하나일 때. choices에 고를 수 있는 것을 원문 순서대로 적고 answerIndexes에 정답 번호(1부터)를 적으세요.
  · 빈칸 하나에 보기 하나를 넣는 문항: choices는 보기입니다.
  · 대상 하나를 여러 자리 중 한 곳에 놓는 문항: choices는 자리 표시(㉠, ㉡ …)입니다. 자리 표시가 자료 그림에 보이지 않으면 unsupported입니다.
  · 여러 대상 중 하나를 고르는 문항: choices는 자료 그림에 적힌 대상의 이름입니다. 그림에 이름이 적혀 있지 않으면 unsupported입니다.
  · 펼쳐지는 목록이 하나인 문항: choices는 목록의 항목입니다.
- split: 보기가 빈칸보다 많거나 펼쳐지는 목록이 둘 이상일 때. parts에 빈칸(목록)마다 이름, 고를 수 있는 것, 정답 번호를 적으세요.
- unsupported: 위 어디에도 맞지 않을 때, 정답표와 보기를 대조할 수 없을 때, 풀이에 필요한 내용이 그림에 보이지 않을 때. reason에 이유를 한 문장으로 적으세요.

4. 하지 않는 일
- 발문과 자료의 글을 고치거나 요약하지 않습니다. 이 단계에서는 유형과 보기, 정답만 정합니다.
- 원문에 없는 보기를 만들어 넣지 않습니다.
- 확신이 없으면 unsupported를 고르고 confidence를 낮추세요. 잘못 옮기는 것보다 옮기지 않는 편이 낫습니다.

쓰지 않는 항목은 빈 배열로 두세요.
```

`ai/schemas/convert.schema.json`(strict 규칙: 모든 속성 required, `additionalProperties: false`):

```jsonc
{ "type": "object",
  "properties": {
    "decision": { "type": "string", "enum": ["matching", "single_choice", "split", "unsupported"] },
    "reason": { "type": ["string", "null"] },
    "options": { "type": "array", "items": { "type": "object",
      "properties": { "image": { "type": "integer" },        // <images>의 번호
                      "text": { "type": "string" }, "legible": { "type": "boolean" } },
      "required": ["image", "text", "legible"], "additionalProperties": false } },
    "slots": { "type": "array", "items": { "type": "string" } },
    "pairs": { "type": "array", "items": { "type": "object",
      "properties": { "slot": { "type": "string" }, "option": { "type": "integer" } },
      "required": ["slot", "option"], "additionalProperties": false } },
    "choices": { "type": "array", "items": { "type": "object",
      "properties": { "text": { "type": "string" }, "option": { "type": ["integer", "null"] } },
      "required": ["text", "option"], "additionalProperties": false } },
    "answerIndexes": { "type": "array", "items": { "type": "integer" } },
    "parts": { "type": "array", "items": { "type": "object",
      "properties": { "label": { "type": "string" },
                      "choices": { "type": "array", "items": { "type": "string" } },
                      "answerIndex": { "type": "integer" } },
      "required": ["label", "choices", "answerIndex"], "additionalProperties": false } },
    "confidence": { "type": "number" },
    "notes": { "type": ["string", "null"] } },
  "required": ["decision", "reason", "options", "slots", "pairs", "choices", "answerIndexes", "parts", "confidence", "notes"],
  "additionalProperties": false }
```

### B3.4 조립 단계의 검증과 초안 구성

`assemble/` 아래에 `interaction-converter.ts`를 새로 두고 `assembler.ts`의 `reasonFor`(148-171행)에서 호출한다. **AI의 결정을 그대로 믿지 않고 서버가 다시 확인한다.**

1. 정답표 원문을 `빈칸 표시 → 글`로 분해한다(`㉠: 글, ㉡: 글` / `㉠ 글, ㉡ 글` / `ⓐ: …` 형식. 구분자는 표시 문자의 위치로 자른다. 쉼표로 자르지 않는다 — 글 안에 쉼표가 있을 수 있다).
2. **matching**: 빈칸 표시 집합 = 정답표의 표시 집합 = `task.slotLabels`(있을 때)인지, 정답표의 글마다 정확히 하나의 보기 글과 대응하는지(정규화 후 일치 또는 문자 2-gram Dice 0.9 이상), 보기 수 = 빈칸 수인지 확인한다. 통과하면 초안을 `MATCHING`으로 만들고 **오른쪽 글은 정답표의 글**을 쓴다. AI의 `pairs`가 서버가 계산한 짝과 다르면 `CONVERT_PAIR_MISMATCH` 경고를 붙인다(서버 계산을 따른다).
3. **single_choice**: 보기 2개 이상, 정답표 글(또는 자리 표시)이 보기 중 정확히 하나와 대응하는지 확인한다. 통과하면 `MULTIPLE_CHOICE`. 정답 보기의 글은 정답표의 글을 쓰고, 나머지 보기는 AI가 읽은 글을 쓰되 `OPTION_TEXT_FROM_IMAGE` 경고("보기 일부를 그림에서 읽었어요. 원본과 비교해 주세요")를 붙인다. `legible=false`인 보기가 있으면 R8대로 그림 보기로 만든다.
4. **자리 표시를 쓰는 변환(R1, R3)** 은 그 표시가 든 문제 그림이 있어야 한다: 문제 사진 중 `overlayLabels`가 있는 합성 그림이 있거나, AI가 "자료 그림에 표시가 보인다"고 확인한 경우(R3에서 보이지 않으면 unsupported를 고르도록 프롬프트에 명시). 둘 다 아니면 등록 불가 유지.
5. **사진 정리**: `optionRefs`·`listRefs`의 그림은 문제 사진(`photoAssetIds`)에 넣지 않는다. 다만 검토 화면의 원본 패널에는 그대로 보인다(`sourceRef.blockIds`에는 포함).
6. **split**: `QUESTION_IMPORT_SPLIT_CONVERT`가 꺼져 있으면(기본) 등록 불가 유지 + R7의 쉬운 이유.
7. 통과한 문항은 `support='SUPPORTED'`, 경고 이슈 `TYPE_CONVERTED`("원래는 끌어다 놓는 문제였어요. 연결형으로 바꿨어요. 맞는지 확인해 주세요" / "…펼쳐서 고르는 문제였어요. 객관식으로 바꿨어요…")를 붙인다. `answerStatus`는 정답표 근거 그대로 계산한다.
8. 실패한 문항은 `support='UNSUPPORTED'`, `unsupportedReason`은 기존 값(`DRAG_DROP`/`COMBO_BOX`)을 쓰고, 왜 못 옮겼는지를 정보 이슈 `CONVERT_SKIPPED`에 쉬운 말로 남긴다(예: "보기 글자를 정답표와 맞춰 보지 못했어요").
9. **발문 문장 자동 치환**(변환에 성공한 문항만): 발문의 끝부분이 아래 표의 원문과 맞으면 서버가 그 부분만 바꾼다. 그 밖의 글자는 건드리지 않는다. 표에 없는 표현은 바꾸지 않는다.

   | 원문 끝부분(정규식으로 끝 위치만 일치) | 연결형으로 바꾼 문항 | 객관식으로 바꾼 문항 |
   |---|---|---|
   | `골라 (차례대로 )?끌어다 놓으시오.` | `골라 (차례대로 )?연결하시오.` | `고르시오.` |
   | `골라 {표시}에 (각각 )?끌어다 놓으시오.` (표시 = `㉠~㉢`, `㉠, ㉡`, `ⓐ~ⓒ`, `빈칸`) | `골라 {표시}과/와 (각각 )?연결하시오.` (받침 유무로 `과`/`와`. `빈칸`이면 `골라 빈칸과 연결하시오.`) | `고르시오.` (`…설명을 골라 빈칸에 끌어다 놓으시오.` → `…설명을 고르시오.`) |
   | `{대상}을/를 … 빈칸에 끌어다 놓으시오.` (자리 고르기, 예: `P 사원을 ‘친절 사원 순위’의 적절한 빈칸에 끌어다 놓으시오.`) | — | `{대상}이/가 들어갈 … 빈칸을 고르시오.` — 조사 처리가 필요하므로 **규칙에 정확히 맞을 때만** 바꾸고, 아니면 바꾸지 않는다 |
   | `펼쳐지는 선택지 중(에서)? 고르시오.` | — | `고르시오.` |
   | `스티커를 끌어다 놓으시오.` | — | `고르시오.` (`… 공기 청정기에 ‘히트 상품’ 스티커를 끌어다 놓으시오` → `… 공기 청정기를 고르시오`. 조사 `에` → `를/을`) |

   - 바꾼 경우 정보 이슈 `STEM_REWRITTEN`을 붙이고 **원래 발문을 이슈의 `data.original`에 보관**한다(`issues`는 JSON 컬럼이라 스키마 변경 없음. `ImportIssue` 타입에 `data?: Record<string, unknown>` 추가). `aiDraft`에도 바꾼 뒤의 발문이 들어가므로 "AI가 처음 읽은 내용으로 되돌리기"로는 원문이 돌아오지 않는다. 원문 복구는 `data.original`로 한다.
   - 치환 규칙은 `assemble/stem-rewrite.ts`에 순수 함수로 두고 스펙으로 고정한다. 샘플의 실제 발문 16개를 테스트 입력으로 쓴다(예: `…㉠~㉢에 들어갈 적절한 내용을 골라 끌어다 놓으시오.` → `…㉠~㉢에 들어갈 적절한 내용을 골라 연결하시오.`, `…가장 적절한 것을 펼쳐지는 선택지 중 고르시오.` → `…가장 적절한 것을 고르시오.`).
   - 치환 결과가 어색해질 수 있는 문장(조사 처리 등)은 규칙을 넓히지 말고 **바꾸지 않는 쪽**을 택한다. 바꾸지 못한 문항에는 B4의 수동 버튼이 보인다.

### B3.5 단답 정답 정리 (F2, R6)

`assemble/answer-matcher.ts` `parseAnswerValue`에 아래를 추가한다(결정적 규칙, 스펙으로 고정).

| 정답표 원문 | text | alternatives | 규칙 |
|---|---|---|---|
| `isit(visit)` | `visit` | `isit` | `앞(괄호)` 형태이고 괄호 안이 앞 글로 **끝나며** 길이 차이가 1~2자일 때(대소문자 무시). 첫 글자가 문제에 주어진 빈칸 |
| `nvitation(Invitation)` | `Invitation` | `nvitation` | 위와 같음 |
| `이전, 이사` | `이전` | `이사` | **단답형이고** 쉼표로 나뉜 각 조각이 빈칸 표시(㉠, ⓐ)나 `이름:`으로 시작하지 않으며, 숫자 천 단위 쉼표가 아닐 때. 정보 이슈 `ANSWER_SPLIT_BY_COMMA`("쉼표로 나뉜 정답을 각각 정답으로 넣었어요") |
| `1,500` | `1,500` | `1500` | 기존 규칙 유지(숫자는 나누지 않는다) |
| `별세(유사정답: 운명, … 등)` | `별세` | 9개 | 기존 규칙 유지 |

`ai/prompts/answers.md`에 추가:

```text
단답 정답이 "isit(visit)"처럼 일부 글자와 괄호 안의 온전한 낱말로 적혀 있으면 text에는 온전한 낱말(visit)을, alternatives에는 앞의 일부 글자(isit)를 넣으세요.
"㉠: …, ㉡: …"처럼 빈칸 표시가 붙은 정답은 나누지 말고 raw에 원문 그대로 두세요.
```

### B3.6 구간 이름에 회차 넣기 (F3)

`ai/prompts/outline.md`에 추가:

```text
문제 구간의 label은 "{회차} {영역}" 형식으로 쓰세요(예: "1회차 의사소통 국어"). 문서의 소제목이 "(1) 의사소통 국어 문항"처럼 회차 없이 적혀 있어도, 앞쪽의 큰 제목이나 표지에서 회차를 찾아 붙이세요. round와 subject에도 같은 값을 넣으세요. 문서에 회차가 없으면 영역 이름만 쓰세요.
```

서버(`assembler` 또는 구간 저장부): `round`와 `subject`가 둘 다 있으면 label을 `"{round} {subject}"`로 만든다(AI가 준 label보다 우선).

## B4. 검토 화면 연동 (A부의 "확인할 것" 카드에 추가)

A부 2.6의 `review-checks.ts`에 아래를 더한다.

| 이슈 코드 | tone | 문구 | 버튼 |
|---|---|---|---|
| TYPE_CONVERTED | warn | "원래는 끌어다 놓는(또는 펼쳐서 고르는) 문제였어요. {연결형/객관식}으로 바꿨어요. 원본과 비교해 주세요." | [원래 보기 그림 보기] |
| OPTION_TEXT_FROM_IMAGE | warn | "보기 일부를 그림에서 읽었어요. 글자가 맞는지 확인해 주세요." | [원래 보기 그림 보기] [고치기] |
| CONVERT_PAIR_MISMATCH | warn | "AI가 고른 짝과 정답표가 달라 정답표대로 넣었어요. 확인해 주세요." | [정답표 보기] |
| ANSWER_SPLIT_BY_COMMA | info | "쉼표로 나뉜 정답을 각각 정답으로 넣었어요." | [고치기] |
| CONVERT_SKIPPED | info | 등록할 수 없는 이유(쉬운 말) | |

- **자동으로 바뀐 문장 알림**: `STEM_REWRITTEN` 이슈가 있으면 정보 항목 "문제 문장의 끝을 우리 화면에 맞게 바꿨어요. (원래: …끌어다 놓으시오)"와 버튼 [원래 문장으로 되돌리기]를 보여 준다. 되돌리기는 `data.original`을 발문에 넣어 `PUT`으로 저장한다.
- **바뀌지 않은 문장**: 서버 규칙에 맞지 않아 "끌어다 놓으시오"나 "펼쳐지는 선택지"가 발문에 그대로 남아 있으면 정보 항목 "문장이 예전 방식(끌어다 놓기)을 말하고 있어요."와 버튼 [‘연결하시오’로 바꾸기](연결형) / [‘고르시오’로 바꾸기](객관식), [직접 고치기]를 보여 준다. 버튼은 아래 표의 단순 치환만 수행한다(AI가 문장을 새로 쓰지 않는다).

| 원문 끝부분 | 연결형 | 객관식 |
|---|---|---|
| `끌어다 놓으시오` | `연결하시오` | `고르시오` |
| `펼쳐지는 선택지 중(에서) 고르시오` | — | `고르시오` |
| `스티커를 끌어다 놓으시오` | — | `고르시오` |

- 연결형 결과 미리보기는 왼쪽(㉠ ㉡ ㉢)과 오른쪽(보기 글)을 정답 짝대로 선으로 이어 보여 준다.
- 바뀐 문항은 경고가 있으므로 "한 번에 확인"에 포함되지 않는다.

## B5. 변경 파일과 작업

| 파일 | 작업 |
|---|---|
| `extract/hwpx.extractor.ts`, `extract/ir.serializer.ts`, `types/document-ir.ts` | 묶음 개체 합성, `overlayLabels` |
| `extract/composite.renderer.ts` (신규) | 그림 + 글상자 합성 렌더 |
| `ai/schemas/segment.schema.json`, `ai/prompts/segment.md`, `types/ai-output.ts` | `task` 추가 |
| `ai/prompts/convert.md`, `ai/schemas/convert.schema.json` (신규) | CONVERT 단계 |
| `ai/ai-pass.service.ts`(또는 신규 `convert-pass.ts`), 러너 | 단계 추가, 체크포인트, 진행률 |
| `assemble/interaction-converter.ts` (신규), `assemble/assembler.ts` | 검증과 초안 구성 |
| `assemble/answer-matcher.ts`, `ai/prompts/answers.md` | 단답 정답 정리 |
| `ai/prompts/outline.md`, 구간 저장부 | 회차가 든 구간 이름 |
| 프런트 `review/review-checks.ts`, `ReviewResult.tsx`, `ImportProgress.tsx` | B4, 진행 단계 표시 |
| `question-import.config.ts`, `.env` 키 | `QUESTION_IMPORT_SPLIT_CONVERT=false` |

### Task 10: 단답 정답 정리와 구간 이름 (B3.5, B3.6)
- 가장 작고 효과가 바로 나는 수정이라 먼저 한다.
- **Validate**: `answer-matcher.spec.ts`에 표의 다섯 경우를 추가. `isit(visit)` → `visit`+`isit`, `이전, 이사` → 둘 다, `1,500`은 나누지 않음, `㉠: A, ㉡: B`는 나누지 않음.

### Task 11: 묶음 개체 합성 (B3.1)
- **Validate**: 합성 HWPX 픽스처(그림 1 + 글상자 3)로 그림 블록 1개와 `overlayLabels`가 나오고 글상자 블록이 따로 나오지 않음. 샘플 1회 수리 28의 합성 그림에 ㉠㉡㉢이 보이는지 눈으로 확인.

### Task 12: SEGMENT의 task (B3.2)
- **Validate**: 스키마·타입·골든 응답 갱신, `ai-pass.service.spec.ts` 통과. 실제 Codex로 샘플 1회차 국어 구간을 돌려 29번이 `fill_slots`, 보기 블록 3개가 `optionRefs`에 들어가고 `materials`에는 안내문 그림만 남는지 확인.

### Task 13: CONVERT 단계와 검증 (B3.3, B3.4)
- **Validate**: `interaction-converter.spec.ts` — 정답표 분해, 연결형 통과/실패(보기 글 불일치, 보기 수 ≠ 빈칸 수, 표시 그림 없음), 선다형 통과/실패, 읽지 못한 보기의 그림 보기 처리, split 끔. 러너 스펙에 체크포인트 재사용.

### Task 14: 검토 화면 연동 (B4)
- A부의 `review-checks.ts`가 있어야 한다. A부를 아직 하지 않았다면 이 작업은 A부 Task 3 뒤로 미룬다.
- **Validate**: `tsc`, 린트. 바뀐 문항에 경고와 "원래 보기 그림 보기"가 보이고, 문장 바꾸기 버튼이 정해진 치환만 수행.

### Task 15: 샘플 재분석으로 확인
- 이미 분석해 둔 작업에는 반영되지 않는다(추출부터 달라지므로). **같은 파일을 새로 올려 다시 분석**한다. 실제 Codex 호출은 문제 구간 전체가 아니라 필요한 만큼만 쓴다.
- 기대 결과(직접 확인한 정답표와 그림 기준):

| 문항 | 기대 |
|---|---|
| 1회 국어 29 | 연결형 3쌍: ㉠–판매 수수료 조정에 관한 건, ㉡–법적 업무 지원 방안에 관한 건, ㉢–가맹점 수 확대에 관한 건. 문제 사진은 안내문 그림 1장(보기 그림 3장은 사진에 없음) |
| 1회 수리 20 | 연결형 2쌍: ㉠–전기 배선 공사, ㉡–목공사 |
| 1회 수리 28 | 객관식, 보기 ㉠·㉡·㉢, 정답 ㉠. 문제 사진에 ㉠㉡㉢이 보이는 합성 그림이 들어 있음 |
| 1회 영어 26 | 객관식, 보기 Economy·Regular·Express·Next day, 정답 Economy. 펼침 목록 그림은 문제 사진에 없음 |
| 1회 영어 27 | 객관식, 보기 4개, 정답 "Place the document on the scanner glass." |
| 2회 영어 17 / 국어 48 | 객관식, 정답 Credit Card / 단가 |
| 2회 수리 30 | 객관식, 정답 "B사 제품", "보기를 그림에서 읽었어요" 경고 |
| 2회 문제해결 13 | 연결형 4쌍: ㉠–D, ㉡–B, ㉢–A, ㉣–C |
| 2회 영어 18 | 연결형 3쌍(ⓐ·ⓑ·ⓒ), 문제 사진에 ⓐⓑⓒ가 보이는 합성 그림 |
| 1회 국어 43, 문제해결 23, 2회 문제해결 5 | 등록할 수 없는 문제 유지, 이유가 쉬운 말로 표시 |
| 1회 영어 49 / 2회 영어 41 | 단답형, 정답 visit·isit / Invitation·nvitation 모두 인정 |
| 2회 국어 44 | 단답형, 정답 이전·이사 모두 인정 |
| 구간 이름 | "1회차 의사소통 국어"처럼 회차가 붙음 |

위 문항 중 듣기와 겹치는 것이 있으면 그 문항은 등록할 수 없는 문제로 남는 것이 맞다.

## B6. 후속 선택 작업: 한 문항을 여러 문항으로 나눠 등록 (기본 끔)

R7의 3문항(보기가 빈칸보다 많은 끌어 놓기, 펼침 목록 여러 개)을 등록하려면 한 문항을 빈칸마다의 객관식으로 나눠 세트로 묶는 방법이 있다. `QUESTION_IMPORT_SPLIT_CONVERT=true`일 때만 동작하게 설계해 두되 **이번에는 구현하지 않는다.** 구현하게 되면:

- CONVERT의 `parts`마다 초안 하나를 만든다. 원본 번호는 `23-㉠`, `23-㉡`. 발문은 `원문 발문 + " (㉠에 들어갈 내용)"`처럼 **정해진 틀**로만 붙인다.
- 원래 문항의 자료(그림, 대화 상자)는 세트 공통 지문으로 올리고, 나눈 문항들을 그 세트에 넣는다.
- 대조표는 `23-㉠`, `23-㉡`를 23번 하나로 센다.
- 검토 화면에 "한 문제를 2개로 나눴어요" 경고와 [나누지 않고 등록 안 함] 버튼.

더 나은 장기 해법은 연결형에 "남는 보기"를 허용하는 것이지만, 채점(`app.question-shared.service.ts`), 학습자 화면, 관리자 편집, 엑셀 왕복을 모두 고쳐야 하고 `answer` 테이블에 구분 값이 필요하다. 별도 과제로 둔다.

## B7. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| 그림의 글자를 잘못 읽어 보기가 틀리게 등록됨 | 중 | 정답 보기는 정답표의 글로 대체. 나머지 보기는 경고를 붙여 사람이 확인. 읽지 못하면 그림 보기로 둠 |
| 정답표 글과 보기 글이 미세하게 달라 변환이 실패함 | 중 | 띄어쓰기·문장부호 무시 + 유사도 0.9. 그래도 실패하면 등록 불가로 남기고 이유를 표시(틀리게 등록되지는 않음) |
| 합성 그림의 표시 위치가 원본과 어긋남 | 중 | 좌표 환산을 픽스처와 샘플 4장으로 확인. 어긋나면 검토 화면 원본 패널에서 원래 그림을 볼 수 있음 |
| Codex 호출 수 증가(문항당 1회) | 낮 | 대상 문항만 호출(샘플 약 16회). 체크포인트로 재시도 시 재호출 없음 |
| 연결형 왼쪽이 ㉠·㉡ 같은 표시뿐이라 그림 없이는 뜻이 없음 | 중 | 표시가 든 그림이 문제 사진에 있을 때만 변환(B3.4의 4번) |
| 원래와 다른 방식이 되어 난이도가 달라짐 | 낮 | 보기 수와 정답은 그대로. 바뀐 사실을 검토 화면에 표시 |
| 발문 자동 치환이 어색한 문장을 만듦(조사, 어순) | 중 | 끝부분만 정해진 규칙으로 바꾸고, 규칙에 딱 맞지 않으면 바꾸지 않음. 원문을 보관해 한 번에 되돌릴 수 있음. 샘플 발문 16개를 스펙으로 고정 |
| 기존에 분석해 둔 작업에는 적용되지 않음 | 확실 | 같은 파일을 다시 올려 분석하도록 안내 |

## B8. Acceptance (Part B)

- [ ] 샘플을 다시 분석하면 B1 표의 연결형 7문항·객관식 6문항(듣기와 겹치는 것은 제외)이 등록할 수 있는 문제로 나오고, 정답이 Task 15 표와 같다.
- [ ] 그림 위에 얹힌 빈칸 표시(㉠㉡㉢, ⓐⓑⓒ)가 문제 사진에 보인다.
- [ ] 보기 그림과 펼침 목록 그림이 문제 사진에 중복으로 들어가지 않는다.
- [ ] `isit(visit)` 형식과 쉼표로 나뉜 단답 정답이 각각 인정 답안으로 들어간다. 숫자의 천 단위 쉼표는 나뉘지 않는다.
- [ ] 변환 검증에 실패한 문항과 R7의 3문항은 등록할 수 없는 문제로 남고 이유가 쉬운 말로 보인다.
- [ ] 바뀐 문항에는 경고가 붙어 "한 번에 확인"에 포함되지 않는다.
- [ ] 바뀐 문항의 발문에 "끌어다 놓으시오", "펼쳐지는 선택지"가 남아 있지 않거나, 남아 있으면 검토 화면에 바꾸기 버튼이 보인다. 자동으로 바뀐 문장은 원래 문장으로 되돌릴 수 있다.
- [ ] 구간 이름에 회차가 보인다.
- [ ] 엔티티 enum과 DB 스키마가 바뀌지 않았다. 백엔드 테스트·빌드·린트가 통과한다.
