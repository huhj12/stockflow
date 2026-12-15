# 휴대폰 홈 조회 실패와 접속 경로 보완

## 원인 및 범위

Tailscale Serve가 기존 개인 localhost4500을 그대로 중계했다. 개인 /archive의 BFF는 같은 origin 요청이므로 동작했지만 공개 Mock 홈 번들의 NEXT_PUBLIC_API_BASE_URL은 http://localhost:4500/api였다. 휴대폰의 localhost는 데스크톱이 아니며 HTTPS 화면에서 HTTP 요청 문제가 함께 생긴다. 최초 휴대폰 연결 검증에서 홈 검색과 Mock WS를 빠뜨렸다.

앱 소스 변경 없이 검증된 main7b8ece4로 휴대폰 전용 웹 빌드를 만들었다. 환경 값은 해당 tailnet HTTPS origin/api다. API URL을 바꾸면 런타임 env만 바꾸지 않고 웹을 다시 빌드해야 한다. 기존 stockApiUrl의 절대 URL 계약과 ws/wss 변환을 유지했다. 휴대폰용 공개 Mock API는 WEB_ORIGIN을 정확한 HTTPS origin으로 지정한다. 원래 localhost4500 API의 Origin 검증을 풀지 않는다.

## 실제 라우팅

Tailscale Serve HTTPS→Windows loopback4501→기존 Nginx의 새 loopback server로 연결한다. 기존4500 server block은 그대로 남긴다. 새4501에서 /api/archive·/api/docs는 기존 보호 API14600, 나머지 /api와 /ws/quotes는 별도 Mock API24300, 웹은13700으로 보낸다. 개인 BFF의 내부 API14600도 유지한다.

새 API는 DB·개인 암호·KIS 환경 없이 기존 고정 API 이미지로 실행한다. 새 웹도 기존 개인 API URL만 가진다. private API의 Basic 인증·no-store를 유지하고 tailnet 인증만으로 이를 대체하지 않는다. Funnel·외부 공개·방화벽 개방·키/암호 변경·DB 이행/원본 복원·KIS 요청·cron 변경은 하지 않았다.

현재 PC의 Tailscale DNS 사용 설정이 꺼져 있어 Node 기본 DNS에서는 해당 host가 ENOTFOUND였다. OS DNS 설정은 임의 변경하지 않았다. 테스트 Chromium에서만 host→기존 Tailscale IP 매핑을 제공했다. TLS 인증서 검증을 끄지 않았으며 접속 휴대폰은 Tailscale 연결/DNS가 필요하다.

## 검증 및 재현

scripts/smoke-mobile-entry.mjs는 SMOKE_MOBILE_ORIGIN을 받아390px 화면에서 실제 홈30종목·005930 검색·상세/캔들·같은 origin API·ws/wss host/프로토콜·실시간 연결·목록 복귀/소켓 종료·개인 페이지/BFF/API 무인증401과 no-store를 검증한다. 다른 origin의 브라우저 요청은 차단하고 runtime 오류0을 요구한다. 가격/계좌/개인 응답 원문·인증·화면 캡처를 저장하지 않는다. 선택적인 SMOKE_RESOLVE_ADDRESS는 IPv4만 허용하며 테스트 프로세스의 DNS에만 적용한다.

명령 예시(운영자가 실제 주소로 환경 변수 지정):

    SMOKE_MOBILE_ORIGIN=https://<desktop-tailnet-host> node scripts/smoke-mobile-entry.mjs

최초 후보에서는 WEB_ORIGIN의 배포 문자열 치환 오류로 Mock WS가 실패했다. 원래 Serve4500으로 복귀한 뒤 정확한 환경 키를 수정하고 재기동했다. 테스트 HTTP client가 Chromium의 임시 DNS 매핑을 공유하지 않아 실패한 인증 경계 검사는 브라우저 내 credentials:omit 요청으로 바꾸었다. 실패를 성공으로 집계하지 않는다. 최종 실제 HTTPS 검사는 catalog30/search/chart/sameOriginApi/websocket/privateAuthRequired=true, browserErrors/externalRequests=0으로 통과했다.

## 운영 및 복구

보호 증빙/전용 Compose/이전·이후 Nginx/이미지 ID는 /opt/stockflow-releases/mobile-home-7b8ece4에 보존했다. active-release의 기존 DAY35 포인터는 그대로 두고 mobileAccess 증빙만 추가했다. 계정·수집/백업 일정·스크립트의 기존 보호 지문 일치를 확인했다. 앱 소스는 여전히7b8ece4이며 이 문서/검사 커밋을 배포 소스로 표현하지 않는다.

실패 시 Serve를 기존 http://127.0.0.1:4500으로 되돌릴 수 있으나 이전 홈의 휴대폰 조회 제한도 돌아온다. 새 Nginx server 제거 시에는 원본 파일에 보관한 이전 내용으로 복원하고 nginx 검증·reload한다. 이전 서비스/새 서비스를 임의 삭제하지 않는다. 새 설정은 고정 desktop DNS에 묶여 있어 노드명/도메인이 바뀌면 origin·웹 이미지·WS 설정을 함께 다시 검증해야 한다.

로컬 품질 검사: lint/typecheck/Vitest234성공+Windows symlink1개 제외/build 통과. 최초 format:check는 브랜치 전환으로 CRLF가 된 기존 Markdown3개에서 실패했고 정규화 후 통과했다(정규화의 tracked diff 없음). 앱 코드 변경이 없으므로 기존 로컬 공개43/개인56 E2E 전체 재반복은 미실행이며, 이번 실제 HTTPS 모바일 진입점 검사는 별도 성공이다. 새 PR의 CI/자동 리뷰는 해당 PR 결과를 따른다.
