CREATE TYPE "public"."lottery_entry_status" AS ENUM('submitted', 'withdrawn', 'won', 'lost', 'claimed', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."lottery_status" AS ENUM('scheduled', 'open', 'claim_window', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."package_status" AS ENUM('draft', 'on_sale', 'closed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."resale_listing_status" AS ENUM('listed', 'held', 'sold', 'withdrawn', 'expired', 'cancelled_by_system');--> statement-breakpoint
CREATE TYPE "public"."ticket_transfer_status" AS ENUM('pending', 'accepted', 'recalled', 'declined', 'expired', 'returned', 'cancelled_by_system');--> statement-breakpoint
CREATE TYPE "public"."waitlist_status" AS ENUM('waiting', 'offered', 'claimed', 'expired', 'cancelled', 'skipped_limit');--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'transfer_invite_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'transfer_accepted_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'transfer_recalled_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'transfer_returned_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'transfer_cancelled_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'advance_waitlist';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'waitlist_offer_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'waitlist_skipped_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'waitlist_cancelled_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'ballot_won_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'ballot_lost_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'ballot_expired_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'resale_sold_mail';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'dispatch_race_alerts';--> statement-breakpoint
ALTER TYPE "public"."outbox_kind" ADD VALUE 'race_alert_mail';--> statement-breakpoint
ALTER TYPE "public"."refund_reason" ADD VALUE 'resale';--> statement-breakpoint
ALTER TYPE "public"."seat_claim_state" ADD VALUE 'waitlist_held';