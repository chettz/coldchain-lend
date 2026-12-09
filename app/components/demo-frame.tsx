"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { toKoreanError } from "@/lib/errors";
import {
  formatSol,
  formatTkrw,
  loadDesk,
  readHolding,
  readLot,
  readOffer,
  roleAddress,
  short,
  type Holding,
  type LotRow,
  type OfferRow,
  type Role,
} from "@/lib/solana";
import { CopyText, TxLinks } from "./ui";

export type TxResult = {
  ok: boolean;
  title: string;
  detail: string;
  sig?: string;
  lot?: string;
};

type Desk = {
  role: Role | null;
  address: string;
  sol: number | null;
  tkrw: bigint | null;
  lots: LotRow[];
  offers: OfferRow[];
  holdings: Record<string, Holding>;
  loading: boolean;
  busy: boolean;
  error: string | null;
  result: TxResult | null;
  toast: TxResult | null;
  sessionTx: Record<string, string>;
  refresh: () => Promise<void>;
  run: (work: () => Promise<{ sig: string; lot: string; detail: string; title: string }>) => Promise<void>;
};

const DeskContext = createContext<Desk | null>(null);

export function useDesk() {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error("desk missing");
  return desk;
}

function roleFromPath(path: string): Role | null {
  if (path.startsWith("/bank")) return "bank";
  if (path.startsWith("/borrower")) return "borrower";
  if (path.startsWith("/inspector")) return "inspector";
  return null;
}

const TABS: { href: string; role: Role; label: string }[] = [
  { href: "/inspector", role: "inspector", label: "검수인" },
  { href: "/bank", role: "bank", label: "은행" },
  { href: "/borrower", role: "borrower", label: "수산업자" },
];

export function DemoFrame({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const role = roleFromPath(path);
  const [sol, setSol] = useState<number | null>(null);
  const [tkrw, setTkrw] = useState<bigint | null>(null);
  const [lots, setLots] = useState<LotRow[]>([]);
  const [offers, setOffers] = useState<OfferRow[]>([]);
  const [holdings, setHoldings] = useState<Record<string, Holding>>({});
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TxResult | null>(null);
  const [toast, setToast] = useState<TxResult | null>(null);
  const [sessionTx, setSessionTx] = useState<Record<string, string>>({});
  // First paint matches the server. The selected tab is applied after mount.
  const [navReady, setNavReady] = useState(false);
  useEffect(() => {
    setNavReady(true);
  }, []);

  const refresh = useCallback(async () => {
    if (!role) return;
    setLoading(true);
    setError(null);
    try {
      const desk = await loadDesk(role);
      setAddress(desk.address);
      setSol(desk.sol);
      setTkrw(desk.tkrw);
      setLots(desk.lots);
      setOffers(desk.offers);
      setHoldings(desk.holdings);
    } catch (err) {
      setError(toKoreanError(err));
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const run = useCallback(
    async (work: () => Promise<{ sig: string; lot: string; detail: string; title: string }>) => {
      setBusy(true);
      setError(null);
      try {
        const done = await work();
        const next = { ok: true, ...done };
        setResult(next);
        setToast(next);
        setSessionTx((prev) => ({ ...prev, [done.lot]: done.sig }));
        await refresh();
        if (role) {
          try {
            // Overlay the written account. The account list index can still show the old status.
            const latest = await readLot(role, done.lot);
            const holding = await readHolding(role, latest);
            setLots((prev) => {
              const exists = prev.some((row) => row.pubkey === latest.pubkey);
              return exists
                ? prev.map((row) => (row.pubkey === latest.pubkey ? latest : row))
                : [latest, ...prev];
            });
            setHoldings((prev) => ({ ...prev, [latest.pubkey]: holding }));
            const offer = await readOffer(role, done.lot).catch(() => null);
            if (offer) {
              setOffers((prev) => {
                const exists = prev.some((row) => row.pubkey === offer.pubkey);
                return exists
                  ? prev.map((row) => (row.pubkey === offer.pubkey ? offer : row))
                  : [offer, ...prev];
              });
            }
          } catch {
            // The list refresh already applied.
          }
        }
      } catch (err) {
        const sig =
          err && typeof err === "object" && "sig" in err && typeof err.sig === "string"
            ? err.sig
            : undefined;
        const failed = {
          ok: false,
          title: "거래가 거부되었습니다",
          detail: toKoreanError(err),
          sig,
        };
        setResult(failed);
        setToast(failed);
      } finally {
        setBusy(false);
      }
    },
    [refresh, role]
  );

  const value = useMemo<Desk>(
    () => ({
      role,
      address,
      sol,
      tkrw,
      lots,
      offers,
      holdings,
      loading,
      busy,
      error,
      result,
      toast,
      sessionTx,
      refresh,
      run,
    }),
    [role, address, sol, tkrw, lots, offers, holdings, loading, busy, error, result, toast, sessionTx, refresh, run]
  );

  const shownAddress = address || (role ? safeAddress(role) : "");

  return (
    <DeskContext.Provider value={value}>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <div className="text-base font-semibold">ColdChain Lend</div>
          <nav className="flex flex-1 justify-center gap-4">
            {TABS.map((tab) => {
              const selected = navReady && role === tab.role;
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={`border-b-2 px-1 py-2 text-sm ${
                    selected
                      ? "border-primary text-primary"
                      : "border-transparent text-text-muted"
                  }`}
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex flex-wrap items-center gap-3 text-[13px] text-text-muted">
            <span className="rounded-sm bg-primary-subtle px-2 py-0.5 text-[12px] font-medium text-primary">
              DEVNET DEMO KEYS
            </span>
            {shownAddress ? <CopyText value={shownAddress} /> : null}
            <span className="tabular-nums">SOL {sol === null ? "—" : formatSol(sol)}</span>
            <span className="tabular-nums">tKRW {tkrw === null ? "—" : formatTkrw(tkrw)}</span>
            <button type="button" className="rounded-md border border-border bg-surface px-3 py-1 text-text" onClick={() => void refresh()}>
              새로고침
            </button>
          </div>
        </div>
      </header>
      <div className="mx-auto w-full max-w-[1200px] px-6 py-6">
        <p className="text-[13px] text-text-muted">
          수협 바깥의 민간 창고와 여러 금융기관으로 이 대출을 넓히는 공용 담보 장부
        </p>
        <p className="text-[13px] text-text-muted">
          재고 RWA 토큰은 입고·재고확인서 1장을 솔라나 토큰 1개로 만든 실물자산(RWA) 토큰입니다.
        </p>
        {error ? <p className="mt-2 text-[13px] text-danger">{error}</p> : null}
        <div className="mb-6" />
        {children}
      </div>
      {toast ? (
        <div
          className={`fixed right-6 bottom-6 w-[320px] rounded-lg border border-border bg-surface p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${
            toast.ok ? "border-l-[3px] border-l-success" : "border-l-[3px] border-l-danger"
          }`}
          role="status"
        >
          <div className="font-medium">{toast.title}</div>
          <p className="mt-1 text-[13px] text-text-muted">{toast.detail}</p>
          {toast.sig ? (
            <div className="mt-2">
              <span className="mr-2 font-mono text-[13px]">{short(toast.sig)}</span>
              <TxLinks sig={toast.sig} />
            </div>
          ) : null}
        </div>
      ) : null}
    </DeskContext.Provider>
  );
}

function safeAddress(role: Role) {
  try {
    return roleAddress(role);
  } catch {
    return "";
  }
}

export function ResultCard() {
  const { result } = useDesk();
  if (!result) return null;
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <h2 className="text-base font-semibold">{result.ok ? "결과" : "실패"}</h2>
      <p className="mt-2">{result.title}</p>
      <p className="mt-1 text-[13px] text-text-muted">{result.detail}</p>
      {result.sig ? (
        <div className="mt-3">
          <CopyText value={result.sig} />
          <div className="mt-2">
            <TxLinks sig={result.sig} />
          </div>
        </div>
      ) : null}
    </section>
  );
}
