# DAY 20 종목 마스터·개인 조회 계약

## 지원 범위

공개 Mock 30종목의 숫자 6자리 계약은 유지한다. 개인 저장 카탈로그만 공통 isArchiveStockCode로 대문자 영문·숫자 6자리(예: 0139F0)를 허용한다. 코드는 string이다. API·BFF·URL·개인 관심/최근 목록·수집 CLI가 같은 계약을 사용한다. DB 등록 종목은 전체 KRX 상장 목록을 뜻하지 않으며, 일봉이 없어도 메타데이터 검색은 가능하다. 거래정지·상장폐지 여부를 데이터 부재로 추정하지 않는다.

## 인증 API

기존 Basic 인증·비공개 플래그·no-store 정책을 유지한다.

- GET /api/archive/stocks?query=&market=KOSPI&limit=50&after=005930&source=kis
- GET /api/archive/stocks/0139F0?source=kis (미등록 404)
- GET /api/archive/stocks/0139F0/quote 및 /candles: 기존 날짜·출처 계약 유지

query는 앞뒤 공백 제거, 최대 100자·이름/코드 부분 검색(대소문자 구분 없음)이다. market은 KOSPI/KOSDAQ, limit 기본50·1~100의 십진 정수 문자열, after는 직전 페이지 nextCursor다. 잘못된 형식·반복 쿼리는 400이다. 코드 순서는 PostgreSQL C 정렬이며 after를 제외한 이후 코드만 반환한다.

응답: { items, total, limit, nextCursor, scope: 'stored-catalog', source: 'kis' }.

total은 커서와 관계없는 전체 검색 결과 수다. 마지막 페이지 nextCursor는 null이다. 검색/시장 변경 시 처음부터 다시 조회한다. 한 SQL 안의 전체 수·페이지는 같은 스냅샷이지만 서로 다른 페이지 요청 사이의 마스터 변경까지 고정하지는 않는다. 새 종목이 이미 지난 커서 앞에 추가되면 새로 검색해야 보인다.

각 item은 Stock과 metadataSource, metadataUpdatedAt(DB 메타데이터 갱신 시각), masterAsOf(마스터 기준일, 불명확하면 null), storedCandleCount, firstTradeDate, lastTradeDate를 반환한다. 저장 범위는 선택한 source의 KRX 원주가 일봉 전체다. metadataUpdatedAt을 거래일이나 마스터 기준일로 해석하지 않는다. 공개 Mock·fixture·kis 데이터를 섞지 않는다.

개인 화면은 50개씩 이어 불러오며 추가 페이지 실패 시 기존 목록과 재시도 버튼을 유지한다. 직접 선택한 종목/개인 패널의 메타데이터는 정확한 코드 API로 조회하므로 목록 페이지에 없어도 선택할 수 있다. Query 키와 취소 signal로 검색·시장별 요청을 구분한다.

## 데이터 보존형 마이그레이션 v2

기존 migrate 명령이 v1과 v2를 같은 트랜잭션에서 실행한다. master_as_of nullable date를 추가하고 알려진 원래 숫자 코드 CHECK만 교체한다. 이미 넓혀진 코드 제약·사용자 정의 제약·기존 종목·일봉을 보존한다. 새 대문자 영문/숫자 CHECK를 추가·검증하며 재실행 가능하다. 오류 시 전체 롤백한다. 운영 적용 전 기존 백업/복원 절차를 따른다. 앱 시작 시 자동 실행하지 않는다.

## 검증된 마스터 파일 반영

자동 다운로드·거래소 전체 마스터 동기화는 이번 범위가 아니다. 운영자가 출처와 이용 범위를 확인해 만든 JSON 파일을 미리 보기 후 명시적으로 반영한다. 원본 KIS 압축/고정폭 파일을 직접 입력하는 명령이 아니다.

입력 예시(합성 코드/이름):

```json
{
  "source": "manual-master",
  "asOf": "2026-11-27",
  "items": [
    {
      "code": "0139F0",
      "name": "테스트 종목",
      "market": "KOSPI",
      "sector": "기타"
    }
  ]
}
```

파일 최대8MiB·최대20,000종목·코드 중복/형식·시장·필수 문자열/길이·유효한 과거/오늘(KST) 기준일을 검증한다. source는 kis-master 또는 manual-master다. KIS 키나 가격을 넣지 않는다. 자동 수집이 아니므로 source의 진위는 운영자가 확인한다.

저장소 루트에서 서버 전용 DATABASE_URL을 준비한 후:

```sh
npm run build -w @stockflow/shared
npm run build -w @stockflow/api
node apps/api/dist/archive/cli.js migrate
node apps/api/dist/archive/cli.js import-master /private/catalog.json
node apps/api/dist/archive/cli.js import-master /private/catalog.json --apply
```

기본 명령은 읽기 전용 트랜잭션의 미리 보기다. --apply만 하나의 트랜잭션에서 추가/갱신하며 건수만 출력한다. 누락 종목을 삭제하지 않는다. 같은 파일은 unchanged, 더 오래된 기준일은 older로 건너뛴다. 기존 curated-day3-catalog는 최초 갱신할 수 있다. 기준일이 없는 다른 출처의 기존 메타데이터는 protected로 보존한다. 출처·기준일을 별도 확인하기 전 그 데이터를 임의로 최신/오래됨으로 판단하지 않는다.

ARCHIVE_CODES를 지정한 수집은 DB 등록 코드만 허용하며 영문 코드를 그대로 전달한다. 미등록/중복/형식 오류는 KIS 호출 전에 실패한다. 지정하지 않은 기존 CLI 기본 30종목과 Compose/cron의 명시적 대상은 자동 확대하지 않는다. 본 작업에서 실제 KIS 요청이나 운영 마이그레이션·마스터 반영은 실행하지 않았다.

## 검증

단위 검증은 코드·입력·기존 v1 브라우저 저장과 URL 호환을 확인한다. 실제 PostgreSQL 통합 검증은 v1→v2/재실행, 사용자 제약 보존, 마스터 미리보기/반영/과거/미확인 기준일 보호/실패 롤백, 523종목 누락 없는 페이지 순회, 정확한 전체 수, 코드 상세 API, 출처별 저장 범위를 확인한다. 브라우저 검증은 125개 합성 종목의 추가 페이지·재시도·영문 코드·관심종목 복원과 기존 개인 흐름을 확인한다. 검증 서버는 운영 DB·실제 시세를 사용하지 않는다.

DAY 21은 통합 사용자 흐름, 키보드·모바일·확대 화면, 자원 정리·장애 복구, 동일 환경 성능 측정과 포트폴리오 설명 정리를 진행한다.

로컬 최종 결과: format:check·lint·typecheck·Vitest 99개·프로덕션 build·공개 E2E 43개·개인 E2E 29개·분리 PostgreSQL 통합 검증 통과. 최초 브라우저 실행은 Chromium 미설치로 시작하지 못했고 설치 후 전체 재검증했다. 추가 통합 테스트 작성 중 문법 오류는 수정 후 DB·린트·형식 재검증을 통과했다. 운영 DB 변경·운영 배포는 미실행이다. 전체 백업/컨테이너 검증은 PR CI 결과로 별도 확인한다.

자동 리뷰 P2 대응: 원래 이름의 복합 CHECK에 추가한 사용자 조건이 삭제되는 사례를 회귀 테스트로 재현했다. 부분 문자열 비교를 PostgreSQL 17의 원래 CHECK 전체 정의 일치 비교로 교체했다. 알려지지 않은 정의는 보존하므로 해당 사용자 제약이 영문 코드를 금지한다면 운영자가 조건을 검토하기 전에는 계속 금지된다.

최종 CI 중 기존 검색 전환 E2E에서 이전 검색 URL의 늦은 반영이 새 입력을 덮는 문제를 발견했다. 자체 검색 반영 대상을 draft에 기록해 새 입력을 보존하고, 뒤로가기·외부 탐색은 기존 복원 규칙을 유지한다. 초기 연결 완료 후 URL 반영을 지연시키는 테스트가 이전 코드에서 입력 000660→005930 덮어쓰기로 실패하고 수정 코드에서 통과함을 확인했다.
