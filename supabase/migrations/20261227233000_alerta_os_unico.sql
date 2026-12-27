begin;

alter table public.os
  add column if not exists aberto_por_id uuid;

create index if not exists os_aberto_por_id_idx
  on public.os (aberto_por_id)
  where aberto_por_id is not null;

create or replace function public.erimax_definir_aberto_por_id()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if (select auth.uid()) is not null then
    new.aberto_por_id := (select auth.uid());
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_erimax_definir_aberto_por_id on public.os;
create trigger trg_erimax_definir_aberto_por_id
before insert on public.os
for each row
execute function public.erimax_definir_aberto_por_id();

create table if not exists public.alerta_os_usuarios (
  user_id uuid not null,
  chave text not null,
  os_id bigint,
  estado text not null check (estado in ('exibindo', 'silenciado', 'resolvido')),
  contexto text,
  atualizado_em timestamptz not null default now(),
  primary key (user_id, chave)
);

create index if not exists alerta_os_usuarios_atualizado_idx
  on public.alerta_os_usuarios (atualizado_em desc);

create index if not exists alerta_os_usuarios_os_idx
  on public.alerta_os_usuarios (os_id, atualizado_em desc)
  where os_id is not null;

alter table public.alerta_os_usuarios enable row level security;

drop policy if exists alerta_os_usuarios_select_proprio on public.alerta_os_usuarios;
create policy alerta_os_usuarios_select_proprio
on public.alerta_os_usuarios
for select
to authenticated
using (user_id = (select auth.uid()));

drop policy if exists alerta_os_usuarios_insert_proprio on public.alerta_os_usuarios;
create policy alerta_os_usuarios_insert_proprio
on public.alerta_os_usuarios
for insert
to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists alerta_os_usuarios_update_proprio on public.alerta_os_usuarios;
create policy alerta_os_usuarios_update_proprio
on public.alerta_os_usuarios
for update
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists alerta_os_usuarios_delete_proprio on public.alerta_os_usuarios;
create policy alerta_os_usuarios_delete_proprio
on public.alerta_os_usuarios
for delete
to authenticated
using (user_id = (select auth.uid()));

do $do$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'alerta_os_usuarios'
  ) then
    alter publication supabase_realtime add table public.alerta_os_usuarios;
  end if;
end;
$do$;

commit;
