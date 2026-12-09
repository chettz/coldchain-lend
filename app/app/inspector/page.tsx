"use client";

import { useEffect, useMemo, useState } from "react";
import { useDesk, ResultCard } from "@/components/demo-frame";
import {
  AddressLinks,
  LotBadge,
  Stat,
  TxLinks,
  fieldClass,
  primaryButton,
} from "@/components/ui";
import { hashFile, issueLot, roleAddress, toHex } from "@/lib/solana";

export default function InspectorPage() {
  const desk = useDesk();
  const borrowerDefault = useMemo(() => {
    try {
      return roleAddress("borrower");
    } catch {
      return "";
    }
  }, []);
  const [fileName, setFileName] = useState("");
  const [docHash, setDocHash] = useState<Uint8Array | null>(null);
  const [warehouseId, setWarehouseId] = useState("gamcheon-1");
  const [receiptNo, setReceiptNo] = useState("");
  const [blNumber, setBlNumber] = useState("");
  const [item, setItem] = useState("명태(냉동)");
  const [weightKg, setWeightKg] = useState("1200");
  const [intakeDate, setIntakeDate] = useState("");
  useEffect(() => {
    setIntakeDate(new Date().toISOString().slice(0, 10));
  }, []);
  const [borrower, setBorrower] = useState(borrowerDefault);
  const [formError, setFormError] = useState<string | null>(null);

  const counts = countLots(desk.lots);

  return (
    <div className="grid gap-6">
      <div className="flex items-end justify-between gap-4">
        <h1 className="text-xl font-semibold">검수인</h1>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="grid grid-cols-2 gap-4">
          <Stat label="재고 RWA 토큰" value={String(desk.lots.length)} />
          <Stat label="발행됨" value={String(counts.Issued)} />
          <Stat label="담보 잠김" value={String(counts.Locked)} />
          <Stat label="상환 · 소각" value={`${counts.Repaid} · ${counts.Released}`} />
        </section>
        <section className="rounded-lg border border-border bg-surface p-6">
          <h2 className="text-base font-semibold">재고 RWA 토큰 발행</h2>
          <form
            className="mt-4 grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              setFormError(null);
              if (!docHash) {
                setFormError("입고·재고확인서 파일을 선택하세요.");
                return;
              }
              const weight = Number(weightKg);
              if (!Number.isInteger(weight) || weight <= 0) {
                setFormError("중량은 1 이상의 정수 kg 이어야 합니다.");
                return;
              }
              void desk.run(async () => {
                const done = await issueLot({
                  warehouseId: warehouseId.trim(),
                  receiptNo: receiptNo.trim(),
                  blNumber: blNumber.trim(),
                  item: item.trim(),
                  weightKg: weight,
                  intakeDate: Math.floor(new Date(`${intakeDate}T00:00:00`).getTime() / 1000),
                  docHash,
                  borrower: borrower.trim(),
                });
                return {
                  ...done,
                  title: "재고 RWA 토큰을 발행했습니다",
                  detail: `${warehouseId.trim()} · ${receiptNo.trim()} 확인서를 토큰 1개로 발행했습니다.`,
                };
              });
            }}
          >
            <label className="text-[13px] text-text-muted">
              입고·재고확인서 파일
              <input
                className={`${fieldClass} file:mr-3 file:rounded-md file:border file:border-border file:bg-surface file:px-2 file:py-1`}
                type="file"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setFileName(file.name);
                  void hashFile(file).then(setDocHash);
                }}
              />
            </label>
            <p className="text-[13px] text-text-muted">
              파일 원문은 어디에도 보내지 않습니다. 이 브라우저에서 SHA-256만 계산합니다.
            </p>
            <p className="font-mono text-[13px] break-all">
              {docHash ? toHex(docHash) : fileName ? "계산 중" : "파일을 선택하면 해시가 표시됩니다"}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="창고 ID" value={warehouseId} onChange={setWarehouseId} />
              <Field label="입고·재고확인서 번호" value={receiptNo} onChange={setReceiptNo} />
              <Field label="B/L 번호 (선택, 수입품만)" value={blNumber} onChange={setBlNumber} />
              <Field label="품목" value={item} onChange={setItem} />
              <Field label="중량 kg" value={weightKg} onChange={setWeightKg} />
              <label className="text-[13px] text-text-muted">
                입고일
                <input className={fieldClass} type="date" value={intakeDate} onChange={(event) => setIntakeDate(event.target.value)} />
              </label>
            </div>
            <Field label="수산업자 주소" value={borrower} onChange={setBorrower} />
            {formError ? <p className="text-[13px] text-danger">{formError}</p> : null}
            {desk.error ? <p className="text-[13px] text-danger">{desk.error}</p> : null}
            <div className="flex justify-end">
              <button className={primaryButton} type="submit" disabled={desk.busy || desk.loading}>
                {desk.busy ? "처리 중" : "재고 RWA 토큰 발행"}
              </button>
            </div>
          </form>
        </section>
      </div>
      <ResultCard />
      <LotTable lots={desk.lots} sessionTx={desk.sessionTx} holdings={desk.holdings} />
    </div>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="text-[13px] text-text-muted">
      {label}
      <input className={fieldClass} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

export function countLots(lots: { status: string }[]) {
  return {
    Issued: lots.filter((lot) => lot.status === "Issued").length,
    Locked: lots.filter((lot) => lot.status === "Locked").length,
    Repaid: lots.filter((lot) => lot.status === "Repaid").length,
    Released: lots.filter((lot) => lot.status === "Released").length,
  };
}

export function LotTable({
  lots,
  sessionTx,
  holdings,
  selected,
  onSelect,
}: {
  lots: ReturnType<typeof useDesk>["lots"];
  sessionTx: Record<string, string>;
  holdings: ReturnType<typeof useDesk>["holdings"];
  selected?: string;
  onSelect?: (pubkey: string) => void;
}) {
  return (
    <section className="overflow-x-auto rounded-lg border border-border bg-surface">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-neutral-subtle text-[13px] text-text-muted">
          <tr>
            <th className="px-4 py-2 text-left font-normal">창고 ID</th>
            <th className="px-4 py-2 text-left font-normal">확인서 번호</th>
            <th className="px-4 py-2 text-left font-normal">품목</th>
            <th className="px-4 py-2 text-right font-normal">중량 kg</th>
            <th className="px-4 py-2 text-left font-normal">상태</th>
            <th className="px-4 py-2 text-left font-normal">재고 RWA 토큰</th>
            <th className="px-4 py-2 text-left font-normal">마지막 트랜잭션</th>
          </tr>
        </thead>
        <tbody>
          {lots.length === 0 ? (
            <tr>
              <td className="px-4 py-6 text-text-muted" colSpan={7}>
                아직 발행된 재고 RWA 토큰이 없습니다.
              </td>
            </tr>
          ) : (
            lots.map((lot) => {
              const holding = holdings[lot.pubkey];
              const place = holding?.vault
                ? "담보 보관"
                : holding?.wallet
                  ? "수산업자 지갑"
                  : lot.status === "Released"
                    ? "소각됨"
                    : "확인 중";
              return (
                <tr
                  key={lot.pubkey}
                  className={`border-t border-border ${selected === lot.pubkey ? "bg-primary-subtle" : ""} ${onSelect ? "cursor-pointer" : ""}`}
                  onClick={() => onSelect?.(lot.pubkey)}
                >
                  <td className="px-4 py-3">{lot.warehouseId}</td>
                  <td className="px-4 py-3">{lot.receiptNo}</td>
                  <td className="px-4 py-3">{lot.item}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{Number(lot.weightKg).toLocaleString("ko-KR")}</td>
                  <td className="px-4 py-3">
                    <LotBadge status={lot.status} />
                  </td>
                  <td className="px-4 py-3">
                    <div>{place}</div>
                    <AddressLinks address={lot.pubkey} />
                  </td>
                  <td className="px-4 py-3">
                    {sessionTx[lot.pubkey] ? <TxLinks sig={sessionTx[lot.pubkey]} /> : "—"}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </section>
  );
}
