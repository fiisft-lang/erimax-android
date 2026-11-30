-- Permite que qualquer técnico autorizado na equipe de uma preventiva
-- assuma a O.S. aberta. O técnico que assume passa a ser o campo tecnico,
-- mas a lista tecnicos_participantes permanece intacta para a conclusão.
drop policy if exists "os_preventiva_responsavel_assumir" on public.os;

create policy "os_preventiva_responsavel_assumir"
on public.os
for update
to authenticated
using (
  meu_perfil() = 'tecnico'
  and tipo = 'Preventiva'
  and status = 'Aberta'
  and coalesce(tecnicos_participantes, '[]'::jsonb) @>
    jsonb_build_array((
      select p.nome
      from public.perfis p
      where p.id = (select auth.uid())
    ))
)
with check (
  meu_perfil() = 'tecnico'
  and tipo = 'Preventiva'
  and status = 'Em Atendimento'
  and tecnico = (
    select p.nome
    from public.perfis p
    where p.id = (select auth.uid())
  )
  and coalesce(tecnicos_participantes, '[]'::jsonb) @>
    jsonb_build_array((
      select p.nome
      from public.perfis p
      where p.id = (select auth.uid())
    ))
);
