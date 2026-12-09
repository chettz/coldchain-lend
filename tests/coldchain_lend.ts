import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { assert } from "chai";
import * as crypto from "crypto";
import { ColdchainLend } from "../target/types/coldchain_lend";

const TOKEN_PROGRAM_ID = new anchor.web3.PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);
const ASSOCIATED_TOKEN_PROGRAM_ID = new anchor.web3.PublicKey(
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
);

function sha256(text: string): Buffer {
  return crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest();
}

describe("coldchain_lend", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.coldchainLend as Program<ColdchainLend>;

  function lotPda(warehouseId: string, receiptNo: string) {
    return anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("lot"), sha256(warehouseId), sha256(receiptNo)],
      program.programId
    )[0];
  }

  function lotMintPda(lot: anchor.web3.PublicKey) {
    return anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("lot_mint"), lot.toBuffer()],
      program.programId
    )[0];
  }

  function ata(owner: anchor.web3.PublicKey, mint: anchor.web3.PublicKey) {
    return anchor.web3.PublicKey.findProgramAddressSync(
      [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
      ASSOCIATED_TOKEN_PROGRAM_ID
    )[0];
  }

  async function issue(args: {
    warehouseId: string;
    receiptNo: string;
    blNumber: string | null;
    item?: string;
    borrower?: anchor.web3.Keypair;
  }) {
    const borrower = args.borrower ?? anchor.web3.Keypair.generate();
    const lot = lotPda(args.warehouseId, args.receiptNo);
    const lotMint = lotMintPda(lot);
    const borrowerAta = ata(borrower.publicKey, lotMint);
    const docHash = Array.from(Buffer.alloc(32, 7));
    await program.methods
      .issueLot(
        args.warehouseId,
        args.receiptNo,
        args.blNumber,
        args.item ?? "frozen-pollock",
        new anchor.BN(1200),
        new anchor.BN(1_765_200_000),
        docHash
      )
      .accountsPartial({
        inspector: provider.wallet.publicKey,
        borrower: borrower.publicKey,
        lot,
        lotMint,
        borrowerAta,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .rpc();
    return { borrower, lot, lotMint, borrowerAta, docHash };
  }

  it("issues a domestic lot with no B/L", async () => {
    const issued = await issue({
      warehouseId: "gamcheon-1",
      receiptNo: "R-DOMESTIC",
      blNumber: null,
    });
    const lot = await program.account.lot.fetch(issued.lot);
    assert.equal(lot.warehouseId, "gamcheon-1");
    assert.equal(lot.receiptNo, "R-DOMESTIC");
    assert.equal(lot.blNumber, null);
    assert.equal(lot.item, "frozen-pollock");
    assert.equal(lot.weightKg.toString(), "1200");
    assert.equal(lot.intakeDate.toString(), "1765200000");
    assert.deepEqual(Array.from(lot.docHash), issued.docHash);
    assert.ok(lot.inspector.equals(provider.wallet.publicKey));
    assert.ok(lot.borrower.equals(issued.borrower.publicKey));
    assert.ok(lot.mint.equals(issued.lotMint));
    assert.deepEqual(lot.status, { issued: {} });

    const supply = await provider.connection.getTokenSupply(issued.lotMint);
    const balance = await provider.connection.getTokenAccountBalance(
      issued.borrowerAta
    );
    assert.equal(supply.value.amount, "1");
    assert.equal(balance.value.amount, "1");
  });

  it("rejects a second issue for the same warehouse and receipt", async () => {
    await issue({
      warehouseId: "gamcheon-1",
      receiptNo: "R-DUP",
      blNumber: null,
    });
    try {
      await issue({
        warehouseId: "gamcheon-1",
        receiptNo: "R-DUP",
        blNumber: "BL-IGNORED",
      });
      assert.fail("duplicate issue should fail");
    } catch (err) {
      assert.notEqual(String(err), "duplicate issue should fail");
    }
  });

  it("allows the same B/L when the receipt number differs", async () => {
    const first = await issue({
      warehouseId: "gamcheon-1",
      receiptNo: "R-SPLIT-A",
      blNumber: "BL-SHARED",
    });
    const second = await issue({
      warehouseId: "gamcheon-2",
      receiptNo: "R-SPLIT-B",
      blNumber: "BL-SHARED",
    });
    const lotA = await program.account.lot.fetch(first.lot);
    const lotB = await program.account.lot.fetch(second.lot);
    assert.equal(lotA.blNumber, "BL-SHARED");
    assert.equal(lotB.blNumber, "BL-SHARED");
    assert.notEqual(first.lot.toBase58(), second.lot.toBase58());
  });

  const OFFER_AMOUNT = 100_000_000;

  async function expectFail(run: Promise<unknown>) {
    try {
      await run;
      assert.fail("should fail");
    } catch (err) {
      assert.notEqual(String(err), "should fail");
    }
  }

  async function openOffer(receiptNo: string) {
    const payer = (provider.wallet as anchor.Wallet).payer;
    const bank = anchor.web3.Keypair.generate();
    const borrower = anchor.web3.Keypair.generate();
    await provider.sendAndConfirm(
      new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.transfer({
          fromPubkey: payer.publicKey,
          toPubkey: bank.publicKey,
          lamports: 500_000_000,
        }),
        anchor.web3.SystemProgram.transfer({
          fromPubkey: payer.publicKey,
          toPubkey: borrower.publicKey,
          lamports: 500_000_000,
        })
      )
    );
    const issued = await issue({
      warehouseId: "gamcheon-1",
      receiptNo,
      blNumber: null,
      borrower,
    });
    const tkrwMint = await createMint(
      provider.connection,
      payer,
      payer.publicKey,
      null,
      6
    );
    const bankTkrw = await getOrCreateAssociatedTokenAccount(
      provider.connection,
      payer,
      tkrwMint,
      bank.publicKey
    );
    const borrowerTkrw = await getOrCreateAssociatedTokenAccount(
      provider.connection,
      payer,
      tkrwMint,
      borrower.publicKey
    );
    await mintTo(
      provider.connection,
      payer,
      tkrwMint,
      bankTkrw.address,
      payer,
      1_000_000_000
    );
    const offer = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("offer"), issued.lot.toBuffer()],
      program.programId
    )[0];
    const escrow = ata(offer, tkrwMint);
    const vault = ata(issued.lot, issued.lotMint);
    const maturity = Math.floor(Date.now() / 1000) + 86_400 * 30;
    await program.methods
      .createOffer(new anchor.BN(OFFER_AMOUNT), 500, new anchor.BN(maturity))
      .accountsPartial({
        bank: bank.publicKey,
        lot: issued.lot,
        tkrwMint,
        bankTkrw: bankTkrw.address,
        offer,
        escrow,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([bank])
      .rpc();
    return {
      bank,
      borrower,
      issued,
      tkrwMint,
      bankTkrw,
      borrowerTkrw,
      offer,
      escrow,
      vault,
    };
  }

  function acceptIx(ctx: Awaited<ReturnType<typeof openOffer>>, borrower: anchor.web3.Keypair) {
    return program.methods
      .acceptOffer()
      .accountsPartial({
        borrower: borrower.publicKey,
        lot: ctx.issued.lot,
        offer: ctx.offer,
        lotMint: ctx.issued.lotMint,
        borrowerLotAta: ctx.issued.borrowerAta,
        vault: ctx.vault,
        tkrwMint: ctx.tkrwMint,
        escrow: ctx.escrow,
        borrowerTkrw: ctx.borrowerTkrw.address,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([borrower])
      .rpc();
  }

  it("accepts an offer in one transaction", async () => {
    const ctx = await openOffer("R-ACCEPT");
    const sig = await acceptIx(ctx, ctx.borrower);
    const tx = await provider.connection.getTransaction(sig, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    const logs = (tx?.meta?.logMessages ?? []).join("\n");
    const inner = (tx?.meta?.innerInstructions ?? []).reduce(
      (n, group) => n + group.instructions.length,
      0
    );
    const transferLogs = logs.split("TransferChecked").length - 1;
    // Both moves are CPIs inside the one accept_offer transaction.
    assert.ok(transferLogs >= 2 || inner >= 2, logs + " inner=" + inner);

    const vaultBal = await provider.connection.getTokenAccountBalance(ctx.vault);
    const lotBal = await provider.connection.getTokenAccountBalance(
      ctx.issued.borrowerAta
    );
    const borrowerTkrw = await provider.connection.getTokenAccountBalance(
      ctx.borrowerTkrw.address
    );
    const escrowBal = await provider.connection.getTokenAccountBalance(ctx.escrow);
    const lot = await program.account.lot.fetch(ctx.issued.lot);
    const offer = await program.account.offer.fetch(ctx.offer);
    assert.equal(vaultBal.value.amount, "1");
    assert.equal(lotBal.value.amount, "0");
    assert.equal(borrowerTkrw.value.amount, String(OFFER_AMOUNT));
    assert.equal(escrowBal.value.amount, "0");
    assert.deepEqual(lot.status, { locked: {} });
    assert.deepEqual(offer.status, { accepted: {} });
  });

  it("rejects accept from a signer who is not the borrower", async () => {
    const ctx = await openOffer("R-NOT-BORROWER");
    const stranger = anchor.web3.Keypair.generate();
    const payer = (provider.wallet as anchor.Wallet).payer;
    await provider.sendAndConfirm(
      new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.transfer({
          fromPubkey: payer.publicKey,
          toPubkey: stranger.publicKey,
          lamports: 500_000_000,
        })
      )
    );
    await expectFail(acceptIx(ctx, stranger));
  });

  it("rejects accepting an offer twice", async () => {
    const ctx = await openOffer("R-TWICE");
    await acceptIx(ctx, ctx.borrower);
    await expectFail(acceptIx(ctx, ctx.borrower));
  });

  it("rejects an offer on a lot that is not issued", async () => {
    const ctx = await openOffer("R-LOCKED");
    await acceptIx(ctx, ctx.borrower);
    const maturity = Math.floor(Date.now() / 1000) + 86_400;
    await expectFail(
      program.methods
        .createOffer(new anchor.BN(OFFER_AMOUNT), 500, new anchor.BN(maturity))
        .accountsPartial({
          bank: ctx.bank.publicKey,
          lot: ctx.issued.lot,
          tkrwMint: ctx.tkrwMint,
          bankTkrw: ctx.bankTkrw.address,
          offer: ctx.offer,
          escrow: ctx.escrow,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([ctx.bank])
        .rpc()
    );
  });

  const RATE_BPS = 500;

  function interestOf(amount: number, days: number) {
    return Math.floor((Math.floor((amount * RATE_BPS) / 10_000) * days) / 365);
  }

  async function rawBalance(account: anchor.web3.PublicKey) {
    const balance = await provider.connection.getTokenAccountBalance(account);
    return Number(balance.value.amount);
  }

  function repayIx(ctx: Awaited<ReturnType<typeof openOffer>>) {
    return program.methods
      .repay()
      .accountsPartial({
        borrower: ctx.borrower.publicKey,
        lot: ctx.issued.lot,
        offer: ctx.offer,
        lotMint: ctx.issued.lotMint,
        vault: ctx.vault,
        borrowerLotAta: ctx.issued.borrowerAta,
        tkrwMint: ctx.tkrwMint,
        borrowerTkrw: ctx.borrowerTkrw.address,
        bankTkrw: ctx.bankTkrw.address,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([ctx.borrower])
      .rpc();
  }

  function releaseIx(ctx: Awaited<ReturnType<typeof openOffer>>) {
    return program.methods
      .releaseLot()
      .accountsPartial({
        borrower: ctx.borrower.publicKey,
        lot: ctx.issued.lot,
        lotMint: ctx.issued.lotMint,
        borrowerLotAta: ctx.issued.borrowerAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([ctx.borrower])
      .rpc();
  }

  it("repays and releases the lot", async () => {
    const ctx = await openOffer("R-FULL");
    await acceptIx(ctx, ctx.borrower);
    const payer = (provider.wallet as anchor.Wallet).payer;
    await mintTo(
      provider.connection,
      payer,
      ctx.tkrwMint,
      ctx.borrowerTkrw.address,
      payer,
      1_000_000
    );
    const bankBefore = await rawBalance(ctx.bankTkrw.address);
    const borrowerBefore = await rawBalance(ctx.borrowerTkrw.address);
    await repayIx(ctx);
    const interest = interestOf(OFFER_AMOUNT, 1);
    const bankAfter = await rawBalance(ctx.bankTkrw.address);
    const borrowerAfter = await rawBalance(ctx.borrowerTkrw.address);
    assert.equal(bankAfter - bankBefore, OFFER_AMOUNT + interest);
    assert.equal(borrowerBefore - borrowerAfter - OFFER_AMOUNT, interest);
    assert.equal(await rawBalance(ctx.vault), 0);
    assert.equal(await rawBalance(ctx.issued.borrowerAta), 1);
    const repaid = await program.account.lot.fetch(ctx.issued.lot);
    const offer = await program.account.offer.fetch(ctx.offer);
    assert.deepEqual(repaid.status, { repaid: {} });
    assert.deepEqual(offer.status, { repaid: {} });

    await releaseIx(ctx);
    const supply = await provider.connection.getTokenSupply(ctx.issued.lotMint);
    assert.equal(supply.value.amount, "0");
    assert.equal(await rawBalance(ctx.issued.borrowerAta), 0);
    const released = await program.account.lot.fetch(ctx.issued.lot);
    assert.deepEqual(released.status, { released: {} });
  });

  it("rejects release before repay", async () => {
    const ctx = await openOffer("R-RELEASE-LOCKED");
    await acceptIx(ctx, ctx.borrower);
    await expectFail(releaseIx(ctx));
  });

  it("rejects a second repay", async () => {
    const ctx = await openOffer("R-REPAY-TWICE");
    await acceptIx(ctx, ctx.borrower);
    const payer = (provider.wallet as anchor.Wallet).payer;
    await mintTo(
      provider.connection,
      payer,
      ctx.tkrwMint,
      ctx.borrowerTkrw.address,
      payer,
      1_000_000
    );
    await repayIx(ctx);
    await expectFail(repayIx(ctx));
  });

  it("rejects repay when the borrower lacks tKRW", async () => {
    const ctx = await openOffer("R-REPAY-SHORT");
    await acceptIx(ctx, ctx.borrower);
    await expectFail(repayIx(ctx));
  });
});
