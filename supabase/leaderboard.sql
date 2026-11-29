-- MapRinger's daily leaderboard: today's three-ring totals, ranked, among your friends or
-- among everyone. Safe to re-run.
--
-- Apply after schema.sql and friends.sql:
--   PG_DIR=... node scripts/apply_schema.mjs supabase/leaderboard.sql
--
-- What the board shows (enforced here, not in the browser):
--  - Only today (the caller's local day number, within one of UTC's), and only once the
--    caller has finished all three of today's rings themselves (no spoilers).
--  - Only players who've finished all three of today's rings.
--  - Each player's nickname, total points, the three rings' emoji and the day's map. Never
--    where they put their rings, and never their friend code.
--  - 'friends': you and your accepted friends (friends see your scores anyway).
--    'global': everyone, except players who've switched off "Show me on the global
--    leaderboard" (mapringer_settings.hide_board). You always see yourself.
--  - The top 50, plus your own row if you're further down.
--
-- Scores are worked out in the browser (schema.sql), so they can be faked. Each ring's
-- points are capped at that ring's maximum (80 / 100 / 150, puzzle.ts STAGES) so a forged
-- row can't top the board by more than a perfect day.

-- ---------- off the global board (your own setting) ----------
alter table public.mapringer_settings add column if not exists hide_board boolean not null default false;
grant insert (hide_board) on public.mapringer_settings to authenticated;
grant update (hide_board) on public.mapringer_settings to authenticated;

-- the board reads one day's rings for everyone
create index if not exists mapringer_rings_day on public.mapringer_rings (day);

-- ---------- the board ----------
-- { status: 'locked' } until you've finished today's three rings, then
-- { status: 'ok', total, rows: [{ rank, name, points, emojis, map, me }] } in board order
-- (points high to low; on equal points, whoever finished first; equal points share a rank).
create or replace function public.mapringer_board(today integer, scope text) returns json
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); utc integer := public.mapringer_utc_day(); board json;
begin
  if me is null then raise exception 'not signed in'; end if;
  if scope is null or scope not in ('friends', 'global') then raise exception 'bad scope'; end if;
  if today < utc - 1 or today > utc + 1 then raise exception 'not today'; end if;
  if (select count(*) from public.mapringer_rings where user_id = me and day = today) < 3 then
    return json_build_object('status', 'locked');
  end if;

  with players as (
    select r.user_id,
      sum(least(greatest(r.points, 0), case r.stage when 0 then 80 when 1 then 100 else 150 end)) as points,
      string_agg(coalesce(r.result->>'emoji', ''), '' order by r.stage) as emojis,
      max(r.map) as map,
      max(r.created_at) as finished
    from public.mapringer_rings r
    where r.day = today
    group by r.user_id
    having count(*) = 3
  ), shown as (
    select p.* from players p
    where p.user_id = me
      or (scope = 'friends' and public.gamerabbit_is_friend(me, p.user_id))
      or (scope = 'global' and not coalesce((select s.hide_board from public.mapringer_settings s where s.user_id = p.user_id), false))
  ), ranked as (
    select s.*,
      rank() over (order by s.points desc) as rank,
      row_number() over (order by s.points desc, s.finished, s.user_id) as pos
    from shown s
  )
  select json_build_object(
    'status', 'ok',
    'total', (select count(*) from ranked),
    'rows', coalesce((
      select json_agg(json_build_object(
        'rank', k.rank, 'name', coalesce(pr.name, ''), 'points', k.points,
        'emojis', k.emojis, 'map', k.map, 'me', k.user_id = me
      ) order by k.pos)
      from ranked k left join public.gamerabbit_profiles pr on pr.user_id = k.user_id
      where k.pos <= 50 or k.user_id = me
    ), '[]'::json)
  ) into board;
  return board;
end $$;

revoke execute on function public.mapringer_board(integer, text) from public, anon;
grant execute on function public.mapringer_board(integer, text) to authenticated;
