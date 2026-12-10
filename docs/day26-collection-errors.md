# DAY 26 수집 오류·재시도

기존 KisClient와 collector에 CollectionError와 withCollectionRetry를 연결했다. 스키마·조회 API·운영 이미지·수집 일정은 바꾸지 않는다. 신규 진단의 DB 저장은 DAY27 범위다.

분류: network/timeout/rate_limit/upstream_unavailable/authentication/invalid_response/business_unknown/database/configuration/empty_result/unknown/cancelled. 네트워크·타임아웃·429·5xx만 구간당 총3회 이내 재시도한다. HTTP 401/403은 authentication, 그 외 미분류 HTTP 및 미확인 KIS 업무 실패는 business_unknown이다. 특정 KIS 업무 코드 의미를 추정하거나 토큰을 강제 재발급하지 않는다.

재시도는 collector의 공급자 조회에만 한 번 적용한다. 기본 대기500/1000ms + 0~250ms jitter, 유효한 Retry-After 초/HTTP-date가 더 길면 반영한다. 30초 초과는 재시도하지 않는다. DB 쓰기는 기존 트랜잭션을 유지하며 쓰기 실패로 공급자를 재호출하지 않는다. 알 수 없는 Error는 내용을 읽지 않고 unknown으로 바꾼다. 빈 응답의 기존 실행 결과 의미는 변경하지 않는다.

오류에는 고정 메시지·분류·단계·HTTP 상태·안전한 대기 숫자·시도 횟수만 있다. 원문 body/header/URL/message/cause/인증값을 보관하지 않는다. 토큰/조회 요청은 기존15초 시간 제한, 요청 간격을 유지한다. 응답 body 읽기에도 같은 제한을 적용한다.

collectDaily와 DailyProvider.daily의 선택 AbortSignal은 기존 호출과 호환된다. 취소 시 대기/조회/다음 종목을 중단하고 수집 잠금을 해제한다. 이미 시작한 DB 쓰기를 중간에 끊지는 않는다. 취소된 실행은 현재 스키마에서 failed로 마무리되며 cancelled 진단 영속화는 미구현이다.

공유 tokenRequest는 한 호출자의 취소로 다른 대기자가 실패하지 않도록 독립된15초 제한으로 완료된다. 취소한 대기자는 즉시 반환하고 늦게 도착한 성공/실패도 소비한다. 발급 결과는 기존 메모리 토큰 캐시에만 남는다. CLI의 OS 종료 신호 연결과 DB 진단 저장·복구 명령은 아직 추가하지 않았다.

검증은 fixture 키와 요청 함수·대기 함수 주입만 사용한다. 실제 KIS 호출은 없다. 유형별 횟수·대기 상한·Retry-After·취소·늦은 거부·비밀 sentinel·DB 오류 후 재조회 없음·토큰 및 정규화 단계 구분을 검증한다. 기존 공개/개인 흐름은 CI에서 회귀한다.

자동 리뷰의 본문 전송 오류 지적에 따라 body 읽기 실패(network)와 JSON.parse 실패(invalid_response)를 분리했다. HTTP200 스트림 중단 후 재시도 성공과 잘못된 JSON의 즉시 실패·원문 비노출을 회귀 검증한다.
