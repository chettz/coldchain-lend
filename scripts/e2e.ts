import * as crypto from "crypto";
import * as fs from "fs";
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";

const TOKEN_PROGRAM_ID = new anchor.web3.PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);
const ASSOCIATED_TOKEN_PROGRAM_ID = new anchor.web3.PublicKey(
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
);
const OFFER_AMOUNT = 100_000_000;
const ENV_PATH = "app/.env.local";

function env(name: string) {
  const line = fs
    .readFileSync(ENV_PATH, "utf8")
    .split("\n")
    .find((row) => row.startsWith(name + "="));
  if (!line) throw new Error(`missing ${name}`);
  return line.slice(name.length + 1).trim();
}

function keypair(name: string) {
  return anchor.web3.Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(env(name)))
  );
}

function sha256(text: string) {
  return crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest();
}

function ata(owner: anchor.web3.PublicKey, mint: anchor.web3.PublicKey) {
  return anchor.web3.PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID
  )[0];
}

function explorer(sig: string) {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

async function main() {
  const connection = new anchor.web3.Connection(env("NEXT_PUBLIC_RPC_URL"), "confirmed");
  const inspector = keypair("NEXT_PUBLIC_INSPECTOR_SECRET");
  const bank = keypair("NEXT_PUBLIC_BANK_SECRET");
  const borrower = keypair("NEXT_PUBLIC_BORROWER_SECRET");
  const provider = new anchor.AnchorProvider(
    connection,
    new anchor.Wallet(inspector),
    { commitment: "confirmed" }
  );
  anchor.setProvider(provider);
  const idl = JSON.parse(fs.readFileSync("target/idl/coldchain_lend.json", "utf8"));
  const program = new Program(idl, provider);
  const tkrwMint = new anchor.web3.PublicKey(env("NEXT_PUBLIC_TKRW_MINT"));
  const receiptNo = `R-${Date.now()}`;
  const warehouseId = "gamcheon-1";
  const lot = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("lot"), sha256(warehouseId), sha256(receiptNo)],
    program.programId
  )[0];
  const lotMint = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("lot_mint"), lot.toBuffer()],
    program.programId
  )[0];
  const borrowerAta = ata(borrower.publicKey, lotMint);
  const offer = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("offer"), lot.toBuffer()],
    program.programId
  )[0];
  const escrow = ata(offer, tkrwMint);
  const vault = ata(lot, lotMint);
  const bankTkrw = ata(bank.publicKey, tkrwMint);
  const borrowerTkrw = ata(borrower.publicKey, tkrwMint);
  const docHash = Array.from(Buffer.alloc(32, 7));
  const maturity = Math.floor(Date.now() / 1000) + 86_400 * 30;

  async function link(label: string, sig: string) {
    console.log(label, explorer(sig));
  }

  const issueSig = await program.methods
    .issueLot(
      warehouseId,
      receiptNo,
      "BL-DEMO",
      "frozen-pollock",
      new anchor.BN(1200),
      new anchor.BN(Math.floor(Date.now() / 1000)),
      docHash
    )
    .accountsPartial({
      inspector: inspector.publicKey,
      borrower: borrower.publicKey,
      lot,
      lotMint,
      borrowerAta,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();
  await link("issue", issueSig);

  const offerSig = await program.methods
    .createOffer(new anchor.BN(OFFER_AMOUNT), 500, new anchor.BN(maturity))
    .accountsPartial({
      bank: bank.publicKey,
      lot,
      tkrwMint,
      bankTkrw,
      offer,
      escrow,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .signers([bank])
    .rpc();
  await link("create_offer", offerSig);

  const acceptSig = await program.methods
    .acceptOffer()
    .accountsPartial({
      borrower: borrower.publicKey,
      lot,
      offer,
      lotMint,
      borrowerLotAta: borrowerAta,
      vault,
      tkrwMint,
      escrow,
      borrowerTkrw,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .signers([borrower])
    .rpc();
  await link("accept", acceptSig);

  const repaySig = await program.methods
    .repay()
    .accountsPartial({
      borrower: borrower.publicKey,
      lot,
      offer,
      lotMint,
      vault,
      borrowerLotAta: borrowerAta,
      tkrwMint,
      borrowerTkrw,
      bankTkrw,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([borrower])
    .rpc();
  await link("repay", repaySig);

  const releaseSig = await program.methods
    .releaseLot()
    .accountsPartial({
      borrower: borrower.publicKey,
      lot,
      lotMint,
      borrowerLotAta: borrowerAta,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([borrower])
    .rpc();
  await link("release", releaseSig);

  try {
    const tx = await program.methods
      .issueLot(
        warehouseId,
        receiptNo,
        "BL-DEMO",
        "frozen-pollock",
        new anchor.BN(1200),
        new anchor.BN(Math.floor(Date.now() / 1000)),
        docHash
      )
      .accountsPartial({
        inspector: inspector.publicKey,
        borrower: borrower.publicKey,
        lot,
        lotMint,
        borrowerAta,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .transaction();
    tx.feePayer = inspector.publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.sign(inspector);
    const dupSig = await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: true,
    });
    await connection.confirmTransaction(dupSig, "confirmed");
    await link("duplicate_issue_failed", dupSig);
  } catch (err) {
    console.log("duplicate issue failed before landing:", (err as Error).message);
    process.exit(1);
  }
}

main();
