import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const normalizar = (valor: unknown) => String(valor || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
const familiaAparelho = (ua: unknown) => {
  const texto = String(ua || "").toLowerCase();
  if (texto.includes("android")) return "android";
  if (texto.includes("iphone") || texto.includes("ipad")) return "ios";
  if (texto.includes("windows")) return "windows";
  if (texto.includes("macintosh") || texto.includes("mac os")) return "mac";
  if (texto.includes("linux")) return "linux";
  return "outro";
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "Método não permitido." }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let claimedOsId: number | null = null;
  let claimTime: string | null = null;

  try {
    const auth = req.headers.get("Authorization") || "";
    const jwt = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!jwt) return json({ erro: "Não autenticado." }, 401);

    // A plataforma já validou a assinatura deste JWT (verify_jwt=true).
    // Lemos apenas as claims autenticadas para evitar uma segunda validação remota.
    let claims: { sub?: string; role?: string };
    try {
      const part = jwt.split(".")[1];
      if (!part) throw new Error("JWT sem payload");
      const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
      claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    } catch {
      return json({ erro: "Sessão inválida." }, 401);
    }
    if (claims.role !== "authenticated" || typeof claims.sub !== "string" || !claims.sub) {
      return json({ erro: "Sessão inválida." }, 401);
    }
    const user = { id: claims.sub };

    const { data: profile, error: profileError } = await admin.from("perfis")
      .select("nome,perfil").eq("id", user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || !["gestor", "tecnico", "operador"].includes(profile.perfil)) {
      return json({ erro: "Perfil sem permissão para notificações." }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");

    if (action === "public_key") {
      const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
      if (!publicKey) return json({ erro: "Chave pública de notificações ainda não configurada." }, 503);
      return json({ public_key: publicKey });
    }

    if (action === "subscribe") {
      if (!["gestor", "tecnico"].includes(profile.perfil)) return json({ erro: "Somente manutenção pode ativar os avisos." }, 403);
      const sub = body.subscription;
      if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return json({ erro: "Assinatura inválida." }, 400);
      const { error } = await admin.from("web_push_subscriptions").upsert({
        user_id: user.id,
        endpoint: sub.endpoint,
        subscription: sub,
        user_agent: String(req.headers.get("user-agent") || "").slice(0, 500),
        updated_at: new Date().toISOString(),
      }, { onConflict: "endpoint" });
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "unsubscribe") {
      const endpoint = String(body.endpoint || "");
      if (!endpoint) return json({ erro: "Endpoint ausente." }, 400);
      const { error } = await admin.from("web_push_subscriptions").delete()
        .eq("user_id", user.id).eq("endpoint", endpoint);
      if (error) throw error;
      return json({ ok: true });
    }

    if (action !== "notify_os") return json({ erro: "Ação inválida." }, 400);
    const osId = Number(body.os_id);
    if (!Number.isSafeInteger(osId) || osId <= 0) return json({ erro: "Informe uma O.S. válida." }, 400);

    const { data: os, error: osError } = await admin.from("os")
      .select("id,numero_mes,setor,maquina,prioridade,descricao,status,tecnico,aberto_por,aberto_por_id,situacao_equipamento,created_at,web_notificado_em")
      .eq("id", osId).maybeSingle();
    if (osError) throw osError;
    if (!os) return json({ erro: "O.S. não encontrada." }, 404);
    if (os.web_notificado_em) return json({ ok: true, ja_enviado: true });
    if (os.status !== "Aberta" || String(os.tecnico || "").trim() || !os.created_at || Date.now() - new Date(os.created_at).getTime() > 5 * 60 * 1000) {
      return json({ erro: "O.S. fora da janela de envio." }, 400);
    }

    const { data: profiles, error: profilesError } = await admin.from("perfis")
      .select("id,nome,perfil").in("perfil", ["tecnico", "gestor"]);
    if (profilesError) throw profilesError;
    const { data: statuses, error: statusesError } = await admin.from("status_tecnicos")
      .select("user_id,status,turno_inicio").in("status", ["ONLINE", "EM SERVIÇO"]).eq("turno_ativo", true);
    if (statusesError) throw statusesError;
    // Regra do Fii: só recebe quem já estava de expediente quando a O.S. foi criada.
    const criadaEm = new Date(os.created_at).getTime();
    const online = new Set((statuses || []).filter((s: { turno_inicio?: string }) => s.turno_inicio && new Date(s.turno_inicio).getTime() <= criadaEm).map((s: { user_id: string }) => s.user_id));
    const abertoPorNome = normalizar(os.aberto_por);
    const chamadorEhQuemAbriu = !os.aberto_por_id && (!abertoPorNome || abertoPorNome === normalizar(profile.nome));
    let recipientIds = (profiles || [])
      .filter((p: { id: string; nome?: string; perfil: string }) => online.has(p.id))
      .filter((p: { id: string; nome?: string }) => p.id !== os.aberto_por_id)
      .filter((p: { id: string; nome?: string }) => !abertoPorNome || normalizar(p.nome) !== abertoPorNome)
      .filter((p: { id: string }) => !(chamadorEhQuemAbriu && p.id === user.id))
      .map((p: { id: string }) => p.id);
    if (recipientIds.length) {
      const { data: estados, error: estadosError } = await admin.from("alerta_os_usuarios")
        .select("user_id").eq("chave", String(os.id)).in("user_id", recipientIds)
        .in("estado", ["silenciado", "resolvido"]);
      if (!estadosError && estados?.length) {
        const jaTratados = new Set(estados.map((e: { user_id: string }) => e.user_id));
        recipientIds = recipientIds.filter((id: string) => !jaTratados.has(id));
      }
    }
    if (!recipientIds.length) return json({ ok: true, enviados: 0, aviso: "Nenhum usuário ONLINE." });

    const { data: subscriptions, error: subError } = await admin.from("web_push_subscriptions")
      .select("id,user_id,endpoint,subscription,user_agent,updated_at").in("user_id", recipientIds).order("updated_at", { ascending: false });
    if (subError) throw subError;
    if (!subscriptions?.length) return json({ ok: true, enviados: 0, aviso: "Nenhum navegador registrado." });
    // Um aviso por usuário e família de aparelho: assinatura antiga do mesmo
    // celular (ex.: Chrome atualizado) não gera uma segunda notificação.
    const assinaturasUnicas: typeof subscriptions = [];
    const familiasVistas = new Set<string>();
    for (const item of subscriptions) {
      const chaveFamilia = String(item.user_id) + "|" + familiaAparelho(item.user_agent);
      if (familiasVistas.has(chaveFamilia)) continue;
      familiasVistas.add(chaveFamilia);
      assinaturasUnicas.push(item);
    }

    const publicKey = Deno.env.get("VAPID_PUBLIC_KEY") || "";
    const privateKey = Deno.env.get("VAPID_PRIVATE_KEY") || "";
    const subject = Deno.env.get("VAPID_SUBJECT") || "";
    if (!publicKey || !privateKey || !subject) return json({ erro: "Chaves VAPID ainda não configuradas." }, 503);
    webpush.setVapidDetails(subject, publicKey, privateKey);

    claimTime = new Date().toISOString();
    const { data: claim, error: claimError } = await admin.from("os")
      .update({ web_notificado_em: claimTime }).eq("id", osId).is("web_notificado_em", null).select("id").maybeSingle();
    if (claimError) throw claimError;
    if (!claim) return json({ ok: true, ja_enviado: true });
    claimedOsId = osId;

    const numero = String(os.id);
    const payload = JSON.stringify({
      title: "🚨 Nova O.S. aberta",
      body: "O.S. #" + numero + " • " + (os.setor || "Setor não informado") + " • " + (os.maquina || "Máquina não informada"),
      os_id: String(os.id),
      numero,
      numero_mes: os.numero_mes ? String(os.numero_mes) : "",
      prioridade: String(os.prioridade || "Média"),
      situacao_equipamento: String(os.situacao_equipamento || ""),
      aberto_por: String(os.aberto_por || ""),
      criado_em: String(os.created_at || ""),
      url: "/index.html?os=" + encodeURIComponent(String(os.id)),
      tag: "erimax-os-" + String(os.id),
    });
    // Última conferência antes de enviar: exige expediente ativo.
    const { data: liveStatuses, error: liveStatusError } = await admin.from('status_tecnicos')
      .select('user_id,status,turno_inicio').in('user_id', recipientIds).in('status', ['ONLINE', 'EM SERVIÇO']).eq('turno_ativo', true);
    if (liveStatusError) throw liveStatusError;
    let liveIds = new Set((liveStatuses || []).filter((s: { turno_inicio?: string }) => s.turno_inicio && new Date(s.turno_inicio).getTime() <= criadaEm).map((s: { user_id: string }) => s.user_id));
    if (liveIds.size) {
      const [{ data: osAtual }, { data: estadosAtuais }] = await Promise.all([
        admin.from("os").select("status,tecnico").eq("id", osId).maybeSingle(),
        admin.from("alerta_os_usuarios").select("user_id").eq("chave", String(os.id))
          .in("user_id", [...liveIds]).in("estado", ["silenciado", "resolvido"]),
      ]);
      if (!osAtual || osAtual.status !== "Aberta" || String(osAtual.tecnico || "").trim()) liveIds = new Set();
      else if (estadosAtuais?.length) {
        for (const estado of estadosAtuais) liveIds.delete(estado.user_id);
      }
    }
    const liveSubscriptions = assinaturasUnicas.filter((item: { user_id: string }) => liveIds.has(item.user_id));
    if (!liveSubscriptions.length) {
      await admin.from('os').update({ web_notificado_em: null }).eq('id', osId).eq('web_notificado_em', claimTime);
      claimedOsId = null;
      claimTime = null;
      return json({ ok: true, enviados: 0, aviso: 'Nenhum usuário continua com expediente ativo.' });
    }

    let enviados = 0;
    const invalid: string[] = [];
    await Promise.all(liveSubscriptions.map(async (item: { endpoint: string; subscription: unknown }) => {
      try {
        await webpush.sendNotification(item.subscription as any, payload, { TTL: 15, urgency: "high" });
        enviados++;
      } catch (error) {
        const statusCode = Number((error as { statusCode?: number })?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) invalid.push(item.endpoint);
        const providerBody = String((error as { body?: unknown })?.body || "").slice(0, 500);
        console.error("Falha em Web Push:", JSON.stringify({ status: statusCode || "erro", provider: providerBody || "sem detalhe" }));
      }
    }));
    if (invalid.length) await admin.from("web_push_subscriptions").delete().in("endpoint", invalid);
    if (!enviados) {
      await admin.from("os").update({ web_notificado_em: null }).eq("id", osId).eq("web_notificado_em", claimTime);
      claimedOsId = null;
      claimTime = null;
      return json({ ok: true, enviados: 0, aviso: "Nenhum navegador aceitou a notificação." });
    }
    return json({ ok: true, enviados });
  } catch (error) {
    if (claimedOsId !== null && claimTime !== null) {
      await admin.from("os").update({ web_notificado_em: null }).eq("id", claimedOsId).eq("web_notificado_em", claimTime);
    }
    console.error("Erro em webpush:", error);
    return json({ erro: "Falha ao processar Web Push." }, 500);
  }
});