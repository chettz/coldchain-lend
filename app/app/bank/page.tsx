"use client";

import { useEffect, useState } from "react";
import { useDesk, ResultCard } from "@/components/demo-frame";
import { OfferBadge, Stat, SummaryList, fieldClass, primaryButton } from "@/components/ui";
import { createOffer, formatTkrw, parseTkrw } from "@/lib/solana";
import { LotTable, countLots } from "../inspector/page";

export default function BankPage() {
  const desk = useDesk();
  const issued = desk.lots.filter((lot) => lot.status === "Issued");
  const [selected, setSelected] = useState("");
  const [amount, setAmount] = useState("100");
  const [rate, setRate] = useState("5");
  const [maturity, setMaturity] = useState("");
  useEffect(() => {
    const date = new Date();
    date.setDate(date.getDate() + 30);
    setMaturity(date.toISOString().slice(0, 10));
  }, []);
  const [formError, setFormError] = useState<string | null>(null);
  const active = issued.find((lot) => lot.pubkey === selected) ?? issued[0];
  const counts = countLots(desk.lots);

  return (
    <div className="grid gap-6">
      <h1 className="text-xl font-semibold">은행</h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="grid grid-cols-2 gap-4">
          <Stat label="대출 가능" value={String(issued.length)} />
          <Stat label="담보 잠김" value={String(counts.Locked)} />
          <Stat label="상환" value={String(counts.Repaid)} />
          <Stat label="은행 tKRW" value={desk.tkrw === null ? "—" : formatTkrw(desk.tkrw)} />
        </section>
        <section className="rounded-lg border border-border bg-surface p-6">
          <h2 className="text-base font-semibold">대출 제안</h2>
          <form
            className="mt-4 grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              setFormError(null);
              if (!active) {
                setFormError("발행됨 상태의 로트를 선택하세요.");
                return;
              }
              let raw: bigint;
              try {
                raw = parseTkrw(amount);
              } catch (err) {
                setFormError(err instanceof Error ? err.message : "금액을 확인하세요.");
                return;
              }
              const percent = Number(rate);
              if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
                setFormError("금리는 0보다 크고 100 이하인 퍼센트여야 합니다.");
                return;
              }
              const maturityTs = Math.floor(new Date(`${maturity}T23:59:59`).getTime() / 1000);
              if (maturityTs <= Math.floor(Date.now() / 1000)) {
                setFormError("만기일은 오늘 이후여야 합니다.");
                return;
              }
              const rateBps = Math.round(percent * 100);
              void desk.run(async () => {
                const done = await createOffer({ lot: active, amount: raw, rateBps, maturityTs });
                return {
                  ...done,
                  title: "대출을 제안했습니다",
                  detail: `${formatTkrw(raw)} tKRW, 연 ${percent}% , 만기 ${maturity}. 대출금은 제안 계정에 미리 예치됩니다.`,
                };
              });
            }}
          >
            <p className="text-[13px] text-text-muted">
              아래 표에서 발행됨 로트를 고릅니다. 금액은 tKRW 표시 단위입니다.
            </p>
            {active ? (
              <SummaryList
                rows={[
                  { label: "창고 ID", value: active.warehouseId },
                  { label: "확인서 번호", value: active.receiptNo },
                  { label: "품목", value: active.item },
                  { label: "금액", value: `${amount || "—"} tKRW` },
                  { label: "금리", value: `${rate || "—"}%` },
                  { label: "만기", value: maturity },
                ]}
              />
            ) : (
              <p className="text-[13px] text-text-muted">대출할 수 있는 발행됨 로트가 없습니다.</p>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="text-[13px] text-text-muted">
                금액 (tKRW)
                <input className={`${fieldClass} tabular-nums`} value={amount} onChange={(event) => setAmount(event.target.value)} />
              </label>
              <label className="text-[13px] text-text-muted">
                금리 (%)
                <input className={`${fieldClass} tabular-nums`} value={rate} onChange={(event) => setRate(event.target.value)} />
              </label>
              <label className="text-[13px] text-text-muted">
                만기일
                <input className={fieldClass} type="date" value={maturity} onChange={(event) => setMaturity(event.target.value)} />
              </label>
            </div>
            {formError ? <p className="text-[13px] text-danger">{formError}</p> : null}
            <div className="flex justify-end">
              <button className={primaryButton} type="submit" disabled={desk.busy || !active}>
                {desk.busy ? "처리 중" : "대출 제안"}
              </button>
            </div>
          </form>
        </section>
      </div>
      <ResultCard />
      <LotTable
        lots={issued}
        sessionTx={desk.sessionTx}
        holdings={desk.holdings}
        selected={active?.pubkey}
        onSelect={setSelected}
      />
      <section className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-neutral-subtle text-[13px] text-text-muted">
            <tr>
              <th className="px-4 py-2 text-left font-normal">로트</th>
              <th className="px-4 py-2 text-right font-normal">금액 tKRW</th>
              <th className="px-4 py-2 text-right font-normal">금리</th>
              <th className="px-4 py-2 text-left font-normal">만기</th>
              <th className="px-4 py-2 text-left font-normal">제안 상태</th>
            </tr>
          </thead>
          <tbody>
            {desk.offers.length === 0 ? (
              <tr>
                <td className="px-4 py-6 text-text-muted" colSpan={5}>
                  아직 대출 제안이 없습니다.
                </td>
              </tr>
            ) : (
              desk.offers.map((offer) => (
                <tr key={offer.pubkey} className="border-t border-border">
                  <td className="px-4 py-3 font-mono text-[13px]">{offer.lot.slice(0, 4)}…{offer.lot.slice(-4)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatTkrw(offer.amount)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{(offer.rateBps / 100).toLocaleString("ko-KR")}%</td>
                  <td className="px-4 py-3">{new Date(offer.maturityTs * 1000).toLocaleDateString("ko-KR")}</td>
                  <td className="px-4 py-3">
                    <OfferBadge status={offer.status} />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
