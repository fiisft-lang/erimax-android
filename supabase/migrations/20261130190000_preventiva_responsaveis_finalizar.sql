-- Permite que qualquer técnico listado na equipe de uma O.S. preventiva
-- finalize essa ordem, sem transferir o responsável principal.
drop policy if exists "os_preventiva_responsavel_finalizar" on public.os;

create policy "os_preventiva_responsavel_finalizar"
on public.os
for update
to authenticated
using (
  meu_perfil() = 'tecnico'
  and tipo = 'Preventiva'
  and status = 'Em Atendimento'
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
  and status = 'Concluída'
  and coalesce(tecnicos_participantes, '[]'::jsonb) @>
    jsonb_build_array((
      select p.nome
      from public.perfis p
      where p.id = (select auth.uid())
    ))
);
