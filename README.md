# ColdChain Lend

감천항 냉동수산물 입고·재고확인서를 재고 RWA 토큰 1개로 만들고, 그 토큰을 담보로 테스트 원화(tKRW)를 빌려 주는 Solana devnet 데모.

A Solana devnet demo that turns one frozen-seafood warehouse receipt into one inventory RWA token and lends test KRW against it.

같은 창고·같은 확인서 번호로는 토큰이 한 번만 발행된다. 미트론형 중복 담보를 막기 위한 공용 장부이며, 신용평가·금리 산정·감정가는 은행의 오프체인 업무로 남겨 둔다.

![기존 대출 흐름과 ColdChain Lend가 맡는 부분](lending-flow.png)

실선이 이 데모가 온체인에서 처리하는 구간이다. 점선(신용평가, 금리 공식, 감정가, 연체 시 배분)은 범위 밖이다.

## 데모

https://coldchain-lend.vercel.app

데모 단계에서는 역할별 별도의 로그인 없이 검수인, 은행, 수산업자 탭이 각각 devnet 데모 키로 서명한다.

1. 검수인: 확인서 파일을 고르면 브라우저에서 SHA-256만 계산한다. 재고 RWA 토큰을 발행한다.
2. 같은 창고 ID와 확인서 번호로 다시 발행하면 거절된다.
3. 은행: 발행된 로트를 고르고 대출을 제안한다. 대출금은 제안 계정에 미리 예치된다.
4. 수산업자: 제안을 수락하면 토큰이 담보 보관으로 잠기고 tKRW를 받는다.
5. 상환하면 토큰이 돌아오고, 출고하면 토큰이 소각된다.

프로그램: [`eYmmZ9ERxKKKjtEFXXMa7NcUJVLQCvDPWPMJ1568JaV`](https://explorer.solana.com/address/eYmmZ9ERxKKKjtEFXXMa7NcUJVLQCvDPWPMJ1568JaV?cluster=devnet)

## 구조

| 역할 | 하는 일 |
| --- | --- |
| 검수인 | `issue_lot` — 로트 PDA와 재고 RWA 토큰 1개 발행 |
| 은행 | `create_offer` — 금액, 금리, 만기를 제안하고 tKRW를 에스크로에 예치 |
| 수산업자 | `accept_offer`, `repay`, `release_lot` — 수락, 상환, 소각 |

| 계정 | seed |
| --- | --- |
| 로트 | `["lot", sha256(창고 ID), sha256(확인서 번호)]` |
| 토큰 mint | `["lot_mint", 로트]` |
| 대출 제안 | `["offer", 로트]` |

담보 보관 계정은 로트 PDA가 소유한 재고 RWA 토큰 계정이다. 에스크로는 제안 PDA가 소유한 tKRW 계정이다. 이자는 단리이며, 상환 시점에 `경과일 = max(1, ceil((지금 - 수락 시각) / 86400))`, `이자 = 원금 * 금리bps / 10000 * 경과일 / 365`로 계산한다. 화면의 금액은 예상치이고 실제 금액은 프로그램이 계산한다.

## 현재 한계

1. inspector 검증이 없다(아무 서명자나 검수인 역할 — 실서비스는 허가된 검수인 레지스트리 필요).
2. 이자는 단리·경과일 올림·최소 1일의 데모 단순화이며 연체·청산·처분 순서는 없다.
3. 미수락 offer 를 취소해 대출금을 되찾는 cancel_offer 가 없다.
4. 로트 토큰은 데모용 SPL 토큰이고 법적 창고증권이 아니다.
5. 신용평가·서류 심사·금리 산정은 오프체인(은행)이고 서류는 해시만 온체인.

## 로드맵 / Roadmap

1. 선순위·후순위 트랜치와 연체 시 처분 순서
2. Token-2022(KYC 지갑 제한 transfer hook, permanent delegate, confidential transfer + 감사 키)
3. 허가된 검수인·창고 레지스트리
4. 은행의 오프체인 심사 결과 서명 제안(offer 서명)
5. 분할 출고
6. 투자자 참여
