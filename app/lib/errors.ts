const BY_NAME: Record<string, string> = {
  StringTooLong: "글자가 너무 깁니다. 한 칸은 64바이트 이하여야 합니다 (거래 거부됨)",
  InvalidWeight: "중량은 0보다 커야 합니다 (거래 거부됨)",
  InvalidAmount: "금액은 0보다 커야 합니다 (거래 거부됨)",
  InvalidRate: "금리는 100% 이하여야 합니다 (거래 거부됨)",
  MaturityNotFuture: "만기일은 현재보다 뒤여야 합니다 (거래 거부됨)",
  OfferExpired: "만기가 지난 제안은 수락할 수 없습니다 (거래 거부됨)",
  LotNotIssued: "로트 상태가 이 동작과 맞지 않습니다 (거래 거부됨)",
  OfferNotOpen: "이미 수락된 제안이거나 제안이 열려 있지 않습니다 (거래 거부됨)",
  OfferLotMismatch: "선택한 로트와 제안이 일치하지 않습니다 (거래 거부됨)",
  NotBorrower: "수산업자 키로만 서명할 수 있습니다 (거래 거부됨)",
  MintMismatch: "토큰 종류가 계정과 맞지 않습니다 (거래 거부됨)",
  MathOverflow: "이자 계산이 범위를 넘었습니다 (거래 거부됨)",
  LotNotLocked: "담보가 잠긴 상태가 아닙니다 (거래 거부됨)",
  LotNotRepaid: "상환된 로트가 아닙니다 (거래 거부됨)",
  OfferNotAccepted: "수락된 제안이 아닙니다 (거래 거부됨)",
  NotBank: "은행 계정이 아닙니다 (거래 거부됨)",
};

export function toKoreanError(err: unknown): string {
  const text =
    err instanceof Error
      ? `${err.message}\n${
          "logs" in err && Array.isArray(err.logs) ? err.logs.join("\n") : ""
        }`
      : String(err);
  if (/already in use/i.test(text)) {
    return "이미 같은 창고·입고확인서 번호로 발행된 로트입니다 (거래 거부됨)";
  }
  for (const [name, message] of Object.entries(BY_NAME)) {
    if (text.includes(name)) return message;
  }
  if (/insufficient funds|insufficient lamports/i.test(text)) {
    return "잔액이 부족합니다 (거래 거부됨)";
  }
  return "거래를 처리하지 못했습니다 (거래 거부됨)";
}
