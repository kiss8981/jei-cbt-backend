# AI 문제 가져오기 최종 보고서

2026-11-24 · 백엔드 `jei-cbt` · 프런트 `jei-cbt-frontend` · `feat/unit-management`

## 한 줄 결론

M0부터 M9까지의 구현과 로컬 검증을 진행했다. 스테이징에서 DB·S3·학생 웹 및 모바일 인수 검증이 남아 있다.

## 마일스톤

| 단계 | 상태 | 확인한 기준과 남은 검증 |
| --- | --- | --- |
| M0 CLI·HWPX 스파이크 | 완료 | stdin, 첨부 이미지, strict JSON, 한국어 원문, 수리 4번 보기·정답, 영어 1번 동영상 의존 확인. Linux CLI의 파일 접근 범위와 인증 오류 실문구는 미확인 |
| M1 데이터·기존 경로 | 부분 완료 | 엔티티·DDL·`createWithManager`, 보기 ID·순서, 세트 인접 유지와 학생 응답 단위 테스트 확인. 실제 응시·채점·오답 복습과 스키마 적용은 미확인 |
| M2 작업 골격 | 부분 완료 | 두 파일의 비공개 URL, 작업 범위 검사, 가짜 분석의 대기→검토 전이 확인. 실제 S3 업로드와 스테이징 재시작·인증 만료 복구는 미확인 |
| M3 HWPX | 완료 | 합성 ZIP·XML·표 테스트 통과. 샘플 문항 구간 임베디드 그림 479개 변환, 원문 참조 누락 0개 |
| M4 AI 패스·조립 | 부분 완료 | 구조화 출력, 참조 검사, 가짜 CLI와 체크포인트, 실제 5문항·정답 셀 일부 확인. 전체 372개 키·듣기 70개·샘플 세트 및 정답 충돌 수는 호출 범위 제한으로 미확인 |
| M5 유사 문항 | 부분 완료 | 동일·정답만 다름·유사·숫자·부정어·그림 비교 단위 테스트 통과. 실제 DB에 동일 문서 재업로드한 결과는 미확인 |
| M6 관리자 검토 | 부분 완료 | 구간 단위, 편집·승인·보류·제외·이미지·구조 교정, 버전과 승인 스냅샷을 연결했다. 실제 화면 흐름은 미확인 |
| M7 회차·보관 | 부분 완료 | 회차 등록, 재시도 키, 정리 Cron, 등록 화면과 이력, 운영 문서 구현. 격리 MySQL 인수 테스트와 실제 S3 보관은 실행 못 함 |
| M8 PDF | 부분 완료 | 합성 텍스트·한글 스캔 PDF 렌더, 좌표, 스캔 판정, 자르기 테스트 통과. 실제 두 PDF 시험지의 문항 수와 브라우저 자르기는 미확인 |
| M9 워커·시범 준비 | 부분 완료 | 빌드된 워커로 30MB 샘플과 이벤트 루프 측정 완료. 실제 API 지연과 웹·모바일 풀이, 스테이징 시범 개방은 미확인 |

마일스톤별 명령 및 세부 결과는 [진행 기록](question-import-progress.md)에 있다.

## 최종 검증

| 저장소 | 명령 | 결과 |
| --- | --- | --- |
| 백엔드 | `npm run build` | 성공 |
| 백엔드 | `npm run lint` | 실패. 기존 저장소 린트 오류 63건, 경고 0건. 변경 전 오류는 82건 |
| 백엔드 | `npm test -- --runInBand` | 94개 통과, 0개 실패, 24개 건너뜀. 스위트 28개 통과, 2개 건너뜀 |
| 프런트 | `npm run lint` | 성공. 오류 0건, 기존 경고 80건 |
| 프런트 | `npx tsc --noEmit` | 성공 |
| 프런트 | `npm run build` | 성공. 테스트용 루프백 API 주소 사용 |
| 양쪽 | `git diff --check` | 성공 |

건너뛴 테스트는 기존 엑셀 MySQL 모음 22개와 가져오기 MySQL 모음 2개다. 유일한 허용 대상 `127.0.0.1:33316/cbt_excel_test`의 TCP 포트가 열려 있지 않았다.

30,174,865바이트 HWPX를 별도 Node 프로세스의 빌드 워커로 처리했다. 추출 1.62초, 문항 구간 이미지·표 532개 처리까지 7.86초였고 누락·변환 실패 0건이다. 이벤트 루프 지연 p95 15.53ms, p99 22.46ms, 10ms 타이머 최대 간격 53ms, 종료 RSS 473MiB였다. 이 수치는 실제 API 요청 시간과 별개다.

## 확인하지 못한 것

- 스테이징 스키마와 서명된 S3 업로드·다운로드 권한, CORS, 보관 만료, 운영 Codex 로그인·권한 격리
- 관리자 UI 전체 흐름, 실제 회차 등록, 수동·엑셀 변경과의 동시성, 실제 학생 응시·채점·오답 복습, 모바일 WebView 및 API 응답 지연
- 전체 HWPX 372개 문항 키와 듣기 문항 70개, 교사 텍스트 PDF·한글 스캔 PDF의 문항 수와 정답 일치율

## 실제 Codex 호출

| 단계 | 전달한 범위 | 결과 | 시간 | 입력·출력 토큰 |
| --- | --- | --- | --- | --- |
| M0 | 수리활용 처음 4문항의 문단, 수리 4번 정답 셀과 영어 1번 비교 문단, 수리 구간 그림 7장 | 한국어 원문과 구조화 결과 일치. 수리 4번 보기·정답과 영어 동영상 의존 확인 | 7.70초 | 14,521 / 130 |
| M4 | 수리활용 1~4번 IR | 네 문항 분리. 수리 4번 그림 오프셋 문제를 로컬 원문에서 재현·수정 | 28.69초 | 14,067 / 1,173 |
| M4 | 영어 1번 IR | 동영상 의존 및 보기 그림 네 장 확인 | 10.95초 | 13,593 / 272 |
| M4 | 회차별 답안표 앞 네 행 | 수리·영어 8개 셀 연결. 수리 4번 ①, 영어 1번 ③ | 15.05초 | 13,703 / 465 |

문서 분석 호출은 총 4회였으며 순차로 진행했다. M4는 이미지 없이 IR 일부를 넘겼다. 샘플 전체 분석은 실행하지 않았다. 표의 토큰 수는 CLI 이벤트 값이다. [M0 상세](question-import-spike.md)

## 구현 중 결정

- 로컬 Windows 검증에 CLI 네이티브 실행 파일을 사용했다. npm 버전은 `0.169.0`, 실 호출 바이너리는 `0.169.0-alpha.11.1`이다. 사용자 설정과 셸·앱·플러그인 기능을 끄고 최소 환경만 전달한다.
- 같은 이름의 기존 능력단위가 없으면 첫 등록 회차에서 생성한다. 그 이름을 쓰던 다른 승인 문항은 생성된 단위에 연결하고 재승인을 요청한다.
- 영구 이미지 키에 바이트 해시를 넣어 동시에 준비한 서로 다른 이미지가 같은 위치를 덮어쓰지 않도록 했다.
- PDF.js를 `5.4.624`로 고정했다. PDF 스캔의 글자는 Codex 출력에서 읽고, 텍스트 PDF와 HWPX 본문은 원문 참조에서 재조립한다.
- 백엔드 프로세스는 시작하지 않았다. 2026-11-25 요청을 반영해 활성화 옵션을 제거했다. 관리자 화면에서 Codex 실행 파일과 로그인 상태를 확인할 수 있다.

## 독립 코드 검토에서 수정한 항목

- 정답 번호 범위 오류를 유사도 갱신 뒤에도 유지한다. 유효한 정답이 일부 포함돼도 관리자 확정 전에는 승인할 수 없다.
- 부분 등록된 세트의 검토 화면에 운영 지문과 그림을 표시하고 확인한 버전을 검증한다.
- 미등록 작업 삭제 시 초안과 정답 근거, AI 체크포인트까지 삭제한다.
- 기존 활성 문제의 색인이 준비될 때까지 등록을 보류한다.
- 앞 문항의 수정과 제외가 뒤 문항의 유사도 및 승인 상태에 반영되도록 갱신한다.

## 검토 순서

1. [DDL](question-import.sql)과 백엔드 `src/entities/question-import-*.entity.ts`, `question-group.entity.ts`, `question-search-index.entity.ts`에서 보관·참조·인덱스를 먼저 확인한다.
2. 백엔드 `src/admin/question-import/admin.question-import-commit.service.ts`와 `review/approval.ts`, 기존 `src/admin/question/admin.question.service.ts`의 `createWithManager`를 함께 확인한다.
3. 백엔드 `src/admin/question-import/runner`, `extract`, `ai`, `assemble` 순서로 원문·체크포인트·정답 근거를 확인한다.
4. 프런트의 `src/app/admin/(auth)/question-imports`와 학습자용 `src/components/ui/question`을 확인한다.
5. 서명 URL, 스테이징 검증과 설정은 [운영 안내](question-import.md)를 확인한다.

## 사용자가 해야 할 일

1. 격리 MySQL과 테스트용 S3 환경에서 통합 시나리오부터 실행한다.
2. 스테이징에서 스키마 변경을 검토하고 운영 서버의 Codex 설치·로그인, 전용 실행 사용자와 파일 접근 권한을 확인한다.
3. 스테이징에서 관리자 흐름과 학생 웹·모바일 풀이, S3 보관 정책을 확인한다.

## 제안

실제 교사 문서로 텍스트 PDF와 한글 스캔 PDF를 각각 검증 자료에 추가한다. 등록 결과를 비교할 때 문항 수뿐 아니라 그림 귀속, 허용 답안, 정답 근거 위치도 같이 기록한다.

## 저장소 상태

아래는 작업 종료 시 두 저장소에서 실행한 `git status --short` 결과다. 작업 시작 전부터 있던 백엔드 계획서는 그대로 미추적 상태다.

### jei-cbt

```text
 M nest-cli.json
 M package-lock.json
 M package.json
 M src/admin/question/admin.question-excel.service.ts
 M src/admin/question/admin.question.controller.ts
 M src/admin/question/admin.question.module.ts
 M src/admin/question/admin.question.service.ts
 M src/admin/question/question-excel.mysql.spec.ts
 M src/admin/upload/admin.upload.service.ts
 M src/app.module.ts
 M src/app/auth/app.auth.module.ts
 M src/app/question/app.question.service.ts
 M src/app/question/session/app.question-session.service.ts
 M src/app/question/wrong/app.question-wrong.service.ts
 M src/app/unit/app.unit.service.ts
 M src/common/constants/error-code.enum.ts
 M src/dtos/admin/question/create-question.admin.dto.ts
 M src/dtos/admin/question/get-question-list-query.admin.dto.ts
 M src/dtos/admin/question/get-question-list.admin.dto.ts
 M src/dtos/admin/question/get-question.admin.dto.ts
 M src/dtos/admin/question/update-question.admin.dto.ts
 M src/dtos/admin/unit/get-unit-list.admin.dto.ts
 M src/dtos/admin/unit/get-unit.admin.dto.ts
 M src/dtos/app/question/get-question-session-result.app.dto.ts
 M src/dtos/app/question/get-question.app.dto.ts
 M src/dtos/app/question/submission-answer-request.app.dto.ts
 M src/dtos/app/question/wrong-answer-request.app.dto.ts
 M src/dtos/app/unit/get-unit-list-query.app.dto.ts
 M src/dtos/app/unit/get-unit-list.app.dto.ts
 M src/entities/photo-map.entity.ts
 M src/entities/question.entity.ts
 M src/external/aws-s3/aws-s3.api.adapter.ts
 M src/repositories/answer.repository.ts
 M src/repositories/photo-map-repository.ts
 M src/repositories/question.repository.ts
?? assets/fonts/NotoSansKR-Regular.otf
?? assets/fonts/OFL.txt
?? docs/question-import-progress.md
?? docs/question-import-report.md
?? docs/question-import-spike.md
?? docs/question-import.md
?? docs/question-import.sql
?? docs/superpowers/plans/2026-11-24-ai-question-import.md
?? src/admin/question-group/admin.question-group.controller.ts
?? src/admin/question-group/admin.question-group.module.ts
?? src/admin/question-group/admin.question-group.service.ts
?? src/admin/question-import/admin.question-import-commit.service.ts
?? src/admin/question-import/admin.question-import-operation.service.ts
?? src/admin/question-import/admin.question-import-review.service.ts
?? src/admin/question-import/admin.question-import.controller.ts
?? src/admin/question-import/admin.question-import.module.ts
?? src/admin/question-import/admin.question-import.service.spec.ts
?? src/admin/question-import/admin.question-import.service.ts
?? src/admin/question-import/ai/ai-pass.service.spec.ts
?? src/admin/question-import/ai/ai-pass.service.ts
?? src/admin/question-import/ai/chunker.ts
?? src/admin/question-import/ai/pdf-analysis.service.ts
?? src/admin/question-import/ai/prompts/answers.md
?? src/admin/question-import/ai/prompts/outline.md
?? src/admin/question-import/ai/prompts/segment.md
?? src/admin/question-import/ai/schemas/answers.schema.json
?? src/admin/question-import/ai/schemas/outline.schema.json
?? src/admin/question-import/ai/schemas/segment.schema.json
?? src/admin/question-import/assemble/answer-matcher.spec.ts
?? src/admin/question-import/assemble/answer-matcher.ts
?? src/admin/question-import/assemble/assembler.spec.ts
?? src/admin/question-import/assemble/assembler.ts
?? src/admin/question-import/assemble/choice.parser.spec.ts
?? src/admin/question-import/assemble/choice.parser.ts
?? src/admin/question-import/assemble/draft.validator.spec.ts
?? src/admin/question-import/assemble/draft.validator.ts
?? src/admin/question-import/assemble/reconciliation.spec.ts
?? src/admin/question-import/assemble/reconciliation.ts
?? src/admin/question-import/extract/extraction-worker.client.ts
?? src/admin/question-import/extract/extraction-worker.entry.ts
?? src/admin/question-import/extract/extraction-worker.protocol.ts
?? src/admin/question-import/extract/extraction-worker.spec.ts
?? src/admin/question-import/extract/hwpx.extractor.spec.ts
?? src/admin/question-import/extract/hwpx.extractor.ts
?? src/admin/question-import/extract/hwpx.xml.ts
?? src/admin/question-import/extract/image.util.ts
?? src/admin/question-import/extract/import-extraction.service.ts
?? src/admin/question-import/extract/ir.serializer.ts
?? src/admin/question-import/extract/pdf-bridge.cjs
?? src/admin/question-import/extract/pdf-crop.service.ts
?? src/admin/question-import/extract/pdf.extractor.spec.ts
?? src/admin/question-import/extract/pdf.extractor.ts
?? src/admin/question-import/extract/table.renderer.spec.ts
?? src/admin/question-import/extract/table.renderer.ts
?? src/admin/question-import/question-import-ai-status.service.ts
?? src/admin/question-import/question-import.config.ts
?? src/admin/question-import/question-import.mysql.spec.ts
?? src/admin/question-import/review/approval.spec.ts
?? src/admin/question-import/review/approval.ts
?? src/admin/question-import/review/commit-identity.spec.ts
?? src/admin/question-import/review/commit-identity.ts
?? src/admin/question-import/review/import-review-assets.service.ts
?? src/admin/question-import/runner/import-stage-context.ts
?? src/admin/question-import/runner/question-import-analysis.service.ts
?? src/admin/question-import/runner/question-import.cleanup.ts
?? src/admin/question-import/runner/question-import.runner.module.ts
?? src/admin/question-import/runner/question-import.runner.spec.ts
?? src/admin/question-import/runner/question-import.runner.ts
?? src/admin/question-import/similarity/hashes.ts
?? src/admin/question-import/similarity/minhash.ts
?? src/admin/question-import/similarity/normalize.ts
?? src/admin/question-import/similarity/question-search-index.service.ts
?? src/admin/question-import/similarity/similarity-refresh.spec.ts
?? src/admin/question-import/similarity/similarity.service.spec.ts
?? src/admin/question-import/similarity/similarity.service.ts
?? src/admin/question-import/testing/hwpx-fixture.builder.ts
?? src/admin/question-import/testing/pdf-fixture.builder.ts
?? src/admin/question-import/testing/question-create.spec.ts
?? src/admin/question-import/types/ai-output.ts
?? src/admin/question-import/types/document-ir.ts
?? src/admin/question-import/types/import-draft.ts
?? src/admin/question/question-group-metadata.spec.ts
?? src/app/question/app.question-media.spec.ts
?? src/app/question/session/group-order.util.spec.ts
?? src/app/question/session/group-order.util.ts
?? src/dtos/admin/question-group/update-question-group.admin.dto.ts
?? src/dtos/admin/question-import/commit.admin.dto.ts
?? src/dtos/admin/question-import/question-import.admin.dto.ts
?? src/dtos/admin/question-import/review.admin.dto.ts
?? src/entities/question-group.entity.ts
?? src/entities/question-import-asset.entity.ts
?? src/entities/question-import-chunk.entity.ts
?? src/entities/question-import-commit.entity.ts
?? src/entities/question-import-group.entity.ts
?? src/entities/question-import-item.entity.ts
?? src/entities/question-import-job.entity.ts
?? src/entities/question-import-section.entity.ts
?? src/entities/question-search-index.entity.ts
?? src/external/codex/codex.cli.adapter.spec.ts
?? src/external/codex/codex.cli.adapter.ts
?? src/external/codex/codex.module.ts
?? src/repositories/question-import-job.repository.ts
```

### jei-cbt-frontend

```text
 M src/app/(app)/(auth)/learn/wrong/[wrongId]/_components/WrongQuestionAnswer.tsx
 M src/app/(app)/(auth)/questions/sessions/[sessionId]/_components/QuestionSessionAnswer.tsx
 M src/app/(app)/(auth)/questions/sessions/[sessionId]/result/_components/Result.tsx
 M src/app/admin/(auth)/questions/[id]/_components/Question.tsx
 M src/app/admin/(auth)/questions/_components/Questions.tsx
 M src/app/admin/(auth)/questions/_components/QuestionsTable.tsx
 M src/app/admin/(auth)/questions/page.tsx
 M src/app/admin/_common/sidebar.ts
 M src/app/admin/_hooks/apis/useQuestions.ts
 M src/app/admin/_hooks/useSidebar.ts
 M src/components/ui/question/Interview.tsx
 M src/components/ui/question/Matching.tsx
 M src/components/ui/question/MultipleChoice.tsx
 M src/components/ui/question/MultipleChoiceInput.tsx
 M src/components/ui/question/MultipleShort.tsx
 M src/components/ui/question/QuestionPrompt.tsx
 M src/components/ui/question/ShortAnswer.tsx
 M src/components/ui/question/TrueFalse.tsx
 M src/lib/http/apis/dtos/admin/question/get-question-list.admin.dto.ts
 M src/lib/http/apis/dtos/admin/question/get-question.admin.dto.ts
 M src/lib/http/apis/dtos/admin/question/update-question.admin.dto.ts
 M src/lib/http/apis/dtos/app/question/get-question-session-result.app.dto.ts
 M src/lib/http/apis/dtos/app/question/get-question.app.dto.ts
 M src/schemas/admin/question.ts
?? src/app/admin/(auth)/question-imports/[jobId]/page.tsx
?? src/app/admin/(auth)/question-imports/_components/AiStatusBanner.tsx
?? src/app/admin/(auth)/question-imports/_components/AssetPicker.tsx
?? src/app/admin/(auth)/question-imports/_components/CommitHistory.tsx
?? src/app/admin/(auth)/question-imports/_components/CommitStep.tsx
?? src/app/admin/(auth)/question-imports/_components/CropEditor.tsx
?? src/app/admin/(auth)/question-imports/_components/DuplicatePanel.tsx
?? src/app/admin/(auth)/question-imports/_components/ImportJobsTable.tsx
?? src/app/admin/(auth)/question-imports/_components/ImportProgress.tsx
?? src/app/admin/(auth)/question-imports/_components/ImportStepper.tsx
?? src/app/admin/(auth)/question-imports/_components/ImportUpload.tsx
?? src/app/admin/(auth)/question-imports/_components/ItemEditor.tsx
?? src/app/admin/(auth)/question-imports/_components/ItemOperationsMenu.tsx
?? src/app/admin/(auth)/question-imports/_components/ItemPreview.tsx
?? src/app/admin/(auth)/question-imports/_components/ReviewStep.tsx
?? src/app/admin/(auth)/question-imports/_components/SectionUnitStep.tsx
?? src/app/admin/(auth)/question-imports/_components/SignedImage.tsx
?? src/app/admin/(auth)/question-imports/_components/SourcePanel.tsx
?? src/app/admin/(auth)/question-imports/_components/UnsupportedTable.tsx
?? src/app/admin/(auth)/question-imports/new/page.tsx
?? src/app/admin/(auth)/question-imports/page.tsx
?? src/app/admin/(auth)/questions/[id]/_components/QuestionGroupEditor.tsx
?? src/app/admin/_hooks/apis/useQuestionImport.ts
?? src/components/ui/question/QuestionGroupCard.tsx
?? src/lib/http/apis/admin/question-import.ts
?? src/lib/http/apis/dtos/admin/question-import/question-import.ts
?? src/lib/http/apis/dtos/admin/question-import/review.ts
?? src/lib/store/stores/question-import-review-store.ts
?? src/schemas/admin/question-import.ts
?? src/utils/text-diff.ts
```


## 검토 화면 개선과 문항 변환

**한 줄 결론** — Task 2–15 구현과 지정 16문항의 로컬 검증을 마쳤다. 실제 화면·등록, B1 전수와 격리 MySQL 검증이 남아 있다.

### 작업별 상태

| Task | 상태 | 완료 기준 확인 |
|---|---|---|
| 1 · HTTP 접속 | 완료 · 기존 반영 | 기존 요청 키와 복사 유틸 사용. HTTPS 전용 API가 없는 환경을 모의한 Node 검사 통과. 실제 IP 접속 검증은 남음 |
| 2 · 검토 묶음 API | 완료 | 네 묶음 분류·집계, 단독 상세 이전·다음과 기존 목록 호환을 단위 테스트로 확인 |
| 3 · 쉬운 표기와 확인 카드 | 완료 | 실제 이슈·중복·등록 불가 값과 문구 대조. 알려지지 않은 이슈의 메시지 대체와 카드 조건 검사 |
| 4 · 검토 화면 뼈대 | 완료 | 묶음, 진행 위치, 원본과 학생 미리보기, 결정 줄, 두 단계 구성. 실제 반응형 화면과 이동 검증은 남음 |
| 5 · 정답과 중복 그 자리에서 결정 | 완료 | 보기 클릭, 정답 근거 선택, 충돌 비교, 과목 지정, 되돌리기 구현. 순수 함수 및 서버 저장·되돌리기 검사 |
| 6 · 일괄 확인·목록·안내 | 완료 | 일괄 확인과 목록 검색·이동, CSV·복사, 안내 연결. 화면 점검은 남음 |
| 7 · 등록과 내역 | 완료 | 같은 화면에서 최대 500개씩 등록. 요청 키 재사용, 명시적 거절 해제, 내역 연결. 실제 망 단절과 DB 등록 검증은 남음 |
| 8 · 구조와 편집 | 완료 | 편집 Sheet와 삭제·구조 변경 대화상자, 합치기·나누기·그림 이동·원래 초안 복원 연결. 화면 점검은 남음 |
| 9 · 과목 연결과 기존 화면 정리 | 완료 | 정상 대조를 요약하고 차이는 펼쳐 확인. 이전 컴포넌트 참조 제거와 두 저장소 타입 검사 확인 |
| 10 · 단답·회차 | 완료 | 단답 대체, 복합 정답·천 단위 쉼표 검증. 실제 HWPX의 회차 근거와 연결 확인 |
| 11 · 묶음 그림 | 완료 | 합성 단위 테스트 통과. 실제 1회 수리 28 그림에서 ㉠·㉡·㉢을 눈으로 확인 |
| 12 · 문항 세부 유형 | 완료 | 스키마, 타입, 골든 응답 검사. 실제 1회 국어 29에서 보기 참조 3개, 조립 결과에 안내문 그림 1장 확인 |
| 13 · 변환 검증 | 완료 | 연결형·객관식 검증 성공·실패, 원문 글자 사용, 보기 그림 대체, 분할 보류, 체크포인트 재사용 검사 |
| 14 · 검토 화면에서 변환 확인 | 완료 | 유형·원래 보기·정답 확인 및 문장 끝 치환 연결. 타입과 데이터별 카드 검사 통과 |
| 15 · 표본 재분석 | 완료 | 지정 16문항 및 회차를 로컬 확인. 실제 앱 재업로드 및 B1 전수 검증은 남음 |

### A부 인수 기준

| 기준 | 확인 |
|---|---|
| HTTP IP 접속에서 등록과 목록 복사 | 안전한 요청 키와 복사 우회 경로를 모의 검사했다. 실제 접속과 등록은 미확인 |
| 내부 ID, 영문 코드, AI 신뢰도 숨김 | 검토 UI와 관련 문구를 코드로 확인했다. 실제 렌더링은 미확인 |
| 평소 버튼은 검토에 필요한 것만 | 검토 흐름을 코드로 확인했다. 완료 묶음과 상세 메뉴에 상태별 추가 조작이 표시된다. 화면 확인은 남음 |
| 비활성 버튼 근처에 이유 표시 | 결정 줄, 저장 중, 등록 차단, 경고 확인 안내를 코드로 확인했다. 전체 상황의 화면 확인은 남음 |
| 정답·유사 문제 해결이 한 화면에 있음 | 카드와 결과 패널의 정답, 비교, 편집 흐름과 서버 저장을 확인했다. 화면 확인은 남음 |
| 별도 등록 단계 없이 검토 화면에서 등록 | 두 단계 연결, 등록 막대, 500개 분할과 승인 버전 선별을 확인했다. 실제 등록은 미확인 |
| 검토 화면의 네이티브 입력·확인 창 정리 | 가져오기 경로에서 `window.prompt`·`window.confirm` 검색 결과 0건 |
| 명시한 검증 명령 통과 | 아래 표 참조. 백엔드 전체 린트와 프런트 Turbopack 빌드 실패가 남음 |
| DB 스키마 | 작업 2는 기존 엔티티·enum·DDL을 사용했다. DB 비교 실행은 생략 |

### B부 인수 기준

| 기준 | 확인 |
|---|---|
| B1의 연결형 7문항과 객관식 6문항 | Task 15의 연결형 4문항·객관식 6문항은 표본으로 확인했다. 나머지 연결형 3문항과 듣기 표본 전수는 미확인 |
| 문제 그림에 빈칸 표시가 보임 | 1회 수리 28의 합성 그림을 눈으로 확인. 2회 영어 18의 합성 그림, 표시 세 개와 연결형 초안을 확인 |
| 보기 그림·목록 그림 중복 제거 | 1회 국어 29 조립 결과와 1회 영어 26의 목록 분리, 합성 회귀 테스트로 확인 |
| 괄호·쉼표 단답과 숫자 쉼표 | 단답 세 문항 표본과 천 단위 구분 단위 테스트 통과 |
| 검증 불일치와 R7 세 문항이 등록 불가 | 불일치 단위 테스트와 1회 국어 43·문제해결 23, 2회 문제해결 5 표본 확인 |
| 변환 경고 문항이 일괄 확인에서 빠짐 | 변환에 경고 부여, 일괄 확인은 정보 이슈만 허용하는 조건을 확인 |
| 발문이 변환되거나 고칠 수 있음 | 원문 끝 치환, 남은 문장 제안과 복원 버튼을 데이터·단위 검사로 확인. 화면 클릭은 미확인 |
| 구간 이름에 회차 | 표본의 8개 과목 구간에서 원본 회차 근거를 확인. 실제 화면은 미확인 |
| DB와 백엔드 검증 | 엔티티·enum·DDL은 이번 작업의 변경 대상에서 제외됐다. 테스트와 빌드는 통과, 전체 린트는 기존 오류 63건 |

### 최종 검증

| 저장소 | 명령 | 결과 |
|---|---|---|
| 백엔드 | `npm run build` | OS 임시 폴더에서 Nest 빌드 통과 |
| 백엔드 | `npx tsc --noEmit -p tsconfig.build.json` | 통과 |
| 백엔드 | `npm run lint -- --no-fix --fix-dry-run` | 기존 오류 63건, 경고 0건. 자동 수정을 피하기 위해 검사만 수행. 바꾼 핵심 백엔드 파일을 같은 방식으로 따로 검사해 오류 0건 |
| 백엔드 | `npm test -- --runInBand` | 32개 스위트 통과, 2개 건너뜀. 테스트 145개 통과, 24개 건너뜀, 실패 0개 |
| 프런트 | `npm run lint` | 오류 0건, 기존 경고 80건 |
| 프런트 | `npx tsc --noEmit` | 통과 |
| 프런트 | `npm run build` | OS 임시 폴더의 Windows 경로 처리 오류로 Turbopack 빌드 실패. 같은 최신 소스에서 `npx next build`의 Webpack 빌드는 정적 페이지 27개까지 통과 |
| 프런트 | Node 순수 함수 검사 | 카드·답안·등록 분할·변환 안내 및 HTTP 대체 경로 총 20개 통과 |
| 두 저장소 | `git diff --check` | 통과. Git의 기존 줄바꿈 변환 경고는 표시됨 |

### 확인하지 못한 것

- 관리자가 실제 앱에서 파일 추가, 문제 확인, 등록, 등록 내역, HTTP IP 접속 복사, 서명 URL 만료 후 갱신, 연결형 최종 학생 화면을 확인하는 과정.
- `127.0.0.1:33316` 연결이 불가해 `cbt_excel_test` 기반 엑셀·가져오기 통합 테스트 실행 못 함. 다른 DB와 실제 S3에서의 결과는 미확인.
- B1 표 전수, PDF 실물 문서의 새 변환 및 그림 영역 검증, 운영 Codex의 버전·로그인·권한 확인.
- 개발 서버와 같은 출력 폴더의 양쪽 직접 빌드는 건너뛰었다. 백엔드와 프런트 Webpack은 독립 출력으로 통과했다.

### 실제 Codex 사용과 지정 표본

공개집의 지정 문항 일부와 그 정답표 일부를 순차로 보냈다. OUTLINE 1회, SEGMENT 8회, ANSWERS 6회, CONVERT 12회로 총 27회 성공했다. 문서 구간·문항 분리·정답표에는 필요한 문장과 표 안의 해당 행만 전달했고, 변환에는 해당 문항 그림을 첨부했다. 집계는 입력 **386,346토큰**, 출력 **11,935토큰**, 호출 시간 합계 **364.2초**다. 사용량 한도에 걸린 호출은 없었다. 검증 스크립트와 공개집 파생 파일은 OS 임시 폴더에서만 사용했다.

| 문항 | 기대 | 확인 |
|---|---|---|
| 1회 국어 29 | 연결형 3쌍, 안내문 그림 1장 | 3쌍과 정답 일치, 문제 그림 1장. 보기 그림 3개는 원래 보기에만 보존 |
| 1회 수리 20 | 연결형 2쌍 | 정답표 2쌍 일치 |
| 1회 수리 28 | 보기 ㉠·㉡·㉢, 정답 ㉠ | 객관식과 정답 일치, 표시가 합성 그림에 보임 |
| 1회 영어 26 | 객관식 보기 4개, Economy | 보기 수와 정답 일치, 펼침 목록 그림 제외 |
| 1회 영어 27 | 객관식 보기 4개와 정답 문장 | 보기 수와 정답표 문장 일치 |
| 2회 영어 17 | 객관식, Credit Card | 유형과 정답 일치 |
| 2회 국어 48 | 객관식, 단가 | 유형과 정답 일치 |
| 2회 수리 30 | 객관식, B사 제품, 그림에서 읽은 안내 | 유형·정답·경고 확인 |
| 2회 문제해결 13 | 연결형 4쌍 | 네 표시와 D·B·A·C의 순서 일치 |
| 2회 영어 18 | 연결형 3쌍, ⓐ·ⓑ·ⓒ 그림 | 정답표 세 쌍을 사용해 연결형 생성. 합성 그림과 표시 확인 |
| 1회 국어 43 | 등록 불가 | 보기 수가 빈칸보다 많다는 안내로 유지 |
| 1회 문제해결 23 | 등록 불가 | 보기 수가 빈칸보다 많다는 안내로 유지 |
| 2회 문제해결 5 | 등록 불가 | 처음에는 객관식으로 분류했다. 보강한 서버 검증에 같은 원본 정답 셀을 넣어 독립 선택 항목이 여러 개라는 안내와 등록 불가 확인 |
| 1회 영어 49 | 단답형, visit·isit | 두 인정 답안 확인 |
| 2회 영어 41 | 단답형, Invitation·nvitation | 두 인정 답안 확인 |
| 2회 국어 44 | 단답형, 이전·이사 | 두 인정 답안과 쉼표 분리 안내 확인 |
| 구간 이름 | 회차와 과목 표기 | 단독 구간 분류에서 회차가 빠졌다. 원본 HWPX의 회차별 전체 답안 제목을 보조 근거로 적용해 지정 8과목의 회차 확인 |

### 판단과 검토 순서

1. 백엔드는 `admin.question-import-review.service.ts`와 리뷰 DTO부터 검토한다. 같은 API 경로에서 등록 요약과 묶음·위치 데이터를 함께 사용할 수 있다. 끝 문장 제안도 이 상세 API에서 받은 값을 사용한다. 빠른 정답 선택을 취소할 때 직전 관리자 선택·버전·초안이 같은 경우에만 정답의 원래 상태를 복원한다.
2. `hwpx.extractor.ts`, `composite.renderer.ts`, `question-import-analysis.service.ts`, `convert-pass.ts`, `interaction-converter.ts`, `assembler.ts` 순으로 추출과 변환을 확인한다. 합성할 수 없는 복잡한 개체는 기존 추출 경로를 사용한다. 변환 체크포인트를 기존 `SEGMENT`에서 별도 인덱스로 구분했다. 회차 빈값과 여러 선택 항목 오분류는 표본에서 드러나 원문을 근거로 보완했다.
3. 프런트는 `ImportProgress.tsx`, `review/ReviewScreen.tsx`, `review-checks.ts`, `RegisterBar.tsx`, `StructureMenu.tsx` 순으로 확인한다. 명시적으로 거절된 등록 요청은 저장에서 해제하고 서버 메시지를 표시한다. 응답이 유실된 요청은 저장된 키와 요청 내용으로 확인한다. 카드는 기본 배경과 테두리를 사용한다.
4. 안전하게 연결되는 변경을 먼저 완성하기 위해 Tasks 6–9를 통합한 시점에 공통 검증을 실행했다. 새 의존성 없이 구현했다. 파일 위치가 다른 계획서 표기는 실제 `src/app/admin/(auth)/question-imports` 경로를 따랐다.

### 화면 점검 순서

새 추출과 변환을 확인하려면 같은 HWPX를 새 작업으로 올리고 분석한다. 이미 분석해 둔 작업의 초안은 유지된다.

1. 가져오기 작업에서 과목 연결을 마치고 문제 확인으로 이동한다.
2. 한 번에 확인을 실행한 뒤 남은 문제에서 맞아요, 나중에 볼게요, 등록 안 함을 사용한다.
3. 정답 없는 문제, 정답 충돌, 비슷한 문제를 각각 확인 카드에서 해결한다.
4. 같은 화면에서 등록하고 등록 내역 및 문제 조회 화면을 확인한다.
5. 나중에 묶음에서 문제를 확인 완료로 옮기고 두 번째 등록을 한다.
6. 등록 안 함 묶음에서 목록 복사와 CSV 내려받기를 확인한다.

### 제안

- 이번 표본을 기준으로 모델 후보의 발문 보존, 보기 글자 일치, 정답 일치와 토큰을 같은 문항에서 비교하면 품질 변화와 비용을 함께 확인할 수 있다.

### 작업 트리

아래는 검증 시점의 `git status --short`다. 이전 작업에서 이미 존재하던 변경도 포함한다.

#### 백엔드

```text
 M nest-cli.json
 M package-lock.json
 M package.json
 M src/admin/question/admin.question-excel.service.ts
 M src/admin/question/admin.question.controller.ts
 M src/admin/question/admin.question.module.ts
 M src/admin/question/admin.question.service.ts
 M src/admin/question/question-excel.mysql.spec.ts
 M src/admin/upload/admin.upload.service.ts
 M src/app.module.ts
 M src/app/auth/app.auth.module.ts
 M src/app/question/app.question.service.ts
 M src/app/question/session/app.question-session.service.ts
 M src/app/question/wrong/app.question-wrong.service.ts
 M src/app/unit/app.unit.service.ts
 M src/common/constants/error-code.enum.ts
 M src/dtos/admin/question/create-question.admin.dto.ts
 M src/dtos/admin/question/get-question-list-query.admin.dto.ts
 M src/dtos/admin/question/get-question-list.admin.dto.ts
 M src/dtos/admin/question/get-question.admin.dto.ts
 M src/dtos/admin/question/update-question.admin.dto.ts
 M src/dtos/admin/unit/get-unit-list.admin.dto.ts
 M src/dtos/admin/unit/get-unit.admin.dto.ts
 M src/dtos/app/question/get-question-session-result.app.dto.ts
 M src/dtos/app/question/get-question.app.dto.ts
 M src/dtos/app/question/submission-answer-request.app.dto.ts
 M src/dtos/app/question/wrong-answer-request.app.dto.ts
 M src/dtos/app/unit/get-unit-list-query.app.dto.ts
 M src/dtos/app/unit/get-unit-list.app.dto.ts
 M src/entities/photo-map.entity.ts
 M src/entities/question.entity.ts
 M src/external/aws-s3/aws-s3.api.adapter.ts
 M src/repositories/answer.repository.ts
 M src/repositories/photo-map-repository.ts
 M src/repositories/question.repository.ts
?? assets/
?? docs/question-import-progress.md
?? docs/question-import-report.md
?? docs/question-import-spike.md
?? docs/question-import.md
?? docs/question-import.sql
?? docs/superpowers/plans/2026-11-24-ai-question-import.md
?? docs/superpowers/plans/2026-11-25-question-import-review-ux.md
?? src/admin/question-group/
?? src/admin/question-import/
?? src/admin/question/question-group-metadata.spec.ts
?? src/app/question/app.question-media.spec.ts
?? src/app/question/session/group-order.util.spec.ts
?? src/app/question/session/group-order.util.ts
?? src/dtos/admin/question-group/
?? src/dtos/admin/question-import/
?? src/entities/question-group.entity.ts
?? src/entities/question-import-asset.entity.ts
?? src/entities/question-import-chunk.entity.ts
?? src/entities/question-import-commit.entity.ts
?? src/entities/question-import-group.entity.ts
?? src/entities/question-import-item.entity.ts
?? src/entities/question-import-job.entity.ts
?? src/entities/question-import-section.entity.ts
?? src/entities/question-search-index.entity.ts
?? src/external/codex/
?? src/repositories/question-import-job.repository.ts
```

#### 프런트

```text
 M src/app/(app)/(auth)/learn/wrong/[wrongId]/_components/WrongQuestionAnswer.tsx
 M src/app/(app)/(auth)/questions/sessions/[sessionId]/_components/QuestionSessionAnswer.tsx
 M src/app/(app)/(auth)/questions/sessions/[sessionId]/result/_components/Result.tsx
 M src/app/admin/(auth)/questions/[id]/_components/Question.tsx
 M src/app/admin/(auth)/questions/_components/Questions.tsx
 M src/app/admin/(auth)/questions/_components/QuestionsTable.tsx
 M src/app/admin/(auth)/questions/page.tsx
 M src/app/admin/_common/sidebar.ts
 M src/app/admin/_hooks/apis/useQuestions.ts
 M src/components/ui/question/Interview.tsx
 M src/components/ui/question/Matching.tsx
 M src/components/ui/question/MultipleChoice.tsx
 M src/components/ui/question/MultipleChoiceInput.tsx
 M src/components/ui/question/MultipleShort.tsx
 M src/components/ui/question/QuestionPrompt.tsx
 M src/components/ui/question/ShortAnswer.tsx
 M src/components/ui/question/TrueFalse.tsx
 M src/lib/http/apis/dtos/admin/question/get-question-list.admin.dto.ts
 M src/lib/http/apis/dtos/admin/question/get-question.admin.dto.ts
 M src/lib/http/apis/dtos/admin/question/update-question.admin.dto.ts
 M src/lib/http/apis/dtos/app/question/get-question-session-result.app.dto.ts
 M src/lib/http/apis/dtos/app/question/get-question.app.dto.ts
 M src/schemas/admin/question.ts
?? src/app/admin/(auth)/question-imports/
?? src/app/admin/(auth)/questions/[id]/_components/QuestionGroupEditor.tsx
?? src/app/admin/_hooks/apis/useQuestionImport.ts
?? src/components/ui/question/QuestionGroupCard.tsx
?? src/lib/http/apis/admin/question-import.ts
?? src/lib/http/apis/dtos/admin/question-import/
?? src/lib/store/stores/question-import-review-store.ts
?? src/schemas/admin/question-import.ts
?? src/utils/clipboard.ts
?? src/utils/request-key.ts
?? src/utils/text-diff.ts
```


## 후속 수정(2026-11-26)

계획서: `docs/superpowers/plans/2026-11-26-question-import-followup.md` (T1~T7). 작업자: Claude(Opus 5.5) 세션. 커밋 없음, 엔티티·DB 구조 변경 없음.

### 한 줄 결론

T1~T7을 모두 구현했고 백엔드 테스트·타입 검사와 프런트 타입 검사·린트(오류 0)가 통과합니다. 화면은 직접 보지 못했으니 아래 "확인 순서"대로 한 번 봐 주세요. 이미 등록된 세트(테스트 데이터)는 반복된 대화가 그대로 남아 있으므로, 파일을 다시 가져와야 고쳐진 지문으로 들어갑니다(V5).

### 작업별 상태

| 작업 | 상태 | 한 일 |
|---|---|---|
| T1 세트 공통 지문 조립 | 완료 | 새 순수 함수 `assemble/group-passage.ts`(머리말 패턴 상수 배열, 내용 기준 블록 중복 제거, 번호 범위). `assembler.ts`가 세트 지문·공통 자료를 만들 때 같은 블록(공백 정리한 글이 같거나 같은 그림 asset)을 한 번만 쓰고, 머리말 줄을 지우고, `title`에 `21~24번`만 넣음. `canonicalSegment`는 중복 제거 후 크기로 후보를 고름(러너가 구간 블록을 넘김). 등록 시 출처는 `importSourceLabel()`로 `{파일명} / {회차} {영역}` |
| T2 학생 화면 세트 표시 | 완료 | `QuestionGroupCard`에서 제목 줄 제거, 지문·그림만. 옛 데이터 대비로 지문 맨 앞 머리말 줄은 표시할 때 감춤(`src/utils/set-heading.ts`). 응시(`QuestionSessionAnswer`)·결과(`Result`)·오답 복습(`WrongQuestionAnswer`) 모두 같은 컴포넌트를 쓰는 것 확인 |
| T6 연결형 왼쪽 순서 | 완료 | `app.question.service.ts` 왼쪽은 id 오름차순, 오른쪽만 섞음. 스펙 추가 |
| T5 등록 중 안내 | 완료 | `RegisterBar.tsx` 안내 상자(묶음 1개/여러 개 문구 분리), 결과 "N문제를 등록했어요." + [등록된 문제 보기] + 남은 문제 안내, 탭을 다시 연 경우 최근 10분 내 등록이면 "조금 전에 N문제를 등록했어요.", 실패 문구를 쉬운 말로 |
| T3 문제 관리 목록 | 완료 | 백엔드 `GET /admin/questions?view=rows`(옵션이 없으면 기존 응답 그대로). 프런트 표를 열 정의 하나로 다시 짜서 머리글·본문·로딩 뼈대가 같은 색 규칙을 씀. 세트는 한 줄 + 화살표로 펼침, 세트 체크박스는 구성원 전체(일부면 중간 상태), "문제 N개 (세트 M개 포함)" |
| T4 세트 한 화면 | 완료 | `/admin/questions/{id}`가 세트 문제면 `QuestionSetView`(위: 세트 이름표·능력단위·출처, 공통 지문·그림 카드 [고치기], 아래: 하위 문제 전체를 학생 화면 모습 + 정답 표시로, 문제마다 [고치기]). 들어온 문제 위치로 스크롤. 한 번에 하나만 편집, 저장 안 한 내용이 있으면 확인 창 |
| T7 버튼·문구 점검 | 완료 | 아래 "T7에서 줄이거나 옮긴 버튼" 참고 |

### 인수 기준(계획서 6장)

| 기준 | 확인 | 근거 |
|---|---|---|
| 반복 세트를 가져오면 대화 한 번, 머리말 없음 | 코드·스펙으로 확인 | `assembler.spec.ts` "keeps a set passage once…"(머리말+소개+대화 4번 반복 → 소개·대화 한 번, 제목 `21~24번`). 실제 HWPX 재가져오기는 하지 않음(가져오기 작업 생성 금지) |
| 학생 화면에 지문·그림만, 원본 머리말 없음 | 코드로 확인 | `QuestionGroupCard`, `hideLeadingSetHeading`. 화면은 미확인 |
| 목록에서 세트 한 줄·펼침·페이지 경계 안 쪼개짐·열 색 일정 | 코드 + 개발 DB 읽기 확인 | 개발 DB에 읽기 전용(`synchronize: false`, SELECT만)으로 새 조회를 돌려 봄: 가져오기 2번 기준 줄 125개·세트 8개·문제 140개, 7줄씩 18쪽을 돌려 125줄이 모두 한 번씩, 중복 없음, 세트마다 구성원 전체가 한 쪽에 들어옴. 열 색은 `COLUMNS` 하나로 통일(화면 미확인) |
| 세트의 어느 문제를 눌러도 한 화면, 문제마다 [고치기] | 코드로 확인 | `QuestionDetail` → `QuestionSetView`. 화면 미확인 |
| 등록 중 "다른 화면으로 가도 된다" 안내, 끝나면 몇 문제 | 코드로 확인 | 서버가 연결 끊김과 상관없이 끝까지 처리하는지 확인함: 컨트롤러·커밋 서비스에 요청 취소 처리가 없고, 같은 요청 키로 다시 보내면 작업 잠금을 기다린 뒤 이미 만든 결과를 돌려줌(`admin.question-import-commit.service.ts`의 `existing()`). 그래서 묶음 1개일 때만 "가도 돼요"를 쓰고, 묶음이 여럿이면 "이 화면에 있어 주세요"를 씀 |
| 연결형 왼쪽 원래 순서 | 스펙으로 확인 | `app.question-media.spec.ts` |
| 출처에 회차 | 스펙으로 확인 | `import-source-label.spec.ts`. 이미 등록된 문제의 출처는 그대로(V5) |
| 엔티티·DB 구조 불변, 커밋 없음, 검증 통과 | 확인 | `src/entities/` 아래 이번 세션에 고친 파일 없음(계획서 파일보다 새로 바뀐 엔티티 파일 없음), 두 저장소 마지막 커밋 그대로(`95549a3`, `0b3fc02`). 검증 결과는 아래 |
| 이 보고서 절 | 이 절 | |

### 마지막으로 돌린 검증

```
jei-cbt$ npx tsc --noEmit -p tsconfig.build.json      → 오류 없음
jei-cbt$ npm test -- --runInBand                       → Test Suites: 2 skipped, 35 passed / Tests: 24 skipped, 156 passed
         (건너뛴 2개는 격리 MySQL을 켤 때만 도는 기존 통합 테스트)
jei-cbt$ npx eslint "{src,apps,libs,test}/**/*.ts"     → 이번에 손댄 파일은 오류 0.
         트리 전체로는 3,243개(그중 3,171개가 기존 파일의 CRLF 줄끝 "Delete ␍", 나머지 72개도 손대지 않은 파일의 미사용 import·prettier)
jei-cbt-frontend$ npx tsc --noEmit                     → 오류 없음
jei-cbt-frontend$ npm run lint                         → 0 errors, 80 warnings(손댄 파일의 경고는 원래 있던 미사용 import·deps 경고)
```

백엔드 `npm run lint`는 스크립트에 `--fix`가 붙어 있어 트리 전체(남의 미커밋 파일 포함)를 고쳐 쓰므로 돌리지 않고, 같은 대상을 `--fix` 없이 검사한 뒤 이번에 손댄 파일만 고쳤습니다.

### 확인하지 못한 것

- 화면 전체(브라우저를 볼 수 없음). 특히 표 색, 세트 펼침, 세트 화면 스크롤 위치, 등록 안내 상자의 모양.
- 실제 파일 다시 가져오기(가져오기 작업 생성 금지). 조립 결과는 스펙으로만 확인.
- 격리 MySQL 통합 테스트(`QUESTION_EXCEL_TEST_DB` 환경 없음). 줄 단위 조회는 대신 개발 DB 읽기 전용 실행으로 확인.
- 세트 화면에서 저장하지 않은 수정이 있을 때 **왼쪽 메뉴 링크**로 이동하면 확인 창이 뜨지 않습니다(Next 앱 내부 이동은 이 화면에서 막을 수 없음). [목록으로]·다른 문제의 [고치기]·공통 지문 [고치기]·[취소]·브라우저 닫기/새로고침은 확인합니다.
- 묶음이 여러 개(500문제 초과)인 등록은 문구만 코드로 확인.

### 계획서와 다르게 한 곳과 이유

1. **원인 세부**: 계획서는 `passage.refs` 반복을 원인으로 봤지만, 실제 저장값(가져오기 초안 그룹 14)을 보면 지문 쪽 줄은 기존 코드가 이미 줄 단위로 지우고 있었고, 네 번 반복된 대화는 **공통 자료(materials)** 블록(b1574·b1583·b1594·b1603)에서 왔습니다. 그래서 지문과 자료를 함께 블록 단위로 중복 제거합니다(그림은 asset id 기준. 추출 단계에서 sha256이 같은 그림은 같은 asset이 됩니다).
2. **세트 제목**: 머리말이 없으면 null 대신 세트 구성원 번호(2개 이상, 숫자)로 `21~24번`을 만듭니다. 둘 다 없으면 null.
3. **출처 회차**: 구간 이름에 회차를 넣는 코드는 이미 분석 단계에 있었고, 63515번의 가져오기는 그 변경 전에 분석된 것이라 이름에 회차가 없었습니다. 등록 시점에 구간의 `round`·`subject`로 출처를 만들게 바꿔, 이름이 어떻게 저장돼 있든 회차가 들어갑니다.
4. **줄 단위 조회 위치**: 새 경로 대신 기존 경로에 `view=rows` 옵션을 더했습니다(`/admin/questions/:id`와 경로가 겹치지 않게). 목록 호출부는 문제 관리 화면 하나뿐이었습니다(엑셀 내려받기·일괄 삭제는 다른 경로).
5. **문제 수 셈**: "문제 N개"는 화면의 줄에 담긴 문제 수입니다(검색에 걸린 세트는 구성원 전체를 셈). 검색에 걸린 구성원에는 "찾은 문제" 표시를 붙입니다(일부만 걸렸을 때만).
6. **공통 지문 [고치기]**: 기존 대화 상자 편집을 그대로 씁니다(버전 확인 포함). 하위 문제 [고치기]는 계획대로 그 자리에서 기존 편집 폼으로 바뀝니다.
7. **T7 범위 안 추가 정리**: 가져오기 검토의 "학생에게 보일 모습" 미리보기도 세트 제목을 빼서 T2 학생 화면과 같게 맞췄습니다.
8. **줄 번호 차이**: `assembler.ts` 지문 조립은 계획서 351~373행 → 실제 348~378행. `app.question.service.ts` 왼쪽 섞기 128행, `QuestionGroupCard.tsx` 65행, `RegisterBar.tsx` 105~175행, `question.repository.ts` 90~132행은 계획서와 같았습니다.
9. **줄끝**: 편집 도중 일부 파일이 CRLF로 저장돼, 이번에 손댄 파일만 저장소 기준(LF, `core.autocrlf=input`)으로 되돌렸습니다. 커밋될 내용은 같습니다.

### 사용자 확인 순서 (`http://192.168.0.7:3001`)

1. **문제 관리** 목록: 세트가 "세트 · 21~24번 · 3문제"처럼 한 줄인지, 화살표(▸)를 누르면 아래에 하위 문제가 들여쓰기 돼 펼쳐지는지. 열 색이 No·문제 이름·출처(넓은 화면) 순으로 번갈아 칠해지는지, 불러오는 중 뼈대도 같은지. 화면 폭을 줄이면 출처가 문제 이름 아래 작은 글씨로 옮겨 가는지.
2. 위 개수 문구가 "문제 N개 (세트 M개 포함)"인지, 페이지를 넘겨도 세트가 두 쪽에 나뉘지 않는지.
3. 세트 줄 체크박스를 누르면 구성원이 모두 골라지는지, 펼쳐서 하나만 풀면 세트 체크박스가 중간 상태(–)가 되는지. 고르면 그때만 "N개 골랐어요 / 고른 문제 삭제 / 고르기 취소"가 나타나는지.
4. 세트 이름이나 하위 문제를 눌러 **세트 화면**: 위에 함께 보는 지문·그림, 아래에 문제 전체가 정답 표시와 함께 보이는지, 눌렀던 문제로 스크롤되는지. 문제 하나의 [고치기] → 편집 폼 → 저장/취소, 고친 채로 다른 문제 [고치기]나 [목록으로]를 누르면 확인 창이 뜨는지. 공통 지문 [고치기]도 저장되는지.
5. 학생 계정으로 세트 문제를 풀어 보고(응시·결과·오답 복습), "[21~24번 문항] …" 줄과 세트 제목이 안 보이는지. 연결형 문제의 왼쪽이 ㉠㉡㉢ 순서인지.
6. **AI 문서 등록**에서 문제를 등록할 때 안내 상자 문구, 끝난 뒤 "N문제를 등록했어요." 문구, 등록 중 다른 메뉴로 갔다가 돌아왔을 때 결과가 나오는지.
7. 63515번 세트처럼 이미 등록된 세트는 대화가 여전히 여러 번 보입니다(데이터 그대로). 같은 파일을 다시 가져오면 한 번만 들어가는지 확인해 주세요.

### T7에서 줄이거나 옮긴 버튼

| 화면 | 전 | 후 | 이유 |
|---|---|---|---|
| 문제 관리 목록 머리 | [엑셀 다운로드] [일괄 업로드] 두 버튼 | [엑셀 ▾] 메뉴 하나 안의 두 항목 | 자주 쓰지 않는 동작을 더보기로. 기능 그대로 |
| 문제 관리 목록 선택 막대 | 늘 보이는 "선택 0개 / 최대 500개" + 빨간 [선택한 문제 삭제] + [선택 해제] | 고른 문제가 있을 때만 보이고, 삭제는 테두리 버튼 [고른 문제 삭제](빨간 글씨), [고르기 취소] | 강조 버튼은 [개별 등록] 하나만. 빨간 채움 버튼은 확인 창의 마지막 [N개 삭제]에만 |
| 삭제 확인 창 | 목록에 `#63515` 같은 내부 번호 | 문제 이름과 능력단위만 | 내부 번호 숨김 |
| 문제 관리 목록 출처 필터 | "가져오기 작업 2 · 출처 필터 해제" | "이 파일에서 AI로 가져온 문제만 보고 있어요. · 모든 문제 보기" | 내부 번호·개발 용어 제거 |
| 세트 상세 | 위에 공통 자료 카드 + [세트 공통 자료 수정], 아래 문제 한 개 편집 화면 | [목록으로] 하나 + 공통 지문 [고치기] + 문제마다 [고치기] | V3. 강조 버튼 없음(편집 중 저장은 기존 하단 막대) |
| 공통 지문 편집 창 | "세트 제목" 입력, [공통 자료 저장] | "세트 이름표 (관리자 화면에만 보여요)", [저장] | 쉬운 말 |
| 가져오기 등록 부분 | 실패 시 [다시 확인] | [다시 등록] + "이미 등록된 문제가 두 번 들어가지는 않아요." | 무엇을 하면 되는지 바로 알게 |
| 가져오기 등록 내역 | `문제 63515` 링크만 | 위에 "아래 번호는 문제 관리 목록의 No예요." 한 줄 | 번호의 뜻을 알림(링크는 그대로) |
| 가져오기 과목 연결·문제 확인 | — | 바꾸지 않음 | 이미 화면마다 강조 버튼 하나([문제 확인으로 이동] / [맞아요, 다음 문제])이고 영문 코드가 보이지 않음 |

삭제한 기능은 없습니다.

### 바뀐 파일(이번 절)

- 백엔드: `src/admin/question-import/assemble/group-passage.ts`(새), `group-passage.spec.ts`(새), `assembler.ts`, `assembler.spec.ts`, `runner/question-import-analysis.service.ts`, `admin.question-import-commit.service.ts`, `import-source-label.spec.ts`(새), `src/app/question/app.question.service.ts`, `app.question-media.spec.ts`, `src/repositories/question.repository.ts`, `src/admin/question/question-rows.ts`(새), `question-rows.spec.ts`(새), `admin.question.service.ts`, `admin.question.controller.ts`, `src/dtos/admin/question/get-question-list.admin.dto.ts`, `get-question-list-query.admin.dto.ts`
- 프런트: `src/utils/set-heading.ts`(새), `src/components/ui/question/QuestionGroupCard.tsx`, `question-imports/_components/review/RegisterBar.tsx`, `review/ReviewResult.tsx`, `CommitHistory.tsx`, `questions/_components/QuestionsTable.tsx`, `Questions.tsx`, `QuestionBulkDelete.tsx`, `QuestionExcel.tsx`, `questions/[id]/page.tsx`, `[id]/_components/Question.tsx`, `QuestionGroupEditor.tsx`, `QuestionDetail.tsx`(새), `QuestionSetView.tsx`(새), `AdminQuestionPreview.tsx`(새), `src/app/admin/_hooks/apis/useQuestions.ts`, `src/lib/http/apis/dtos/admin/question/get-question-list.admin.dto.ts`

### 저장소별 `git status --short`

#### 백엔드 (`jei-cbt`, 마지막 커밋 `95549a3` 그대로)

```text
 M nest-cli.json
 M package-lock.json
 M package.json
 M src/admin/question/admin.question-excel.service.ts
 M src/admin/question/admin.question.controller.ts
 M src/admin/question/admin.question.module.ts
 M src/admin/question/admin.question.service.ts
 M src/admin/question/question-excel.mysql.spec.ts
 M src/admin/upload/admin.upload.service.ts
 M src/app.module.ts
 M src/app/auth/app.auth.module.ts
 M src/app/question/app.question.service.ts
 M src/app/question/session/app.question-session.service.ts
 M src/app/question/wrong/app.question-wrong.service.ts
 M src/app/unit/app.unit.service.ts
 M src/common/constants/error-code.enum.ts
 M src/dtos/admin/question/create-question.admin.dto.ts
 M src/dtos/admin/question/get-question-list-query.admin.dto.ts
 M src/dtos/admin/question/get-question-list.admin.dto.ts
 M src/dtos/admin/question/get-question.admin.dto.ts
 M src/dtos/admin/question/update-question.admin.dto.ts
 M src/dtos/admin/unit/get-unit-list.admin.dto.ts
 M src/dtos/admin/unit/get-unit.admin.dto.ts
 M src/dtos/app/question/get-question-session-result.app.dto.ts
 M src/dtos/app/question/get-question.app.dto.ts
 M src/dtos/app/question/submission-answer-request.app.dto.ts
 M src/dtos/app/question/wrong-answer-request.app.dto.ts
 M src/dtos/app/unit/get-unit-list-query.app.dto.ts
 M src/dtos/app/unit/get-unit-list.app.dto.ts
 M src/entities/photo-map.entity.ts
 M src/entities/question.entity.ts
 M src/external/aws-s3/aws-s3.api.adapter.ts
 M src/repositories/answer.repository.ts
 M src/repositories/photo-map-repository.ts
 M src/repositories/question.repository.ts
?? assets/
?? docs/question-import-progress.md
?? docs/question-import-report.md
?? docs/question-import-spike.md
?? docs/question-import.md
?? docs/question-import.sql
?? docs/superpowers/plans/2026-11-24-ai-question-import.md
?? docs/superpowers/plans/2026-11-25-question-import-review-ux.md
?? docs/superpowers/plans/2026-11-26-question-import-followup.md
?? src/admin/question-group/
?? src/admin/question-import/
?? src/admin/question/question-group-metadata.spec.ts
?? src/admin/question/question-rows.spec.ts
?? src/admin/question/question-rows.ts
?? src/app/question/app.question-media.spec.ts
?? src/app/question/session/group-order.util.spec.ts
?? src/app/question/session/group-order.util.ts
?? src/dtos/admin/question-group/
?? src/dtos/admin/question-import/
?? src/entities/question-group.entity.ts
?? src/entities/question-import-asset.entity.ts
?? src/entities/question-import-chunk.entity.ts
?? src/entities/question-import-commit.entity.ts
?? src/entities/question-import-group.entity.ts
?? src/entities/question-import-item.entity.ts
?? src/entities/question-import-job.entity.ts
?? src/entities/question-import-section.entity.ts
?? src/entities/question-search-index.entity.ts
?? src/external/codex/
?? src/repositories/question-import-job.repository.ts
```

#### 프런트 (`jei-cbt-frontend`, 마지막 커밋 `0b3fc02` 그대로)

```text
 M src/app/(app)/(auth)/learn/wrong/[wrongId]/_components/WrongQuestionAnswer.tsx
 M src/app/(app)/(auth)/questions/sessions/[sessionId]/_components/QuestionSessionAnswer.tsx
 M src/app/(app)/(auth)/questions/sessions/[sessionId]/result/_components/Result.tsx
 M src/app/admin/(auth)/questions/[id]/_components/Question.tsx
 M src/app/admin/(auth)/questions/[id]/page.tsx
 M src/app/admin/(auth)/questions/_components/QuestionBulkDelete.tsx
 M src/app/admin/(auth)/questions/_components/QuestionExcel.tsx
 M src/app/admin/(auth)/questions/_components/Questions.tsx
 M src/app/admin/(auth)/questions/_components/QuestionsTable.tsx
 M src/app/admin/(auth)/questions/page.tsx
 M src/app/admin/_common/sidebar.ts
 M src/app/admin/_hooks/apis/useQuestions.ts
 M src/components/ui/question/Interview.tsx
 M src/components/ui/question/Matching.tsx
 M src/components/ui/question/MultipleChoice.tsx
 M src/components/ui/question/MultipleChoiceInput.tsx
 M src/components/ui/question/MultipleShort.tsx
 M src/components/ui/question/QuestionPrompt.tsx
 M src/components/ui/question/ShortAnswer.tsx
 M src/components/ui/question/TrueFalse.tsx
 M src/lib/http/apis/dtos/admin/question/get-question-list.admin.dto.ts
 M src/lib/http/apis/dtos/admin/question/get-question.admin.dto.ts
 M src/lib/http/apis/dtos/admin/question/update-question.admin.dto.ts
 M src/lib/http/apis/dtos/app/question/get-question-session-result.app.dto.ts
 M src/lib/http/apis/dtos/app/question/get-question.app.dto.ts
 M src/schemas/admin/question.ts
?? src/app/admin/(auth)/question-imports/
?? src/app/admin/(auth)/questions/[id]/_components/AdminQuestionPreview.tsx
?? src/app/admin/(auth)/questions/[id]/_components/QuestionDetail.tsx
?? src/app/admin/(auth)/questions/[id]/_components/QuestionGroupEditor.tsx
?? src/app/admin/(auth)/questions/[id]/_components/QuestionSetView.tsx
?? src/app/admin/_hooks/apis/useQuestionImport.ts
?? src/components/ui/question/QuestionGroupCard.tsx
?? src/lib/http/apis/admin/question-import.ts
?? src/lib/http/apis/dtos/admin/question-import/
?? src/lib/store/stores/question-import-review-store.ts
?? src/schemas/admin/question-import.ts
?? src/utils/clipboard.ts
?? src/utils/request-key.ts
?? src/utils/set-heading.ts
?? src/utils/text-diff.ts
```

### 제안

- 테스트 데이터 세트(63515번 등)는 대화가 여러 번 저장돼 있으니, 같은 파일을 새로 가져와 등록한 뒤 옛 문제는 목록의 일괄 삭제로 지우는 것을 권합니다(V5대로 자동 정정은 하지 않음).
- 세트 화면에서 왼쪽 메뉴로 이동할 때도 저장 안 한 내용을 묻고 싶다면, 관리자 레이아웃 전체에 "편집 중" 상태를 두고 메뉴 링크가 그것을 보게 하는 공통 장치가 필요합니다.
- 500문제를 넘는 등록은 지금 브라우저가 묶음을 이어 보내므로 화면을 지켜야 합니다. 서버에서 묶음을 이어 처리하면 이 경우에도 "나가도 돼요"를 쓸 수 있습니다(V1에서 하지 않기로 한 범위).
- 문제 관리 목록의 No 열은 내부 번호입니다. 선생님들이 쓰지 않는다면 다음에 열을 빼는 것도 검토해 볼 만합니다(이번에는 계획 범위 밖이라 두었습니다).
- 백엔드 트리 전체에 기존 CRLF 줄끝 lint 오류가 3천여 개 있습니다. 커밋 전에 저장소 차원에서 한 번에 정리하면 `npm run lint`가 다시 쓸모 있어집니다.

### 추가: 문제 상세 미리보기

배경: 63506번(세트 아님)이 "인식이 덜 된 것 같다"는 지적. 데이터(발문, 대화 3줄의 `additionalText`, "교육장 후보지 리스트" 표 사진 1장, 보기 4개, 정답 ③)는 완전했고, 세트가 아닌 문제의 상세가 수정 폼만 보여 줘서 사진이 [사진 관리 (1)]을 눌러야만 보였던 것이 원인입니다.

#### 한 일

- `questions/[id]/_components/QuestionCard.tsx`(새): 세트 화면의 하위 문제 카드를 공용 컴포넌트로 뺐습니다. 처음에는 `AdminQuestionPreview`(발문, 문제 아래 글, 사진(누르면 확대), 보기와 정답 표시, 해설)를 보여 주고 [고치기]를 누르면 기존 수정 폼으로 바뀌며, 저장·취소하면 미리보기로 돌아옵니다. 저장 안 한 수정 확인(`useEditGuard`)도 같은 파일로 옮겨 세트 화면과 낱개 화면이 같은 방식을 씁니다.
- `SingleQuestionView.tsx`(새): 세트가 아닌 문제의 상세. 위에 "문제 보기" + 능력단위·출처, 버튼은 [목록으로]와 카드의 [고치기] 하나뿐입니다. `QuestionDetail.tsx`가 세트가 아니면 이 화면을 씁니다. `QuestionSetView.tsx`는 같은 카드·확인 방식을 쓰도록 바꿨고 동작은 그대로입니다.
- 수정 폼(`Question.tsx`): 머리글의 [사진 관리 (N)] 대신 "문제 사진" 칸에 지금 붙은 사진을 작은 그림으로 보여 주고 그 옆에 [사진 바꾸기](사진이 없으면 [사진 넣기])를 둡니다. 누르면 기존 사진 관리 창이 열립니다.
- 미리보기 보강(`AdminQuestionPreview.tsx`): 사진·보기·정답 목록이 비어 있어도 깨지지 않게 했고, 빈칸 채우기는 제목의 `{0}`을 "( 빈칸 1 )"처럼 보여 주며, OX 정답이 없으면 "정답이 없어요."라고 씁니다. 문제를 불러오지 못하면 카드에 쉬운 말로 알립니다.
- 새 문제 등록(`/admin/questions/create`)은 `QuestionDetail`을 거치지 않으므로 처음부터 수정 폼 그대로이고, 사진 칸도 나오지 않습니다(저장 전에는 사진을 붙일 수 없어 예전에도 버튼이 없었음).

#### 유형별 확인(코드)

미리보기는 수정 폼이 쓰는 것과 같은 응답 필드를 읽습니다: 선다형 `choices`, OX `correctAnswer`, 단답형 `correctAnswers`, 빈칸 채우기 `correctAnswers.orderIndex`, 연결형 `items.leftItem/rightItem`, 면접형 `answer`. 사진이 없으면 사진 칸이 그려지지 않고, 해설이 없으면 해설 칸도 없습니다. 목록에 없는 유형은 발문·사진만 보여 줍니다.

#### 검증

```
jei-cbt-frontend$ npx tsc --noEmit                → 오류 없음
jei-cbt-frontend$ npm run lint                    → 0 errors, 80 warnings(앞과 같음, questions/[id] 아래 경고는 원래 있던 미사용 import 1개)
```

백엔드는 이번 추가에서 바꾸지 않았습니다. 새·수정 파일은 모두 LF 줄끝입니다. 커밋 없음.

#### 확인하지 못한 것

- 화면(브라우저를 볼 수 없음): 사진 확대, 작은 사진 칸의 배치, 미리보기와 수정 폼 전환.
- 왼쪽 메뉴로 이동할 때의 저장 안 한 수정 확인은 세트 화면과 마찬가지로 되지 않습니다(화면 안 버튼·브라우저 닫기/새로고침만).

#### 사용자 확인 순서 (`http://192.168.0.7:3001`)

1. `/admin/questions/63506`을 엽니다. 위에 "문제 보기"와 능력단위·출처, 아래에 발문, 대화 3줄, "교육장 후보지 리스트" 표 사진, 보기 4개(③에 "정답")가 보이는지. 사진을 누르면 크게 보이는지.
2. 버튼이 [목록으로]와 [고치기]뿐인지. [고치기]를 누르면 수정 폼이 나오고, "문제 사진" 칸에 표가 작게 보이며 옆에 [사진 바꾸기]가 있는지.
3. 글자를 하나 고친 채로 [취소]나 [목록으로]를 누르면 "고친 내용을 저장하지 않았어요." 확인 창이 뜨는지. 저장하면 미리보기로 돌아오고 고친 내용이 보이는지.
4. 사진이 없는 문제, OX·단답형·연결형·빈칸 채우기 문제를 하나씩 열어 미리보기가 깨지지 않는지(빈칸은 "( 빈칸 1 )"로 보이는지).
5. [개별 등록]으로 새 문제 화면을 열면 예전처럼 바로 입력 폼인지.
