import { Buffer } from "buffer";
import { AnchorProvider, BN, Program } from "@anchor-lang/core";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "./idl.json";

export type Role = "inspector" | "bank" | "borrower";
export type LotStatusName = "Issued" | "Locked" | "Repaid" | "Released";
export type OfferStatusName = "Open" | "Accepted" | "Repaid";

export type LotRow = {
  pubkey: string;
  warehouseId: string;
  receiptNo: string;
  blNumber: string | null;
  item: string;
  weightKg: string;
  intakeDate: number;
  borrower: string;
  mint: string;
  status: LotStatusName;
};

export type OfferRow = {
  pubkey: string;
  lot: string;
  bank: string;
  borrower: string;
  amount: bigint;
  rateBps: number;
  maturityTs: number;
  acceptedTs: number;
  status: OfferStatusName;
};

export type Holding = { wallet: bigint; vault: bigint };

const RPC =
  process.env.NEXT_PUBLIC_RPC_URL ?? "https://api.devnet.solana.com";
const TK_MINT = process.env.NEXT_PUBLIC_TKRW_MINT ?? "";

function secret(role: Role) {
  const raw = {
    inspector: process.env.NEXT_PUBLIC_INSPECTOR_SECRET,
    bank: process.env.NEXT_PUBLIC_BANK_SECRET,
    borrower: process.env.NEXT_PUBLIC_BORROWER_SECRET,
  }[role];
  if (!raw || !TK_MINT) {
    throw new Error("데모 키 설정이 없습니다. 루트에서 pnpm setup:devnet 을 실행하세요.");
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
}

export function roleAddress(role: Role) {
  return secret(role).publicKey.toBase58();
}

export function explorerTx(sig: string) {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

export function solscanTx(sig: string) {
  return `https://solscan.io/tx/${sig}?cluster=devnet`;
}

export function explorerAddress(addr: string) {
  return `https://explorer.solana.com/address/${addr}?cluster=devnet`;
}

export function solscanAccount(addr: string) {
  return `https://solscan.io/account/${addr}?cluster=devnet`;
}

export function short(value: string) {
  if (value.length <= 10) return value;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export function formatSol(lamports: number) {
  return (lamports / 1_000_000_000).toLocaleString("ko-KR", {
    maximumFractionDigits: 4,
  });
}

export function formatTkrw(raw: bigint) {
  const neg = raw < 0n;
  const value = neg ? -raw : raw;
  const whole = value / 1_000_000n;
  const frac = (value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  const text = `${whole.toLocaleString("ko-KR")}${frac ? `.${frac}` : ""}`;
  return neg ? `-${text}` : text;
}

export function parseTkrw(input: string) {
  const trimmed = input.trim();
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(trimmed);
  if (!match) throw new Error("금액은 소수점 6자리까지의 tKRW 로 입력하세요.");
  return BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}

// Same left-to-right integer formula as the program. Minimum one day.
export function previewRepay(amount: bigint, rateBps: number, acceptedTs: number, now = Math.floor(Date.now() / 1000)) {
  const elapsed = Math.max(0, now - acceptedTs);
  const days = Math.max(1, Math.floor(elapsed / 86_400) + (elapsed % 86_400 === 0 ? 0 : 1));
  const interest = (amount * BigInt(rateBps)) / 10_000n * BigInt(days) / 365n;
  return { days, interest, total: amount + interest };
}

async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(digest);
}

export async function hashFile(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return new Uint8Array(digest);
}

export function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function ata(owner: PublicKey, mint: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID
  )[0];
}

class DemoWallet {
  constructor(readonly payer: Keypair) {}
  get publicKey() {
    return this.payer.publicKey;
  }
  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    if (tx instanceof VersionedTransaction) tx.sign([this.payer]);
    else tx.partialSign(this.payer);
    return tx;
  }
  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]) {
    return Promise.all(txs.map((tx) => this.signTransaction(tx)));
  }
}

function client(role: Role) {
  const kp = secret(role);
  const connection = new Connection(RPC, "confirmed");
  const provider = new AnchorProvider(connection, new DemoWallet(kp), {
    commitment: "confirmed",
  });
  // IDL address is the deployed program id. Provider wallet is this role only.
  const program = new Program(idl as never, provider);
  return { kp, connection, program: program as unknown as ProgramApi, mint: new PublicKey(TK_MINT) };
}

type ProgramApi = {
  programId: PublicKey;
  methods: {
    issueLot: (...args: unknown[]) => Method;
    createOffer: (...args: unknown[]) => Method;
    acceptOffer: () => Method;
    repay: () => Method;
    releaseLot: () => Method;
  };
  account: {
    lot: {
      all: () => Promise<AccountRow[]>;
      fetch: (key: PublicKey) => Promise<Record<string, unknown>>;
    };
    offer: {
      all: () => Promise<AccountRow[]>;
      fetch: (key: PublicKey) => Promise<Record<string, unknown>>;
    };
  };
};

type Method = {
  accountsPartial: (accounts: Record<string, PublicKey>) => {
    rpc: () => Promise<string>;
  };
};

type AccountRow = { publicKey: PublicKey; account: Record<string, unknown> };

function enumName(value: unknown, names: string[]): string {
  if (value && typeof value === "object") {
    const key = Object.keys(value)[0] ?? "";
    const found = names.find((name) => name.toLowerCase() === key.toLowerCase());
    if (found) return found;
  }
  return names[0];
}

function tokenAmount(data: Uint8Array | Buffer | null) {
  if (!data || data.length < 72) return 0n;
  const bytes = Uint8Array.from(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getBigUint64(64, true);
}

export async function loadDesk(role: Role) {
  const { kp, connection, program, mint } = client(role);
  const [sol, tkrwInfo, lotRows, offerRows] = await Promise.all([
    connection.getBalance(kp.publicKey),
    connection.getAccountInfo(ata(kp.publicKey, mint)),
    program.account.lot.all(),
    program.account.offer.all(),
  ]);
  const lots: LotRow[] = lotRows.map((row) => mapLot(row.publicKey.toBase58(), row.account));
  const offers: OfferRow[] = offerRows.map((row) => mapOffer(row.publicKey.toBase58(), row.account));
  const holdingKeys = lots.flatMap((lot) => [
    ata(new PublicKey(lot.borrower), new PublicKey(lot.mint)),
    ata(new PublicKey(lot.pubkey), new PublicKey(lot.mint)),
  ]);
  const holdingInfos = holdingKeys.length
    ? await connection.getMultipleAccountsInfo(holdingKeys)
    : [];
  const holdings: Record<string, Holding> = {};
  lots.forEach((lot, index) => {
    holdings[lot.pubkey] = {
      wallet: tokenAmount(holdingInfos[index * 2]?.data ?? null),
      vault: tokenAmount(holdingInfos[index * 2 + 1]?.data ?? null),
    };
  });
  return {
    address: kp.publicKey.toBase58(),
    sol,
    tkrw: tokenAmount(tkrwInfo?.data ?? null),
    lots,
    offers,
    holdings,
  };
}

function mapLot(pubkey: string, account: Record<string, unknown>): LotRow {
  return {
    pubkey,
    warehouseId: String(account.warehouseId),
    receiptNo: String(account.receiptNo),
    blNumber: (account.blNumber as string | null) ?? null,
    item: String(account.item),
    weightKg: String(account.weightKg),
    intakeDate: Number(account.intakeDate),
    borrower: String(account.borrower),
    mint: String(account.mint),
    status: enumName(account.status, ["Issued", "Locked", "Repaid", "Released"]) as LotStatusName,
  };
}

function mapOffer(pubkey: string, account: Record<string, unknown>): OfferRow {
  return {
    pubkey,
    lot: String(account.lot),
    bank: String(account.bank),
    borrower: String(account.borrower),
    amount: BigInt(String(account.amount)),
    rateBps: Number(account.rateBps),
    maturityTs: Number(account.maturityTs),
    acceptedTs: Number(account.acceptedTs),
    status: enumName(account.status, ["Open", "Accepted", "Repaid"]) as OfferStatusName,
  };
}

// One account via getAccountInfo. The program-account list can lag on public RPC.
export async function readLot(role: Role, pubkey: string) {
  const { program } = client(role);
  const account = await program.account.lot.fetch(new PublicKey(pubkey));
  return mapLot(pubkey, account);
}

export async function readOffer(role: Role, lotPubkey: string) {
  const { program } = client(role);
  const offer = PublicKey.findProgramAddressSync(
    [Buffer.from("offer"), new PublicKey(lotPubkey).toBuffer()],
    program.programId
  )[0];
  const account = await program.account.offer.fetch(offer);
  return mapOffer(offer.toBase58(), account);
}

export async function readHolding(role: Role, lot: LotRow): Promise<Holding> {
  const { connection } = client(role);
  const [walletInfo, vaultInfo] = await connection.getMultipleAccountsInfo([
    ata(new PublicKey(lot.borrower), new PublicKey(lot.mint)),
    ata(new PublicKey(lot.pubkey), new PublicKey(lot.mint)),
  ]);
  return {
    wallet: tokenAmount(walletInfo?.data ?? null),
    vault: tokenAmount(vaultInfo?.data ?? null),
  };
}

async function lotAccounts(warehouseId: string, receiptNo: string, programId: PublicKey) {
  const lot = PublicKey.findProgramAddressSync(
    [Buffer.from("lot"), await sha256(warehouseId), await sha256(receiptNo)],
    programId
  )[0];
  const lotMint = PublicKey.findProgramAddressSync(
    [Buffer.from("lot_mint"), lot.toBuffer()],
    programId
  )[0];
  return { lot, lotMint };
}

export async function issueLot(input: {
  warehouseId: string;
  receiptNo: string;
  blNumber: string;
  item: string;
  weightKg: number;
  intakeDate: number;
  docHash: Uint8Array;
  borrower: string;
}) {
  const { kp, program } = client("inspector");
  const { lot, lotMint } = await lotAccounts(input.warehouseId, input.receiptNo, program.programId);
  const borrower = new PublicKey(input.borrower);
  const sig = await program.methods
    .issueLot(
      input.warehouseId,
      input.receiptNo,
      input.blNumber ? input.blNumber : null,
      input.item,
      new BN(input.weightKg),
      new BN(input.intakeDate),
      Array.from(input.docHash)
    )
    .accountsPartial({
      inspector: kp.publicKey,
      borrower,
      lot,
      lotMint,
      borrowerAta: ata(borrower, lotMint),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();
  return { sig, lot: lot.toBase58() };
}

export async function createOffer(input: {
  lot: LotRow;
  amount: bigint;
  rateBps: number;
  maturityTs: number;
}) {
  const { kp, program, mint } = client("bank");
  const lot = new PublicKey(input.lot.pubkey);
  const offer = PublicKey.findProgramAddressSync(
    [Buffer.from("offer"), lot.toBuffer()],
    program.programId
  )[0];
  const sig = await program.methods
    .createOffer(new BN(input.amount.toString()), input.rateBps, new BN(input.maturityTs))
    .accountsPartial({
      bank: kp.publicKey,
      lot,
      tkrwMint: mint,
      bankTkrw: ata(kp.publicKey, mint),
      offer,
      escrow: ata(offer, mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();
  return { sig, lot: lot.toBase58() };
}

async function borrowerAccounts(lotRow: LotRow) {
  const { kp, program, mint } = client("borrower");
  const lot = new PublicKey(lotRow.pubkey);
  const lotMint = new PublicKey(lotRow.mint);
  const offer = PublicKey.findProgramAddressSync(
    [Buffer.from("offer"), lot.toBuffer()],
    program.programId
  )[0];
  return {
    kp,
    program,
    mint,
    lot,
    lotMint,
    offer,
    borrowerLotAta: ata(kp.publicKey, lotMint),
    vault: ata(lot, lotMint),
    escrow: ata(offer, mint),
    borrowerTkrw: ata(kp.publicKey, mint),
  };
}

export async function acceptOffer(lotRow: LotRow) {
  const accounts = await borrowerAccounts(lotRow);
  const sig = await accounts.program.methods
    .acceptOffer()
    .accountsPartial({
      borrower: accounts.kp.publicKey,
      lot: accounts.lot,
      offer: accounts.offer,
      lotMint: accounts.lotMint,
      borrowerLotAta: accounts.borrowerLotAta,
      vault: accounts.vault,
      tkrwMint: accounts.mint,
      escrow: accounts.escrow,
      borrowerTkrw: accounts.borrowerTkrw,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();
  return { sig, lot: lotRow.pubkey };
}

export async function repay(lotRow: LotRow, bank: string) {
  const accounts = await borrowerAccounts(lotRow);
  const sig = await accounts.program.methods
    .repay()
    .accountsPartial({
      borrower: accounts.kp.publicKey,
      lot: accounts.lot,
      offer: accounts.offer,
      lotMint: accounts.lotMint,
      vault: accounts.vault,
      borrowerLotAta: accounts.borrowerLotAta,
      tkrwMint: accounts.mint,
      borrowerTkrw: accounts.borrowerTkrw,
      bankTkrw: ata(new PublicKey(bank), accounts.mint),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
  return { sig, lot: lotRow.pubkey };
}

export async function releaseLot(lotRow: LotRow) {
  const accounts = await borrowerAccounts(lotRow);
  const sig = await accounts.program.methods
    .releaseLot()
    .accountsPartial({
      borrower: accounts.kp.publicKey,
      lot: accounts.lot,
      lotMint: accounts.lotMint,
      borrowerLotAta: accounts.borrowerLotAta,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
  return { sig, lot: lotRow.pubkey };
}
