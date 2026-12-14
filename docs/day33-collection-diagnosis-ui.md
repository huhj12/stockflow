# DAY 33 개인 수집 이력과 실패 진단 화면

## 범위와 브랜치

DAY32 PR52(6714427)이 dev 미병합이므로 codex/day33-collection-diagnostics-ui는 그 브랜치에서 분기했다. PR 대상은 codex/day32-operations-hardening이며 PR52 병합 후 dev로 변경한다. 기존 미추적 apps/web/AGENTS.md는 보존한다. 설치된 Next Route Handler/Client Component 가이드와 기존 API/Provider/차트/테스트를 재사용했다.

운영 DB·서버·cron을 변경하지 않는다. 실제 KIS 호출·재수집·복구 적용·스키마 이행·백업/복원은 실행하지 않는다. 새 진단 조회는 인증된 개인 /archive에만 제공한다. 공개 Mock 화면과 분리하고 브라우저 영속 저장에 이력·진단·인증을 기록하지 않는다.

## 화면 동작

기존 수집 상태 카드 아래의 수집 이력 및 실패 진단을 열면 최근 KIS 실행 최대50건을 조회한다. 닫힌 동안 추가 이력 요청은 없으며, 실행을 선택하면 대상 스냅샷과 실패 진단의 첫 페이지를 독립적으로 병렬 조회한다. 기존 종목 검색·차트와 오류/로딩을 분리한다.

선택 UI는 키보드와 모바일에서 사용할 수 있는 label/select다. 시작/종료 시각은 KST, 요청 구간은 날짜 문자열, 시도/성공/실패/처리 행 수는 원래 기록이다. 대상은6자리 문자열 코드로 표시하며 현재 종목명 조회를 종목별로 추가하지 않는다. 코드의 앞자리0과 영문을 보존한다.

대상·진단은 기본50개씩 더 보기로 추가한다. 진단 ID/커서는 bigint 범위의 십진수 문자열로 끝까지 유지하고 Number로 바꾸지 않는다. 각 페이지의 코드/ID 정렬과 중복·다음 커서의 진행을 검증한다. 다음 페이지 오류는 기존 내용을 보존하며 같은 커서 재시도가 가능하다.

과거 diagnosticsVersion0은 실패 원인 분류가 없다는 안내와 API가 허용한 기록된 실패 코드만 보여 준다. 대상 available=false는 스냅샷 없음이며0종목과 구분한다. available=true/빈 목록과 저장된 진단 없음도 별도로 안내한다. 진단은 안전한 범주·단계·횟수·요청 구간·HTTP 상태·관측 시각만 표시한다. 원문 오류/URL/키/계좌/가격 필드는 전달/표시하지 않는다.

재시도 가능은 저장된 분류이며 실행 버튼이 아니다. running/interrupted는 프로세스 생존 여부가 아니고, 빈 응답 관측은 휴장/거래정지 판정이 아니다. 처리 행 수는 신규 고유 일봉 수가 아니다. 페이지별 조회 시점이 다르므로 여러 페이지를 하나의 원자적 전체 스냅샷으로 표현하지 않는다. 진단이 없다는 사실도 모든 실패나 미시도 구간의 부재를 보장하지 않는다.

## API와 BFF 계약

기존 GET /api/archive/collection-runs는 쿼리 생략 시 기존처럼 최근 전체 실행50건과 기존 failure_codes를 유지한다. source=kis 또는 fixture 선택을 추가하며 배열·다른 값은400이다. SQL에서 source 필터를 LIMIT 이전에 적용하고 started_at DESC,id DESC로 정렬한다. failedCount를 추가해 원래 failure_codes 길이를 집계한다. 스키마/기존 실행 데이터는 변경하지 않는다. 공통 ArchiveCollectionRunRecord 계약은 기존 snake_case 날짜 전송 형식을 보존하고, repository는 날짜를 ISO 문자열로 변환한다.

기존 issues/targets API는 유지한다. 공통 ArchiveDiagnosisPage·실패 enum·코드 검사기를 재사용하고 UUID 검사와 ArchiveTargetPage 계약을 shared에 추가했다.

개인 GET BFF 허용 경로:

- /archive/data/collection-runs: source=kis를 서버에서 강제한다. 쿼리는 source만 선택적으로 허용한다.
- /archive/data/collection-runs/:uuid/issues: limit1~100, after는0 또는 양수 bigint 문자열.
- /archive/data/collection-runs/:uuid/targets: limit1~100, after는6자리 대문자/숫자 코드.

진단 경로의 source는 생략/kis만 허용하며 실제 upstream은 기존 KIS 전용 계약이다. 알 수 없는/중복 쿼리, 잘못된 코드/UUID/범위는400/404다. POST·apply·collect 등 실행 경로는 제공하지 않는다. GET만 추가한다.

BFF는 기존 서버 전용 URL·Basic 전달·redirect 거부·8초 제한·AbortSignal·no-store를 재사용한다. 응답은 공통 parser로 검증 후 필요한 필드만 다시 구성한다. 이력의 raw failure_codes 및 알려지지 않은 추가 필드도 브라우저에 전달하지 않는다. 다른 run/source, 잘못된 순서/커서/범주/시각/집계 등은 고정502로 숨긴다. 브라우저도 같은 parser를 사용한다. 무인증 유효 조회는401이며 공개 배포에서 비활성 상태는404다.

## 수명주기와 접근성

기존 QueryClientProvider와 private-archive 키 공간을 사용한다. 이력, issues/runId, targets/runId를 분리하고 retry=false, staleTime30초, gcTime0을 적용한다. 주기 polling·별도 상태 라이브러리는 추가하지 않는다. 포커스/네트워크 복귀와 수동 새로고침의 기존 Query 동작을 사용한다.

새로고침 실패 시 이전 결과임을 알리고 재시도를 제공한다. 인증 만료는 새로고침/다시 로그인 안내, 삭제된 실행은 이력 갱신 안내다. 실행 변경은 key로 진단 컴포넌트를 교체해 페이지 상태를 초기화하고 진행 중 요청을 취소한다. 패널 닫기/화면 이탈은 조회 컴포넌트를 unmount해 데이터와 요청을 정리한다. 닫은 후 다시 열면 선택을 새로 시작한다.

영역 제목·label/select·aria-expanded/controls/busy·로딩 status·오류 alert·키보드 더 보기를 제공한다. Escape는 패널을 닫고 열기 버튼으로 포커스를 복귀한다. 모바일320px에서 가로 넘침을 검사했다. 개인/공개 차트와 구독 수명주기는 수정하지 않는다.

## 검증

단위는 이력 필드 투영, source/UUID/상태/숫자/날짜 검증, legacyUnknown, bigint 커서·코드 순서, BFF의 KIS 강제/인증/쿼리/실행 경로 차단/원문 은폐를 다룬다.

격리 PostgreSQL 통합은 source 필터가 최근50 제한보다 먼저 적용되는지 검증하기 위해 최신 fixture 실행51개를 합성으로 추가한다. KIS 조회는 여전히50개이고 source 생략의 기존 관리자 계약은 fixture를 포함한다. 원본 운영 DB나 실제 KIS는 사용하지 않는다.

개인 E2E는 지연 조회·목록/대상/진단·50→다음 페이지·정확한 bigint 커서·이전 원인 불명/스냅샷 부재/빈 스냅샷·오류/재시도·캐시 이전 결과·오래된 응답 차단·선택 변경/닫기 취소·인증/메서드 경계·모바일/포커스/영속 저장 없음 등을 검증한다. 실제 서비스 대신 기존 합성 fixture 서버를 사용한다. 데스크톱1440px/모바일320px 합성 화면도 직접 확인했다.

초기 신규 E2E 두 건은 실제 검색창 접근성 이름과 인증 fixture 범위 지정 오류로 실패했다. 테스트 이름/인증 범위를 수정하고 재실행한다. 추가 빈 응답 테스트의 공통 helper 범위도 테스트 모듈에서 정리했다. 최종 성공·실패·제외 수와 전체 CI 결과는 PR 보고에서 구분한다. 기존 공개/개인/백업/복원/이미지 리허설을 유지한다.

## 남은 범위

이 화면은 운영 수집 제어나 자동 복구가 아니다. 이력은 최근50건까지만 제공하며 전체 이력 페이지네이션·실시간 진단 스트림은 별도다. 같은 source의 상태가 조회 사이에 변할 수 있어 필요하면 새로고침한다. 배포할 때는 source 필터/failedCount와 새 BFF를 포함한 검증된 웹/API 조합을 함께 반영해야 한다. 기존 운영 API와 새 화면을 임의 혼합하지 않는다. PR 병합·운영 적용은 별도 명시적 승인 후 진행한다.

기존 실제 Nest→BFF→브라우저 릴리스 리허설에도 합성 KIS 실패 실행/대상/진단을 추가해 새 화면의 실제 연결과 조회 전후 진단 지문 불변을 검증한다. 운영 데이터는 사용하지 않는다.

로컬 최종 검증: format:check/lint/typecheck/build 통과, 단위234개 통과+Windows symlink1개 제외(총235), 개인 E2E52개·공개 E2E43개 통과. 기존3000 포트 충돌 후 기존 서버를 유지하고3500/4300에서 공개 검증했으며 기본 빌드를 복구했다. 격리 PostgreSQL 및 실제 Nest/BFF/브라우저 진단 조회·지문 불변 리허설도 통과했다. 최종 CI/자동 리뷰 결과는 PR에서 확인한다.

최초 CI의 개인 E2E는 기존 영문 코드 관심종목 복원 검사 한 건이 실패했다. 실패 증빙에서 새로고침 후 관심종목0개를 확인했고, 등록 직후 Web Locks 기반 비동기 영속화가 완료되기 전에 새로고침하던 경합을 수정했다. 저장 상태를 실제 localStorage에서 확인한 뒤 새로고침하는 순서로 검사를 정리하며 재시도 횟수/시간 제한을 늘려 숨기지 않는다. 앱 저장소 구현은 변경하지 않았다.
