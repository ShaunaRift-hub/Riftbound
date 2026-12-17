-- Esquema para el modo nube (Supabase). Pégalo en SQL Editor → Run.
create extension if not exists pgcrypto;
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null default 'Jugador',
  share_code text not null unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  created_at timestamptz not null default now()
);
create table public.collection (
  user_id uuid not null references public.profiles(id) on delete cascade,
  card_key text not null,
  qty int not null default 0 check (qty >= 0),
  foil_qty int not null default 0 check (foil_qty >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, card_key)
);
create table public.decks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  list text not null default '',
  updated_at timestamptz not null default now()
);
create table public.friendships (
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (viewer_id, owner_id),
  check (viewer_id <> owner_id)
);
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username)
  values (new.id, coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
create function public.add_friend(code text) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  select * into p from public.profiles where share_code = upper(trim(code));
  if p.id is null then raise exception 'Código no encontrado'; end if;
  if p.id = auth.uid() then raise exception 'Ese es tu propio código'; end if;
  insert into public.friendships (viewer_id, owner_id) values (auth.uid(), p.id) on conflict do nothing;
  return p;
end $$;
revoke all on function public.add_friend(text) from public, anon;
grant execute on function public.add_friend(text) to authenticated;
alter table public.profiles enable row level security;
alter table public.collection enable row level security;
alter table public.decks enable row level security;
alter table public.friendships enable row level security;
create function public.can_view(owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select owner = auth.uid()
      or exists (select 1 from public.friendships f where f.viewer_id = auth.uid() and f.owner_id = owner);
$$;
create policy "ver perfiles propios y de amigos" on public.profiles for select using (public.can_view(id));
create policy "editar mi perfil" on public.profiles for update using (id = auth.uid());
create policy "ver colección" on public.collection for select using (public.can_view(user_id));
create policy "editar mi colección" on public.collection for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "ver mazos" on public.decks for select using (public.can_view(user_id));
create policy "editar mis mazos" on public.decks for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "ver mis amistades" on public.friendships for select using (viewer_id = auth.uid() or owner_id = auth.uid());
create policy "quitar amigo" on public.friendships for delete using (viewer_id = auth.uid());
