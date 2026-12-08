-- Real market marks for the trading floor.
--
-- The keeper route now posts live exchange prints instead of a synthetic walk.
-- A large gap between a seeded mark and the real price would liquidate every
-- open position in a single tick, so `arena_market_reprice` settles whatever is
-- open at the last mark the desk showed the user, then moves the market onto
-- the real price. Everything after that arrives through `arena_oracle_tick`,
-- exactly as before — candles fold, stops and liquidations sweep per tick.

create or replace function public.arena_market_reprice(p_market uuid, p_price numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.markets;
  pos public.perp_positions;
  v_closed integer := 0;
begin
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price' using errcode = '22023';
  end if;

  select * into m from public.markets where id = p_market for update;
  if not found then raise exception 'market_not_found' using errcode = 'P0002'; end if;

  for pos in select * from public.perp_positions where market_id = p_market and state = 'open' loop
    perform public.arena_settle_perp(pos.id, m.price, 'closed');
    v_closed := v_closed + 1;
  end loop;

  update public.markets
     set prev_price = m.price, price = p_price, updated_at = now()
   where id = p_market;

  return jsonb_build_object('price', p_price, 'prev_price', m.price, 'closed', v_closed);
end;
$$;

revoke all on function public.arena_market_reprice(uuid, numeric) from public, anon, authenticated;
grant execute on function public.arena_market_reprice(uuid, numeric) to service_role;
