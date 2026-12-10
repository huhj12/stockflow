# DAY 24 개인 수집 상태와 저장 기준일

## 기능과 경계

개인 /archive의 수집 상태 카드에서 최근 실행 기록, 마지막 성공 종료, DB 전체 최신 저장 거래일과 마지막 일봉 저장 시각을 확인한다. 요청 구간·실행 시작/종료·시도/성공/실패 종목 수·처리 행 수는 펼쳐 볼 수 있다. 모든 시각은 한국 시간(KST), 거래일은 YYYY-MM-DD로 표시한다.

이 기능은 기존 PostgreSQL의 읽기 전용 조회다. 수집 실행·재수집·스키마 변경·cron 변경·운영 교체를 수행하지 않는다. 공개 Mock 화면에는 개인 상태를 표시하지 않는다. API 키·인증값·실제 가격·실패 종목 코드 원문·오류 상세를 응답 또는 브라우저 영속 저장에 추가하지 않는다.

## API 계약

GET /api/archive/collection-status (Basic 인증, Cache-Control: private, no-store)

고정 source=kis, exchange=KRX, adjusted=false, scope=stored-archive. source 생략 또는 kis만 허용하고 fixture·배열·기타 값은 400이다. 인증되지 않은 요청은 401이다. 보호된 Swagger /api/docs의 응답 명세와 공통 ArchiveCollectionStatus 타입을 따른다.

- checkedAt: DB 스냅샷 조회 시각(시간대 포함 ISO 문자열)
- latestRun: KIS 실행 중 started_at DESC, id DESC의 첫 기록 또는 null
- lastSuccessfulRun: 전체 KIS 성공 기록 중 같은 정렬의 첫 기록 또는 null. 최근 50건 이력에서 잘라 찾지 않는다.
- latestStoredDate: KIS·KRX·원주가 일봉의 최대 거래일 또는 null
- lastCollectedAt: 같은 범위 일봉의 최대 collected_at 또는 null

실행 객체 필드: status(running/success/partial/failed/interrupted), dateFrom/dateTo, startedAt/finishedAt(nullable), attempted/succeeded/rowsWritten/failedCount. failure_codes 배열이나 원시 예외를 노출하지 않는다. 같은 SQL 문장의 스냅샷에서 실행 기록과 저장 범위를 읽으며 fixture 기록을 섞지 않는다. 기존 collection-runs 계약은 유지한다.

## 의미와 한계

최신 저장 거래일은 일부 저장 종목의 최대 날짜다. 전체 종목의 완료·누락·최신 여부나 실제 거래소의 마지막 거래일을 뜻하지 않는다. 마지막 저장 시각은 과거 일봉을 재수집한 시각일 수도 있으며 최신 거래일과 독립적이다. 종목별 메타데이터/저장 범위를 함께 확인한다.

요청 구간은 수집 요청 범위이며 그 구간의 모든 거래일 저장을 보장하지 않는다. 처리 행 수는 upsert로 처리한 수이므로 신규 고유 일봉 수와 다르다. 마지막 성공은 실행 기록의 success만 의미하며 일부 저장 범위가 오늘까지 완전하다는 뜻이 아니다.

running은 DB에 남은 진행 기록이다. 프로세스 생존 검사나 heartbeat가 아니며 interrupted는 기존 수집기가 기록한 중단 표시다. 휴장일·장 종료·cron 동작 여부를 단순 경과 시간으로 판정하지 않는다. 실패 원인 분류·재수집 실행·알림·거래일 달력·백업 상태 UI는 후속 범위다.

## 화면과 수명주기

기존 TanStack Query Provider/BFF를 재사용한다. 개인 상태 키는 private-archive/collection-status, staleTime 30초·gcTime 0·자동 retry 없음이다. 포커스/네트워크 복귀의 기본 재조회와 수동 새로고침을 사용하며 주기 polling 타이머를 추가하지 않는다. AbortSignal을 BFF까지 전달해 화면 이탈 시 취소한다. 상태 조회 실패가 종목 검색·차트를 막지 않는다.

첫 조회에는 로딩, 실패에는 인증 만료 또는 일반 오류/재시도를 표시한다. 데이터가 있는 재조회 실패는 이전 결과라는 경고를 표시한 채 보존한다. 빈 실행과 빈 일봉은 독립적으로 안내한다. 응답 출처·시각·거래일·상태·집계 수를 검증해 잘못된 응답은 조회 오류로 처리한다. 모바일 320px와 키보드 버튼을 지원한다. 브라우저 저장소에는 상태/가격/인증을 기록하지 않는다.

## 검증

단위: 다섯 실행 상태, 빈 기록/일봉, KST 날짜 경계, 잘못된 출처/응답, 취소 가능한 no-store 요청 계약.

격리 PostgreSQL 통합: 인증·no-store·Swagger·고정 KIS 계약, fixture 제외, 55개 실패 기록보다 오래된 성공 조회, 다섯 실행 상태, 거래일과 수집 시각의 독립 집계. 테스트 스키마의 합성 KIS 행만 사용하고 실제 KIS는 호출하지 않는다.

개인 E2E: 부분 실패/마지막 성공 구분, running/failed/interrupted, 로딩 중 종목 목록 독립 동작, 첫 실패/복구/캐시 재조회 실패, 빈 상태·320px·키보드·영속 저장 없음, 화면 이탈 요청 취소. 기존 공개·개인·실제 API/웹 연결 리허설은 유지한다.

## Git와 운영

DAY 23 PR #36–38 병합과 최신 main/dev를 확인하고 dev에서 codex/day24-collection-status를 생성했다. 기존 미추적 apps/web/AGENTS.md는 보존한다. DAY 24는 dev 대상 PR까지 준비하며 운영에는 검증된 DAY 23 이미지가 계속 실행된다. 별도 승인 없는 PR 병합·운영 교체·실제 수집은 수행하지 않는다.
