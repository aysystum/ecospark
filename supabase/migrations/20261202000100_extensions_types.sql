-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 0100 · extensions and enumerated types
-- Spec §5. Supabase installs extensions into the `extensions` schema; every
-- function in later migrations runs with search_path = '' and qualifies
-- extension objects explicitly (extensions.digest, extensions.citext, …).
-- ════════════════════════════════════════════════════════════════════════

create schema if not exists extensions;
create extension if not exists citext   with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- §5.2 — extends v1's TRANSACTION_REASONS. Sinks the spec lists in §7.2 get
-- their own reasons so the economy report can attribute every burn.
create type public.ledger_reason as enum (
  -- faucets (§7.1)
  'task_verified', 'task_bonus', 'daily_bonus', 'streak_bonus', 'streak_milestone',
  'referral_bonus', 'referral_milestone', 'learn_completed', 'quiz_perfect',
  'achievement', 'season_pass', 'leaderboard_prize', 'guild_payout', 'event_reward',
  'welcome_grant',
  -- sinks (§7.2)
  'case_purchase', 'reward_purchase', 'marketplace_buy', 'marketplace_sell', 'craft_cost',
  'streak_freeze', 'task_reroll', 'username_change', 'guild_creation', 'season_pass_purchase',
  -- arena (§20)
  'bet_stake', 'bet_payout', 'bet_refund',
  'perp_margin', 'perp_pnl', 'perp_fee', 'perp_funding', 'perp_liquidation',
  'market_stake', 'market_payout', 'market_refund',
  'pool_contribution', 'pool_payout',
  -- operations
  'admin_grant', 'admin_revoke', 'migration_baseline', 'correction'
);

create type public.task_category as enum ('energy', 'water', 'waste', 'transport', 'food', 'nature', 'community', 'learning');
create type public.proof_type    as enum ('none', 'photo', 'checkbox', 'quiz', 'geo', 'timer', 'receipt');
create type public.task_state    as enum ('active', 'submitted', 'verified', 'rejected', 'expired', 'skipped');
create type public.rarity        as enum ('common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic');
create type public.reward_type   as enum (
  'frame', 'banner', 'theme', 'title', 'nameplate', 'companion', 'companion_skin',
  'emote', 'globe_skin', 'card_back', 'loot_box'
);
