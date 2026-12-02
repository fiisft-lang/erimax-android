-- Valida o segredo compartilhado do pg_cron sem expor o valor ao código da Edge Function.
create or replace function public.validar_segredo_agendador_preventivas(p_segredo text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select decrypted_secret = p_segredo
      from vault.decrypted_secrets
     where name = 'preventivas_scheduler_secret'
     limit 1
  ), false);
$$;

revoke all on function public.validar_segredo_agendador_preventivas(text) from public, anon, authenticated;
grant execute on function public.validar_segredo_agendador_preventivas(text) to service_role;
