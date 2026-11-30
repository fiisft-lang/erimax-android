-- Ao salvar o andamento parcial de uma preventiva em atendimento,
-- devolve a O.S. à fila aberta e libera o técnico, preservando as baixas
-- individuais das máquinas. O trigger de status do técnico recalcula
-- ONLINE/OFFLINE ou EM SERVIÇO caso ele tenha outra O.S. ativa.
create or replace function public.erimax_salvar_progresso_preventiva(
  p_os_id bigint,
  p_maquinas_execucao jsonb
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid;
  v_nome text;
  v_perfil text;
  v_os public.os%rowtype;
  v_item jsonb;
  v_original jsonb;
  v_ordem bigint;
begin
  v_uid := (select auth.uid());
  if v_uid is null then
    raise exception 'Sessão não autenticada.';
  end if;

  select p.nome, p.perfil
    into v_nome, v_perfil
  from public.perfis p
  where p.id = v_uid;

  if v_perfil is distinct from 'tecnico' and v_uid not in (
    'e978d5b1-9382-41de-be43-549a4e1e081e'::uuid,
    'c1b96ae1-aa45-4563-83f6-a9cb33aa0a1c'::uuid
  ) then
    raise exception 'Somente integrantes técnicos da equipe podem salvar o andamento.';
  end if;

  select o.* into v_os
  from public.os o
  where o.id = p_os_id
  for update;

  if not found then
    raise exception 'O.S. não encontrada.';
  end if;

  if v_os.tipo is distinct from 'Preventiva'
     or v_os.status not in ('Em Atendimento', 'Pausada') then
    raise exception 'Esta O.S. não aceita atualização de progresso preventivo.';
  end if;

  if jsonb_typeof(p_maquinas_execucao) is distinct from 'array' then
    raise exception 'Lista de máquinas inválida.';
  end if;

  if jsonb_array_length(p_maquinas_execucao) <> jsonb_array_length(coalesce(v_os.maquinas_execucao, '[]'::jsonb)) then
    raise exception 'A lista de máquinas não corresponde à O.S. original.';
  end if;

  for v_item, v_ordem in
    select e.value, e.ordinality
    from jsonb_array_elements(p_maquinas_execucao) with ordinality as e(value, ordinality)
  loop
    v_original := coalesce(v_os.maquinas_execucao, '[]'::jsonb) -> (v_ordem - 1)::integer;

    if (v_item - 'concluida' - 'concluida_em')
       is distinct from (v_original - 'concluida' - 'concluida_em') then
      raise exception 'Não é permitido alterar a identidade ou a ordem das máquinas.';
    end if;

    if jsonb_typeof(v_item -> 'concluida') is distinct from 'boolean' then
      raise exception 'Informe o estado de conclusão de cada máquina.';
    end if;

    if (v_item ->> 'concluida')::boolean
       and nullif(v_item ->> 'concluida_em', '') is null then
      raise exception 'Informe a data da baixa da máquina concluída.';
    end if;

    if not (v_item ->> 'concluida')::boolean
       and nullif(v_item ->> 'concluida_em', '') is not null then
      raise exception 'Máquina pendente não pode manter data de conclusão.';
    end if;
  end loop;

  if not exists (
    select 1
    from jsonb_array_elements(p_maquinas_execucao) as e(value)
    where coalesce((e.value ->> 'concluida')::boolean, false) = false
  ) then
    raise exception 'Todas as máquinas estão concluídas. Finalize a O.S. pelo botão Concluir.';
  end if;

  if v_os.status = 'Em Atendimento' then
    update public.os
    set maquinas_execucao = p_maquinas_execucao,
        status = 'Aberta',
        tecnico = null,
        data_atendimento = null
    where id = p_os_id;
  else
    -- Preserva o comportamento de salvamento quando a ordem já está pausada.
    update public.os
    set maquinas_execucao = p_maquinas_execucao
    where id = p_os_id;
  end if;
end;
$function$;
