# DAY 17 개인용 저장 일봉 화면

> 현재 코드·페이지·메타데이터 계약은 [DAY 20](day20-catalog.md)을 따른다. 아래는 해당 DAY 시점의 기록이다.

## 동작

/archive는 기존 개인용 NestJS /api/archive의 저장 종목·일봉·최신 종가를 읽는다. 목록 검색(275ms debounce)·시장 필터·선택·차트와 거래량·일봉 표·로딩·빈 결과·오류 재시도를 제공한다. TradingView Lightweight Charts와 기존 QueryProvider를 재사용한다. 기본 Mock 검색·WebSocket·포트폴리오는 변경하지 않는다.

차트는 최근 90 달력일 구간이다. 거래일 문자열을 검증하고 UTC 자정의 StockCandle로 변환하되 한국 거래일이 바뀌지 않는다. 중복 날짜·OHLCV 검증을 기존 차트 유틸리티와 공유한다. 시세 이름은 최신 저장 종가이며 거래일·수집 시각(한국시간)·KRX·원주가를 명시한다. 최근 날짜의 실제 수집 성공·누락 여부를 자동 보장하는 상태 표시기는 아니다.

서버 API의 기존 6자리 숫자 코드 계약을 유지한다. DB의 영문 포함 코드는 목록에는 남기되 상세 버튼에 조회 준비 중을 표시한다. 마스터·코드 확장은 별도 DAY다. 목록은 기존 API의 최대 500개를 유지하며 거래소 전체 목록으로 표시하지 않는다.

## 개인 서버 실행

Node 24, 기존 npm 의존성과 웹 production build 필요. 개인 API는 먼저 기존 운영 방식으로 localhost:4400에 실행한다. 명령은 Windows CMD 기준이며 API 주소에 비밀값을 넣지 않는다.

```bat
cd /d C:\developer\stockflow
npm run build
set ENABLE_PRIVATE_ARCHIVE_UI=1
set PRIVATE_ARCHIVE_API_URL=http://127.0.0.1:4400/api/archive
npm run start -w @stockflow/web -- --port 3400
```

http://127.0.0.1:3400/archive 를 열고 브라우저 인증 창에 사용자 stockflow와 기존 PRIVATE_API_PASSWORD를 입력한다. KIS 키·시크릿을 입력하지 않는다. 환경 변수는 서버 실행 시 설정하므로 공개 빌드에 키를 넣을 필요가 없다. Windows에서 WSL의 loopback API가 연결되지 않으면 같은 WSL에서 웹을 실행하고 위 주소를 사용한다. 실행 중인 3000/4000 서버를 종료하거나 덮어쓰지 않는다.

셸에 설정한 ENABLE_PRIVATE_ARCHIVE_UI는 해당 프로세스의 다른 /archive 요청에도 적용된다. 공개 서버·Vercel에는 두 변수를 설정하지 않는다. 비활성화하거나 URL이 잘못되면 화면과 데이터 경로는 404다. 이 변경 자체가 기존 Docker 웹 서버를 새 버전으로 교체하거나 외부에 배포하지는 않는다.

기존 /opt/stockflow-private-chart의 Nginx 개인 차트도 별도로 실행 중이며 파일·포트·컨테이너를 변경하지 않았다. 이번 Next.js 화면은 기존 저장소의 차트·Query·검사를 재사용해 Git으로 관리하는 경로다. 운영 전환이나 기존 차트 폐기는 별도 결정한다.

## 접근 경계

- Next.js proxy는 페이지 접근을 기존 API의 Basic 인증으로 검증한다. 데이터 핸들러도 매 요청에 별도로 인증하며 proxy를 우회해도 API 데이터는 보호된다.
- 브라우저는 같은 origin의 /archive/data 경로만 요청한다. 서버가 고정 설정 URL에 Authorization만 전달하며 임의 URL·수집·실행 기록·쓰기 API는 노출하지 않는다. HTTP redirect는 따르지 않는다.
- KIS 키·DB 암호·API 비밀번호를 서버 설정에서 읽어 클라이언트에 주입하지 않는다. 사용자가 브라우저 Basic 창에 입력한 개인용 인증만 API로 전달한다.
- 응답은 private/no-store이고 검색 엔진 제외 헤더를 적용한다. 클라이언트 Query 캐시는 화면 이탈 시 비활성 쿼리를 즉시 제거하며 localStorage에는 실제 시세를 쓰지 않는다.
- Basic은 자체 암호화가 아니다. 개인 웹·API는 loopback에서 사용한다. 원격 사용은 터널 또는 인증·HTTPS 경계를 마련한 후 진행한다. 이 브랜치가 Tailscale·방화벽·공개 포트를 바꾸지 않는다.
- 브라우저 Basic 인증 정보는 브라우저가 기억할 수 있다. 별도 시크릿 창 종료 또는 브라우저 자격증명 정리 후 재인증한다. 회원 세션·로그아웃 UI는 이번 범위가 아니다.

## 검증

npm test: 날짜·OHLCV·출처·응답 종목 검증, 인증·비활성·오류 비노출·고정 upstream·캐시/redirect 정책 검사.

npm run test:e2e:archive: 별도 3300/4551 포트에서 가짜 개인 API와 production 웹을 시작해 인증 차단, 키보드 종목 선택, 캔들·거래량, 종목 전환과 캔버스 정리, 375px 화면, 빈 결과·빈 일봉·재시도를 검사한다. 합성 데이터이며 실키·운영 DB를 사용하지 않는다.

기존 npm run test:e2e에 공개 서버의 /archive와 데이터 경로 404 회귀 검사를 추가한다. 기존 실 PostgreSQL test:archive는 유지하며 CI에서 모두 실행한다.

## 제품 방향

[WTS 기획과 네이버 증권 공식 조사](wts-product-plan.md)를 따른다. 이번 화면은 2열 기반이며 공통 내비게이션·URL 탐색 상태·관심 패널·기간 선택은 후속 범위다.

### 2026-12-04 검증 결과

format:check, lint, typecheck, Vitest 82개, production build 통과. 공개 Mock E2E 42개(3200/4200), 개인 UI E2E 4개(3351/4551) 통과. 개인 UI는 합성 API로 인증·차트·오류 처리를 검증했다. 별도로 실제 DB→개인 API→Next 데이터 경로→브라우저 캔들 렌더링도 읽기 전용 확인했다. 실제 API의 삼성전자 최근 구간은 61봉, 최신 거래일은 2026-12-04였다. 인증값과 실제 가격 원문은 기록하지 않았다. 기존 cron 수집·백업 설정과 Nginx 개인 차트는 변경하지 않았다. 검증용 Next 서버는 종료했고 공개 Docker 서버는 교체하지 않았다.
