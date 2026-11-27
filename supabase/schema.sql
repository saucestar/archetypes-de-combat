-- Progression du jeu de cartes : une ligne par joueur connecté avec Discord.
-- À coller dans Supabase → SQL Editor → New query → Run.

create table if not exists public.card_progress (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  state      jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.card_progress enable row level security;

-- Chaque joueur ne peut lire et écrire que sa propre ligne.
drop policy if exists "lecture de sa progression" on public.card_progress;
create policy "lecture de sa progression" on public.card_progress
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "création de sa progression" on public.card_progress;
create policy "création de sa progression" on public.card_progress
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "mise à jour de sa progression" on public.card_progress;
create policy "mise à jour de sa progression" on public.card_progress
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Garde-fou : une sauvegarde ne doit pas dépasser 64 Ko.
alter table public.card_progress drop constraint if exists card_progress_state_size;
alter table public.card_progress add constraint card_progress_state_size
  check (pg_column_size(state) < 65536);
