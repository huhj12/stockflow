# DAY 27 수집 진단 저장·조회

## 범위

DAY26 PR43이 미병합이므로 해당 브랜치에서 codex/day27-collection-diagnostics를 만들고 부모 브랜치 대상으로 PR을 올린다. 부모 병합 후 dev로 변경한다. 기존 미추적 AGENTS.md와 운영 DB·수집 일정·이미지는 보존한다. 실제 KIS 호출/운영 마이그레이션/PR 병합은 수행하지 않는다.

이번 기능은 관리자 API·Swagger 조회까지이며 WTS 진단 패널과 복구 명령은 미구현이다. Basic 조회 권한으로 수집 실행을 허용하지 않는다.

## v3 추가형 스키마

명시적 CLI migrate가 같은 트랜잭션 안에서 v1/v2/v3·시드를 적용한다. 새 marker3, archive_collection_runs.diagnostics_version(default0), archive_collection_targets(run_id,code PK), archive_collection_issues(bigserial id,run_id,code nullable,date_from/to,category,stage,attempts,retryable,http_status nullable,observed_at)를 추가한다. FK는 기존 실행과 종목을 참조하며 기존 행·사용자 제약을 삭제하지 않는다.

issues는 허용 enum·0~3 횟수·정상 구간·HTTP100~599·코드 형식을 DB에서도 제한한다. 원문 오류/응답/URL/키/계좌/가격 컬럼은 없다. run_id/id 인덱스로 진단 커서를 조회한다. 새 실행과 대상 스냅샷은 BEGIN→seed→run(version3)→targets→COMMIT으로 원자적으로 만든다. 중복 대상 등 저장 실패는 실행/대상을 함께 롤백한다.

check는 READ ONLY 스냅샷에서 marker3·최대버전3·기존 테이블/master_as_of·진단 두 테이블·integer 진단 버전 컬럼의 최소 조건을 확인한다. 전체 제약/인덱스 적합성 인증은 아니다. 미래버전4 이상은 migrate 전 거부한다. v2 운영 DB에는 자동 적용하지 않으며 업그레이드 전 백업/복원·이미지 조합을 검증해야 한다. 이전 v2 check는 v3를 지원하지 않으므로 롤백 시 호환성을 별도 확인한다.

## 기록 의미

새 수집은 시작 시 코드 집합을 저장한다. 메타데이터가 바뀌어도 대상 목록은 바뀌지 않는다. 요청 구간은 실행 기록의 date_from/to다. 조회 API에는 스냅샷을 수정/삭제하는 경로가 없다.

구간 실패는 code·구간·안전한 범주·단계·실제 공급자 호출 횟수를 저장하고 해당 종목의 후속 구간은 진행하지 않는다. 앞 구간은 기존 트랜잭션 정책대로 유지한다. empty_result는 빈 응답 관측이며 휴장/미상장/거래정지를 판정하지 않는다. 실행의 기존 succeeded/failed/partial 의미는 유지한다. 취소·실행 수준 실패는 가능한 경우 code=null 기록을 남긴다. 진단 저장 자체가 실패하면 중단하고 성공으로 진행하지 않는다. DB 자체를 쓸 수 없는 상황의 원인은 DB에 남길 수 없으며 기록 부재를 정상 완료로 해석하지 않는다.

과거 실행 diagnostics_version=0은 legacyUnknown으로 반환하고 허용 코드 형식의 과거 failure_codes만 제공한다. 스냅샷 available=false는 빈 대상 집합과 다르다. 과거 원인·누락 대상·미시도 구간을 추정해서 채우지 않는다. diagnosticsVersion3도 모든 관측이 완전하다는 보장은 아니다. running→interrupted 정리는 새 실행과 같은 source에만 적용한다.

## 관리자 조회 API

두 API 모두 기존 ArchiveGuard Basic 인증·private,no-store이며 KIS 실행만 조회한다. fixture/없는 실행은 404로 동일 처리한다. 보호 Swagger /api/docs가 필드 명세를 제공한다. 기본50·최대100, 배열/공백/선행0 등 잘못된 쿼리는400이다. run ID는 UUID 문자열이다.

- GET /api/archive/collection-runs/:id/issues?limit=50&after=0
  - runId/source/status/diagnosticsVersion/targetCount/legacyUnknown/items/total/nextCursor
  - items: id(십진수 문자열),code(nullable),dateFrom/To,category,stage,attempts,retryable,httpStatus(nullable),observedAt
  - after는 bigint 범위의 십진수 문자열, id 오름차순. Number로 변환하지 않는다. nextCursor를 그대로 사용한다.
- GET /api/archive/collection-runs/:id/targets?limit=50&after=000660
  - runId/available/items(코드 배열)/total/nextCursor
  - after는6자리 대문자/숫자 코드, C collation 오름차순. 앞자리0을 유지한다.

각 페이지의 목록·건수·메타데이터는 같은 SQL 문장의 스냅샷이다. 진행 중 실행은 다음 요청에서 새 진단이 늘 수 있다. 전체 실행의 재수집 가능 여부나 완료를 이 페이지 하나로 판단하지 않는다. 기존 collection-runs와 collection-status 응답은 유지한다. 브라우저 BFF/로컬스토리지에 진단을 추가하지 않는다.

## 검증

단위: UUID/limit/bigint/코드 커서 검증, 원문 비노출, 분류 필드만 INSERT, 진단 저장 실패 시 중단/잠금 해제.

격리 PostgreSQL: v2→v3 재실행/원본 보존·미지원 미래버전 거부, 부분 구간 저장 보존, 진단 횟수/범주, empty_result, 과거 unknown/스냅샷 부재, 두 페이지 순회, source 격리·인증/no-store·입력400·없는 실행404·Swagger, 중복 스냅샷의 전체 롤백. 실제 KIS는 호출하지 않고 source=kis의 합성 provider를 테스트 스키마에서만 사용한다.

연결 리허설은 실패한 migrate가 진단 테이블/컬럼도 롤백함을 확인하고 기존 인증·차트·재시작 복구·일봉 지문 불변을 검증한다. 실행 수준 진단이나 전원 종료로 기록이 끊긴 상황은 완전한 원인 복원으로 표현하지 않는다.

## DAY 33 후속 화면

[개인 진단 화면](day33-collection-diagnosis-ui.md)에서 KIS 이력과 기존 issues/targets를 읽기 전용 BFF로 연결했다. 위의 BFF 미구현 설명은 DAY27 당시의 범위다. 운영 재수집 권한이나 기록 수정 API는 추가하지 않는다.
