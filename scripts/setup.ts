import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as anchor from "@anchor-lang/core";
import {
  createMint,
  getAccount,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";

const RPC = "https://api.devnet.solana.com";
const SOL_TARGET = 0.5 * anchor.web3.LAMPORTS_PER_SOL;
// 6 decimals. 1_000_000_000 tKRW and 1_000_000 tKRW, stored as raw units.
const BANK_RAW = 1_000_000_000n * 1_000_000n;
const BORROWER_RAW = 1_000_000n * 1_000_000n;
const ENV_PATH = path.join("app", ".env.local");
const KEYS = path.join("keys");

function loadOrCreate(name: string) {
  const file = path.join(KEYS, name);
  if (fs.existsSync(file)) {
    const secret = Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8")));
    return anchor.web3.Keypair.fromSecretKey(secret);
  }
  const kp = anchor.web3.Keypair.generate();
  fs.mkdirSync(KEYS, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)));
  fs.chmodSync(file, 0o600);
  return kp;
}

function existingMint(): string | undefined {
  if (!fs.existsSync(ENV_PATH)) return;
  const line = fs
    .readFileSync(ENV_PATH, "utf8")
    .split("\n")
    .find((row) => row.startsWith("NEXT_PUBLIC_TKRW_MINT="));
  const value = line?.slice("NEXT_PUBLIC_TKRW_MINT=".length).trim();
  return value || undefined;
}

async function topUpSol(
  connection: anchor.web3.Connection,
  deploy: anchor.web3.Keypair,
  to: anchor.web3.PublicKey
) {
  const balance = await connection.getBalance(to);
  if (balance >= SOL_TARGET) return;
  const tx = new anchor.web3.Transaction().add(
    anchor.web3.SystemProgram.transfer({
      fromPubkey: deploy.publicKey,
      toPubkey: to,
      lamports: SOL_TARGET - balance,
    })
  );
  await anchor.web3.sendAndConfirmTransaction(connection, tx, [deploy]);
}

async function topUpToken(
  connection: anchor.web3.Connection,
  deploy: anchor.web3.Keypair,
  mint: anchor.web3.PublicKey,
  owner: anchor.web3.PublicKey,
  target: bigint
) {
  const ata = await getOrCreateAssociatedTokenAccount(
    connection,
    deploy,
    mint,
    owner
  );
  const current = (await getAccount(connection, ata.address)).amount;
  if (current < target) {
    await mintTo(connection, deploy, mint, ata.address, deploy, target - current);
  }
  return ata.address;
}

async function main() {
  const connection = new anchor.web3.Connection(RPC, "confirmed");
  const deployFile = path.join(os.homedir(), ".config", "solana", "id.json");
  const deploy = anchor.web3.Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(deployFile, "utf8")))
  );
  const inspector = loadOrCreate("inspector.json");
  const bank = loadOrCreate("bank.json");
  const borrower = loadOrCreate("borrower.json");

  for (const kp of [inspector, bank, borrower]) {
    await topUpSol(connection, deploy, kp.publicKey);
  }

  let mintPk = existingMint();
  if (mintPk) {
    const info = await connection.getAccountInfo(new anchor.web3.PublicKey(mintPk));
    if (!info) mintPk = undefined;
  }
  const mint = mintPk
    ? new anchor.web3.PublicKey(mintPk)
    : await createMint(connection, deploy, deploy.publicKey, null, 6);

  // Borrower tokens are the fisher's own funds, used later to pay interest.
  await topUpToken(connection, deploy, mint, bank.publicKey, BANK_RAW);
  await topUpToken(connection, deploy, mint, borrower.publicKey, BORROWER_RAW);

  const idl = JSON.parse(fs.readFileSync("target/idl/coldchain_lend.json", "utf8"));
  const body = [
    "# DEVNET DEMO ONLY. NEXT_PUBLIC_*_SECRET are devnet demo keypairs. Never put mainnet keys here.",
    `NEXT_PUBLIC_RPC_URL=${RPC}`,
    `NEXT_PUBLIC_PROGRAM_ID=${idl.address}`,
    `NEXT_PUBLIC_TKRW_MINT=${mint.toBase58()}`,
    `NEXT_PUBLIC_INSPECTOR_SECRET=${JSON.stringify(Array.from(inspector.secretKey))}`,
    `NEXT_PUBLIC_BANK_SECRET=${JSON.stringify(Array.from(bank.secretKey))}`,
    `NEXT_PUBLIC_BORROWER_SECRET=${JSON.stringify(Array.from(borrower.secretKey))}`,
    "",
  ].join("\n");
  fs.writeFileSync(ENV_PATH, body);
  console.log("inspector", inspector.publicKey.toBase58());
  console.log("bank", bank.publicKey.toBase58());
  console.log("borrower", borrower.publicKey.toBase58());
  console.log("tkrw", mint.toBase58());
  console.log("program", idl.address);
}

main();
