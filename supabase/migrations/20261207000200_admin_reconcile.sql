-- ════════════════════════════════════════════════════════════════════════
-- Staff console · ledger reconciliation
--
-- reconcile_ledger() detects accounts whose wallet no longer matches the sum
-- of its ledger rows. This adds the repair: an owner can append a single
-- `correction` entry per drifted account, which is exactly the kind of write
-- the ledger's design allows — append-only, attributed, auditable — instead
-- of an UPDATE that would hide the discrepancy.
-- ════════════════════════════════════════════════════════════════════════

create or replace function public.admin_reconcile_ledger(p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_drift bigint;
  v_rows jsonb := '[]'::jsonb;
  v_fixed integer := 0;
begin
  if not public.is_admin('owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  for r in
    select p.id, p.username, w.balance, w.locked,
           coalesce((select sum(l.amount) from public.ledger_entries l where l.user_id = p.id), 0) as ledger_sum
    from public.profiles p
    join public.wallets w on w.user_id = p.id
  loop
    v_drift := (r.balance + r.locked) - r.ledger_sum;
    if v_drift <> 0 then
      if p_apply then
        perform public.post_ledger(
          r.id, v_drift, 0, 'correction', 'admin_reconcile', null,
          'reconcile:' || r.id::text || ':' || (extract(epoch from clock_timestamp()) * 1000)::bigint::text,
          jsonb_build_object('before_ledger_sum', r.ledger_sum, 'balance', r.balance, 'locked', r.locked, 'admin', auth.uid())
        );
        insert into public.admin_audit_log (admin_id, action, target_type, target_id, after)
        values (auth.uid(), 'ledger.reconcile', 'profile', r.id::text,
                jsonb_build_object('drift', v_drift, 'ledger_sum', r.ledger_sum, 'balance', r.balance));
        v_fixed := v_fixed + 1;
      end if;
      v_rows := v_rows || jsonb_build_object('username', r.username, 'drift', v_drift, 'ledger_sum', r.ledger_sum,
                                             'balance', r.balance, 'locked', r.locked);
    end if;
  end loop;

  return jsonb_build_object('applied', p_apply, 'drifted', jsonb_array_length(v_rows), 'fixed', v_fixed, 'accounts', v_rows);
end;
$$;

revoke all on function public.admin_reconcile_ledger(boolean) from public;
grant execute on function public.admin_reconcile_ledger(boolean) to authenticated;
