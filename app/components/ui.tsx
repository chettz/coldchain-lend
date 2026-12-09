"use client";

import { useState } from "react";
import {
  explorerAddress,
  explorerTx,
  short,
  solscanAccount,
  solscanTx,
  type LotStatusName,
  type OfferStatusName,
} from "@/lib/solana";

const LOT_BADGE: Record<LotStatusName, { label: string; className: string }> = {
  Issued: { label: "발행됨 · Issued", className: "bg-neutral-subtle text-text-muted" },
  Locked: { label: "담보 잠김 · Locked", className: "bg-primary-subtle text-primary" },
  Repaid: { label: "상환 · Repaid", className: "bg-success-subtle text-success" },
  Released: { label: "소각 · Burned", className: "bg-magenta-subtle text-accent-magenta-text" },
};

export function LotBadge({ status }: { status: LotStatusName }) {
  const badge = LOT_BADGE[status];
  return (
    <span className={`inline-block rounded-sm px-2 py-0.5 text-[13px] ${badge.className}`}>
      {badge.label}
    </span>
  );
}

export function OfferBadge({ status }: { status: OfferStatusName }) {
  const label = { Open: "열림 · Open", Accepted: "수락 · Accepted", Repaid: "상환 · Repaid" }[status];
  return (
    <span className="inline-block rounded-sm border border-border bg-surface px-2 py-0.5 text-[13px] text-text-muted">
      {label}
    </span>
  );
}

export function CopyText({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono text-[13px]">{short(value)}</span>
      <button
        type="button"
        className="rounded-md border border-border bg-surface px-2 py-0.5 text-[13px] text-text"
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? "복사됨" : "복사"}
      </button>
    </span>
  );
}

export function TxLinks({ sig }: { sig: string }) {
  return (
    <span className="inline-flex gap-3">
      <a className="text-primary hover:underline" href={explorerTx(sig)} target="_blank" rel="noreferrer">
        Explorer
      </a>
      <a className="text-primary hover:underline" href={solscanTx(sig)} target="_blank" rel="noreferrer">
        Solscan
      </a>
    </span>
  );
}

export function AddressLinks({ address }: { address: string }) {
  return (
    <span className="inline-flex items-center gap-3">
      <CopyText value={address} />
      <a className="text-primary hover:underline" href={explorerAddress(address)} target="_blank" rel="noreferrer">
        Explorer
      </a>
      <a className="text-primary hover:underline" href={solscanAccount(address)} target="_blank" rel="noreferrer">
        Solscan
      </a>
    </span>
  );
}

export function SummaryList({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <dl className="border-t border-border">
      {rows.map((row) => (
        <div key={row.label} className="grid grid-cols-[140px_1fr] gap-4 border-b border-border py-2">
          <dt className="text-[13px] text-text-muted">{row.label}</dt>
          <dd className="tabular-nums">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface px-4 py-4">
      <div className="text-[13px] text-text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

export const fieldClass =
  "mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary focus:outline-2 focus:outline-primary";

export const primaryButton =
  "rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:bg-neutral-subtle disabled:text-text-muted";

export const secondaryButton =
  "rounded-md border border-border bg-surface px-4 py-2 text-sm text-text disabled:bg-neutral-subtle disabled:text-text-muted";
