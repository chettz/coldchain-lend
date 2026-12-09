use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_interface::{self, Burn, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked},
};

declare_id!("eYmmZ9ERxKKKjtEFXXMa7NcUJVLQCvDPWPMJ1568JaV");

// PDA seed pieces must be <= 32 bytes, so the client and program hash the same way.
fn sha256_bytes(value: &str) -> [u8; 32] {
    solana_sha256_hasher::hash(value.as_bytes()).to_bytes()
}

#[program]
pub mod coldchain_lend {
    use super::*;

    // One lot = one warehouse intake = one inventory receipt.
    // receipt_no is that receipt's number. B/L is optional and not a seed:
    // domestic cargo has no bill of lading, and one B/L can sit in several warehouses.
    pub fn issue_lot(
        ctx: Context<IssueLot>,
        warehouse_id: String,
        receipt_no: String,
        bl_number: Option<String>,
        item: String,
        weight_kg: u64,
        intake_date: i64,
        doc_hash: [u8; 32],
    ) -> Result<()> {
        check_len(&warehouse_id)?;
        check_len(&receipt_no)?;
        check_len(&item)?;
        if let Some(bl) = &bl_number {
            check_len(bl)?;
        }
        require!(weight_kg > 0, ErrorCode::InvalidWeight);

        let lot = &mut ctx.accounts.lot;
        lot.warehouse_id = warehouse_id.clone();
        lot.receipt_no = receipt_no.clone();
        lot.bl_number = bl_number;
        lot.item = item;
        lot.weight_kg = weight_kg;
        lot.intake_date = intake_date;
        lot.doc_hash = doc_hash;
        lot.inspector = ctx.accounts.inspector.key();
        lot.borrower = ctx.accounts.borrower.key();
        lot.mint = ctx.accounts.lot_mint.key();
        lot.status = LotStatus::Issued;
        lot.bump = ctx.bumps.lot;

        // Mint authority is the lot PDA (like a contract holding its own minter role).
        let warehouse_hash = sha256_bytes(&warehouse_id);
        let receipt_hash = sha256_bytes(&receipt_no);
        let bump_seed = [ctx.bumps.lot];
        let signer_seeds: &[&[u8]] = &[
            b"lot",
            warehouse_hash.as_ref(),
            receipt_hash.as_ref(),
            bump_seed.as_ref(),
        ];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                MintTo {
                    mint: ctx.accounts.lot_mint.to_account_info(),
                    to: ctx.accounts.borrower_ata.to_account_info(),
                    authority: ctx.accounts.lot.to_account_info(),
                },
                &[signer_seeds],
            ),
            1,
        )?;
        Ok(())
    }

    pub fn create_offer(
        ctx: Context<CreateOffer>,
        amount: u64,
        rate_bps: u16,
        maturity_ts: i64,
    ) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);
        require!(rate_bps <= 10_000, ErrorCode::InvalidRate);
        let now = Clock::get()?.unix_timestamp;
        require!(maturity_ts > now, ErrorCode::MaturityNotFuture);

        let offer = &mut ctx.accounts.offer;
        offer.lot = ctx.accounts.lot.key();
        offer.bank = ctx.accounts.bank.key();
        offer.borrower = ctx.accounts.lot.borrower;
        offer.tkrw_mint = ctx.accounts.tkrw_mint.key();
        offer.amount = amount;
        offer.rate_bps = rate_bps;
        offer.maturity_ts = maturity_ts;
        offer.accepted_ts = 0;
        offer.status = OfferStatus::Open;
        offer.bump = ctx.bumps.offer;

        // Bank pre-deposits the loan, so accept_offer does not need the bank's signature.
        let decimals = ctx.accounts.tkrw_mint.decimals;
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.bank_tkrw.to_account_info(),
                    mint: ctx.accounts.tkrw_mint.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.bank.to_account_info(),
                },
            ),
            amount,
            decimals,
        )?;
        Ok(())
    }

    pub fn accept_offer(ctx: Context<AcceptOffer>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(
            ctx.accounts.offer.maturity_ts > now,
            ErrorCode::OfferExpired
        );
        let amount = ctx.accounts.offer.amount;
        let decimals = ctx.accounts.tkrw_mint.decimals;

        // Lock the lot token and pay the loan in this one instruction.
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.borrower_lot_ata.to_account_info(),
                    mint: ctx.accounts.lot_mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.borrower.to_account_info(),
                },
            ),
            1,
            0,
        )?;

        let lot_key = ctx.accounts.lot.key();
        let bump_seed = [ctx.accounts.offer.bump];
        let signer_seeds: &[&[u8]] = &[b"offer", lot_key.as_ref(), bump_seed.as_ref()];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.escrow.to_account_info(),
                    mint: ctx.accounts.tkrw_mint.to_account_info(),
                    to: ctx.accounts.borrower_tkrw.to_account_info(),
                    authority: ctx.accounts.offer.to_account_info(),
                },
                &[signer_seeds],
            ),
            amount,
            decimals,
        )?;

        ctx.accounts.lot.status = LotStatus::Locked;
        ctx.accounts.offer.status = OfferStatus::Accepted;
        ctx.accounts.offer.accepted_ts = now;
        Ok(())
    }

    pub fn repay(ctx: Context<Repay>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let days = elapsed_days(now, ctx.accounts.offer.accepted_ts);
        let interest = interest_due(
            ctx.accounts.offer.amount,
            ctx.accounts.offer.rate_bps,
            days,
        )?;
        let total = ctx
            .accounts
            .offer
            .amount
            .checked_add(interest)
            .ok_or(ErrorCode::MathOverflow)?;
        let decimals = ctx.accounts.tkrw_mint.decimals;

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.borrower_tkrw.to_account_info(),
                    mint: ctx.accounts.tkrw_mint.to_account_info(),
                    to: ctx.accounts.bank_tkrw.to_account_info(),
                    authority: ctx.accounts.borrower.to_account_info(),
                },
            ),
            total,
            decimals,
        )?;

        // Lot PDA returns the collateral. Demo allows repay before or after maturity.
        let warehouse_hash = sha256_bytes(&ctx.accounts.lot.warehouse_id);
        let receipt_hash = sha256_bytes(&ctx.accounts.lot.receipt_no);
        let bump_seed = [ctx.accounts.lot.bump];
        let signer_seeds: &[&[u8]] = &[
            b"lot",
            warehouse_hash.as_ref(),
            receipt_hash.as_ref(),
            bump_seed.as_ref(),
        ];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.lot_mint.to_account_info(),
                    to: ctx.accounts.borrower_lot_ata.to_account_info(),
                    authority: ctx.accounts.lot.to_account_info(),
                },
                &[signer_seeds],
            ),
            1,
            0,
        )?;

        ctx.accounts.lot.status = LotStatus::Repaid;
        ctx.accounts.offer.status = OfferStatus::Repaid;
        Ok(())
    }

    pub fn release_lot(ctx: Context<ReleaseLot>) -> Result<()> {
        token_interface::burn(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Burn {
                    mint: ctx.accounts.lot_mint.to_account_info(),
                    from: ctx.accounts.borrower_lot_ata.to_account_info(),
                    authority: ctx.accounts.borrower.to_account_info(),
                },
            ),
            1,
        )?;
        ctx.accounts.lot.status = LotStatus::Released;
        Ok(())
    }
}

// Demo interest: simple, minimum one day, no late-payment handling.
pub fn elapsed_days(now: i64, accepted_ts: i64) -> u64 {
    let elapsed = now.saturating_sub(accepted_ts).max(0) as u64;
    let days = elapsed / 86_400 + u64::from(elapsed % 86_400 != 0);
    days.max(1)
}

pub fn interest_due(amount: u64, rate_bps: u16, days: u64) -> Result<u64> {
    let interest = (amount as u128)
        .checked_mul(rate_bps as u128)
        .ok_or(ErrorCode::MathOverflow)?
        .checked_div(10_000)
        .ok_or(ErrorCode::MathOverflow)?
        .checked_mul(days as u128)
        .ok_or(ErrorCode::MathOverflow)?
        .checked_div(365)
        .ok_or(ErrorCode::MathOverflow)?;
    u64::try_from(interest).map_err(|_| error!(ErrorCode::MathOverflow))
}

fn check_len(value: &str) -> Result<()> {
    require!(value.len() <= 64, ErrorCode::StringTooLong);
    Ok(())
}

#[derive(Accounts)]
#[instruction(warehouse_id: String, receipt_no: String)]
pub struct IssueLot<'info> {
    #[account(mut)]
    pub inspector: Signer<'info>,
    /// CHECK: borrower does not sign. The demo records who receives the lot token.
    pub borrower: UncheckedAccount<'info>,
    // Same warehouse_id + receipt_no => same PDA, so init fails and blocks a second issue.
    #[account(
        init,
        payer = inspector,
        space = 8 + Lot::INIT_SPACE,
        seeds = [
            b"lot" as &[u8],
            &sha256_bytes(&warehouse_id) as &[u8],
            &sha256_bytes(&receipt_no) as &[u8]
        ],
        bump
    )]
    pub lot: Account<'info, Lot>,
    #[account(
        init,
        payer = inspector,
        seeds = [b"lot_mint", lot.key().as_ref()],
        bump,
        mint::decimals = 0,
        mint::authority = lot,
        mint::token_program = token_program
    )]
    pub lot_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = inspector,
        associated_token::mint = lot_mint,
        associated_token::authority = borrower,
        associated_token::token_program = token_program
    )]
    pub borrower_ata: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateOffer<'info> {
    #[account(mut)]
    pub bank: Signer<'info>,
    #[account(constraint = lot.status == LotStatus::Issued @ ErrorCode::LotNotIssued)]
    pub lot: Account<'info, Lot>,
    pub tkrw_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = tkrw_mint,
        associated_token::authority = bank,
        associated_token::token_program = token_program
    )]
    pub bank_tkrw: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init,
        payer = bank,
        space = 8 + Offer::INIT_SPACE,
        seeds = [b"offer", lot.key().as_ref()],
        bump
    )]
    pub offer: Account<'info, Offer>,
    #[account(
        init,
        payer = bank,
        associated_token::mint = tkrw_mint,
        associated_token::authority = offer,
        associated_token::token_program = token_program
    )]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptOffer<'info> {
    #[account(mut)]
    pub borrower: Signer<'info>,
    #[account(
        mut,
        has_one = borrower @ ErrorCode::NotBorrower,
        constraint = lot.status == LotStatus::Issued @ ErrorCode::LotNotIssued,
        constraint = lot.mint == lot_mint.key() @ ErrorCode::MintMismatch
    )]
    pub lot: Account<'info, Lot>,
    #[account(
        mut,
        seeds = [b"offer", lot.key().as_ref()],
        bump = offer.bump,
        constraint = offer.status == OfferStatus::Open @ ErrorCode::OfferNotOpen,
        constraint = offer.lot == lot.key() @ ErrorCode::OfferLotMismatch,
        constraint = offer.tkrw_mint == tkrw_mint.key() @ ErrorCode::MintMismatch
    )]
    pub offer: Account<'info, Offer>,
    pub lot_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = lot_mint,
        associated_token::authority = borrower,
        associated_token::token_program = token_program
    )]
    pub borrower_lot_ata: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        init,
        payer = borrower,
        associated_token::mint = lot_mint,
        associated_token::authority = lot,
        associated_token::token_program = token_program
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub tkrw_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = tkrw_mint,
        associated_token::authority = offer,
        associated_token::token_program = token_program
    )]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        associated_token::mint = tkrw_mint,
        associated_token::authority = borrower,
        associated_token::token_program = token_program
    )]
    pub borrower_tkrw: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Repay<'info> {
    #[account(mut)]
    pub borrower: Signer<'info>,
    #[account(
        mut,
        has_one = borrower @ ErrorCode::NotBorrower,
        constraint = lot.status == LotStatus::Locked @ ErrorCode::LotNotLocked,
        constraint = lot.mint == lot_mint.key() @ ErrorCode::MintMismatch
    )]
    pub lot: Account<'info, Lot>,
    #[account(
        mut,
        seeds = [b"offer", lot.key().as_ref()],
        bump = offer.bump,
        constraint = offer.status == OfferStatus::Accepted @ ErrorCode::OfferNotAccepted,
        constraint = offer.lot == lot.key() @ ErrorCode::OfferLotMismatch,
        constraint = offer.tkrw_mint == tkrw_mint.key() @ ErrorCode::MintMismatch
    )]
    pub offer: Account<'info, Offer>,
    pub lot_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = lot_mint,
        associated_token::authority = lot,
        associated_token::token_program = token_program
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        associated_token::mint = lot_mint,
        associated_token::authority = borrower,
        associated_token::token_program = token_program
    )]
    pub borrower_lot_ata: Box<InterfaceAccount<'info, TokenAccount>>,
    pub tkrw_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = tkrw_mint,
        associated_token::authority = borrower,
        associated_token::token_program = token_program
    )]
    pub borrower_tkrw: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        constraint = bank_tkrw.owner == offer.bank @ ErrorCode::NotBank,
        constraint = bank_tkrw.mint == tkrw_mint.key() @ ErrorCode::MintMismatch
    )]
    pub bank_tkrw: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct ReleaseLot<'info> {
    pub borrower: Signer<'info>,
    #[account(
        mut,
        has_one = borrower @ ErrorCode::NotBorrower,
        constraint = lot.status == LotStatus::Repaid @ ErrorCode::LotNotRepaid,
        constraint = lot.mint == lot_mint.key() @ ErrorCode::MintMismatch
    )]
    pub lot: Account<'info, Lot>,
    #[account(mut)]
    pub lot_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = lot_mint,
        associated_token::authority = borrower,
        associated_token::token_program = token_program
    )]
    pub borrower_lot_ata: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[account]
#[derive(InitSpace)]
pub struct Lot {
    #[max_len(64)]
    pub warehouse_id: String,
    #[max_len(64)]
    pub receipt_no: String,
    #[max_len(64)]
    pub bl_number: Option<String>,
    #[max_len(64)]
    pub item: String,
    pub weight_kg: u64,
    pub intake_date: i64,
    pub doc_hash: [u8; 32],
    pub inspector: Pubkey,
    pub borrower: Pubkey,
    pub mint: Pubkey,
    pub status: LotStatus,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum LotStatus {
    Issued,
    Locked,
    Repaid,
    Released,
}

#[account]
#[derive(InitSpace)]
pub struct Offer {
    pub lot: Pubkey,
    pub bank: Pubkey,
    pub borrower: Pubkey,
    pub tkrw_mint: Pubkey,
    pub amount: u64,
    pub rate_bps: u16,
    pub maturity_ts: i64,
    pub accepted_ts: i64,
    pub status: OfferStatus,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum OfferStatus {
    Open,
    Accepted,
    Repaid,
}

#[error_code]
pub enum ErrorCode {
    #[msg("String field exceeds 64 bytes")]
    StringTooLong,
    #[msg("Weight must be greater than zero")]
    InvalidWeight,
    #[msg("Amount must be greater than zero")]
    InvalidAmount,
    #[msg("Rate must be at most 10000 bps")]
    InvalidRate,
    #[msg("Maturity must be in the future")]
    MaturityNotFuture,
    #[msg("Offer is past maturity")]
    OfferExpired,
    #[msg("Lot status does not allow this action")]
    LotNotIssued,
    #[msg("Offer is not open")]
    OfferNotOpen,
    #[msg("Offer is for a different lot")]
    OfferLotMismatch,
    #[msg("Signer is not the lot borrower")]
    NotBorrower,
    #[msg("Mint does not match the account")]
    MintMismatch,
    #[msg("Interest math overflowed")]
    MathOverflow,
    #[msg("Lot is not locked")]
    LotNotLocked,
    #[msg("Lot is not repaid")]
    LotNotRepaid,
    #[msg("Offer is not accepted")]
    OfferNotAccepted,
    #[msg("Token account is not owned by the bank")]
    NotBank,
}

#[cfg(test)]
mod interest_tests {
    use super::*;

    #[test]
    fn interest_for_thirty_days() {
        // 10_000_000_000 is raw tKRW at 6 decimals (10,000.000000), not 10,000 KRW.
        // 10_000_000_000 * 500 / 10_000 * 30 / 365 = 41_095_890
        let interest = interest_due(10_000_000_000, 500, 30).unwrap();
        assert_eq!(interest, 41_095_890);
    }
}
