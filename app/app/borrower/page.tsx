"use client";

import { useState } from "react";
import { useDesk, ResultCard } from "@/components/demo-frame";
import { OfferBadge, Stat, SummaryList, primaryButton } from "@/components/ui";
import {
  acceptOffer,
  formatTkrw,
  loadDesk,
  previewRepay,
  releaseLot,
  repay,
  roleAddress,
} from "@/lib/solana";
import { LotTable, countLots } from "../inspector/page";

export default function BorrowerPage() {
  const desk = useDesk();
  let me = "";
  try {
    me = roleAddress("borrower");
  } catch {
    me = "";
  }
  const mine = desk.lots.filter((lot) => lot.borrower === me);
  const [selected, setSelected] = useState("");
  const lot = mine.find((row) => row.pubkey === selected) ?? mine[0];
  const offer = desk.offers.find((row) => row.lot === lot?.pubkey);
  const counts = countLots(mine);
  const preview =
    lot?.status === "Locked" && offer?.status === "Accepted"
      ? previewRepay(offer.amount, offer.rateBps, offer.acceptedTs)
      : null;

  return (
    <div className="grid gap-6">
      <h1 className="text-xl font-semibold">수산업자</h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="grid grid-cols-2 gap-4">
          <Stat label="내 재고 RWA 토큰" value={String(mine.length)} />
          <Stat label="담보 잠김" value={String(counts.Locked)} />
          <Stat label="상환" value={String(counts.Repaid)} />
          <Stat label="수산업자 tKRW" value={desk.tkrw === null ? "—" : formatTkrw(desk.tkrw)} />
        </section>
        <section className="rounded-lg border border-border bg-surface p-6">
          <h2 className="text-base font-semibold">담보와 상환</h2>
          {!lot ? (
            <p className="mt-4 text-[13px] text-text-muted">이 수산업자 주소로 발행된 재고 RWA 토큰이 없습니다.</p>
          ) : (
            <div className="mt-4 grid gap-4">
              <SummaryList
                rows={[
                  { label: "창고 ID", value: lot.warehouseId },
                  { label: "확인서 번호", value: lot.receiptNo },
                  { label: "품목", value: `${lot.item} · ${Number(lot.weightKg).toLocaleString("ko-KR")} kg` },
                  {
                    label: "토큰 위치",
                    value: placeLabel(desk.holdings[lot.pubkey], lot.status),
                  },
                  {
                    label: "제안",
                    value: offer
                      ? `${formatTkrw(offer.amount)} tKRW · ${(offer.rateBps / 100).toLocaleString("ko-KR")}%`
                      : "없음",
                  },
                ]}
              />
              {offer ? <OfferBadge status={offer.status} /> : null}
              {preview ? (
                <div>
                  <SummaryList
                    rows={[
                      { label: "경과일", value: `${preview.days}일` },
                      { label: "예상 이자", value: `${formatTkrw(preview.interest)} tKRW` },
                      { label: "예상 상환액", value: `${formatTkrw(preview.total)} tKRW` },
                    ]}
                  />
                  <p className="mt-2 text-[13px] text-text-muted">
                    예상 금액입니다. 실제 상환액은 프로그램이 계산합니다.
                  </p>
                </div>
              ) : null}
              <div className="flex justify-end gap-2">
                {lot.status === "Issued" && offer?.status === "Open" ? (
                  <button
                    className={primaryButton}
                    type="button"
                    disabled={desk.busy}
                    onClick={() => {
                      const before = desk.tkrw ?? 0n;
                      void desk.run(async () => {
                        const done = await acceptOffer(lot);
                        const after = (await loadDesk("borrower")).tkrw;
                        return {
                          ...done,
                          title: "제안을 수락했습니다",
                          detail: `tKRW ${formatTkrw(before)} → ${formatTkrw(after)}. 재고 RWA 토큰 위치: 내 지갑 → 담보 보관.`,
                        };
                      });
                    }}
                  >
                    {desk.busy ? "처리 중" : "수락(담보 잠금 + 대출금 수령)"}
                  </button>
                ) : null}
                {lot.status === "Locked" && offer ? (
                  <button
                    className={primaryButton}
                    type="button"
                    disabled={desk.busy}
                    onClick={() =>
                      void desk.run(async () => {
                        const done = await repay(lot, offer.bank);
                        return {
                          ...done,
                          title: "상환했습니다",
                          detail: "원금과 이자를 은행에 지급하고 재고 RWA 토큰을 내 지갑으로 돌려받았습니다.",
                        };
                      })
                    }
                  >
                    {desk.busy ? "처리 중" : "상환"}
                  </button>
                ) : null}
                {lot.status === "Repaid" ? (
                  <button
                    className={primaryButton}
                    type="button"
                    disabled={desk.busy}
                    onClick={() =>
                      void desk.run(async () => {
                        const done = await releaseLot(lot);
                        return {
                          ...done,
                          title: "출고했습니다",
                          detail: "재고 RWA 토큰 1개를 소각했습니다.",
                        };
                      })
                    }
                  >
                    {desk.busy ? "처리 중" : "출고(토큰 소각)"}
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </section>
      </div>
      <ResultCard />
      <LotTable
        lots={mine}
        sessionTx={desk.sessionTx}
        holdings={desk.holdings}
        selected={lot?.pubkey}
        onSelect={setSelected}
      />
    </div>
  );
}

function placeLabel(holding: { wallet: bigint; vault: bigint } | undefined, status: string) {
  if (holding?.vault) return "담보 보관";
  if (holding?.wallet) return "내 지갑";
  if (status === "Released") return "소각됨";
  return "확인 중";
}
