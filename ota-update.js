// Atualização remota limitada ao canal nativo compatível do EriMax.
(function(){
  const RAW_BASE = 'https://raw.githubusercontent.com/fiisft-lang/erimax-android/';
  const API_MANIFEST_BASE = 'https://api.github.com/repos/fiisft-lang/erimax-android/contents/ota/manifest.json?ref=';
  const PENDING_KEY = 'erimax_ota_pending_bundle';
  const PLUGIN = () => window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LiveUpdate;
  const isAndroid = () => !!(window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'android');
  let readyPromise = null;
  let checking = false;

  function storageGet(key){
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function storageSet(key,value){
    try { localStorage.setItem(key,value); } catch (_) {}
  }
  function storageRemove(key){
    try { localStorage.removeItem(key); } catch (_) {}
  }

  function validateManifest(manifest, branch, channel){
    if(!manifest || typeof manifest.bundleId !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(manifest.bundleId)) throw new Error('Identificador do pacote de atualização inválido.');
    if(typeof manifest.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(manifest.checksum)) throw new Error('Verificação de integridade do pacote inválida.');
    if(manifest.channel && manifest.channel !== channel) throw new Error('Canal do pacote de atualização inválido.');
    let bundleUrl;
    try { bundleUrl = new URL(manifest.url); } catch (_) { throw new Error('Endereço do pacote de atualização inválido.'); }
    const allowedPath = '/fiisft-lang/erimax-android/' + branch + '/ota/';
    if(bundleUrl.origin !== 'https://raw.githubusercontent.com' || !bundleUrl.pathname.startsWith(allowedPath)) throw new Error('Endereço do pacote não corresponde ao canal '+channel+'.');
    return bundleUrl;
  }

  async function fetchManifestFrom(url, options, branch, channel){
    let controller = null;
    let timeout = null;
    const requestOptions = Object.assign({}, options || {});
    if(typeof AbortController === 'function'){
      controller = new AbortController();
      requestOptions.signal = controller.signal;
      timeout = setTimeout(()=>controller.abort(), 4000);
    }
    try{
      const response = await fetch(url, requestOptions);
      if(!response.ok) throw new Error('Manifesto de atualização indisponível (' + response.status + '). Canal detectado: ' + channel + '.');
      const manifest = await response.json();
      const bundleUrl = validateManifest(manifest, branch, channel);
      return {manifest, bundleUrl};
    }finally{
      if(timeout) clearTimeout(timeout);
    }
  }

  async function fetchManifest(branch, channel){
    // A API de conteúdos enxerga o manifesto recém-publicado sem a janela
    // de cache de borda do raw por branch (que já respondeu “atualizado”
    // lendo o manifesto anterior). Se a API falhar, limitar ou devolver
    // algo inválido, cai para o raw, que era o caminho anterior.
    try{
      return await fetchManifestFrom(
        API_MANIFEST_BASE + encodeURIComponent(branch),
        {cache:'no-store', headers:{'Accept':'application/vnd.github.raw+json'}},
        branch,
        channel
      );
    }catch(apiError){
      console.warn('[EriMax OTA] Manifesto pela API indisponível; usando endereço reserva:', apiError);
      return fetchManifestFrom(
        RAW_BASE + branch + '/ota/manifest.json?ts=' + Date.now(),
        {cache:'no-store'},
        branch,
        channel
      );
    }
  }

  async function ready(){
    const live = PLUGIN();
    if(!isAndroid() || !live || typeof live.ready !== 'function') return null;
    if(!readyPromise) readyPromise = live.ready().catch(error => {
      console.warn('[EriMax OTA] Não foi possível confirmar a inicialização:', error);
      return null;
    });
    const result = await readyPromise;
    // Confirma ao usuário se o pacote que foi selecionado realmente entrou em uso.
    const expected = storageGet(PENDING_KEY);
    if(expected){
      let current = null;
      try { current = await live.getCurrentBundle(); } catch (_) {}
      const currentId = current && current.bundleId || 'padrão do APK';
      if(expected === '__native__' && (!current || !current.bundleId)){
        storageRemove(PENDING_KEY);
        setTimeout(()=>alert('Atualização do EriMax aplicada.\\nA versão nova do APK está em uso.'),700);
      } else if(expected !== '__native__' && current && current.bundleId === expected){
        storageRemove(PENDING_KEY);
        setTimeout(()=>alert('Atualização do EriMax aplicada com sucesso.\\nPacote: '+expected.slice(0,12)),700);
      } else {
        const rollback = !!(result && result.rollback);
        setTimeout(()=>alert('A atualização do EriMax não foi confirmada.\\nPacote esperado: '+(expected === '__native__' ? 'versão do APK' : expected.slice(0,12))+'\\nPacote em uso: '+currentId+'\\n'+(rollback?'O sistema voltou ao pacote anterior por segurança.':'O pacote novo ainda não está ativo.')),700);
      }
    }
    return result;
  }

  async function checkForUpdate(force){
    const manual = force === true;
    if(checking){
      if(manual) alert('A verificação de atualização do EriMax já está em andamento. Aguarde alguns instantes.');
      return;
    }
    if(!isAndroid()){
      if(manual) alert('O site do EriMax não utiliza atualização OTA do aplicativo. Para carregar a versão mais recente, atualize a página do site. No aplicativo Android, use esta opção para procurar atualizações.');
      return;
    }
    const live = PLUGIN();
    if(!live){
      if(manual) alert('O componente de atualização não está disponível nesta instalação. Verifique se está usando a versão mais recente do APK do EriMax.');
      return;
    }
    if(typeof live.getCurrentBundle !== 'function' || typeof live.downloadBundle !== 'function' || typeof live.setNextBundle !== 'function'){
      if(manual) alert('Esta instalação do EriMax não oferece suporte completo à atualização remota. É necessário atualizar o APK para uma versão compatível.');
      return;
    }
    checking = true;
    try{
      await ready();
      const channelInfo = typeof live.getChannel === 'function' ? await live.getChannel().catch(()=>null) : null;
      const channel = channelInfo && channelInfo.channel === 'staging' ? 'staging' : 'production';
      const branch = channel === 'staging' ? 'ota-atualizacao-android-staging-20261109' : 'versaooficialerimax';
      const {manifest, bundleUrl} = await fetchManifest(branch, channel);
      // Compara o pacote ativo com o conteúdo embarcado no APK.
      // Se o APK instalado já contém exatamente o build publicado, mas o
      // Android ainda serve um bundle OTA antigo, volta ao pacote nativo.
      const current = await live.getCurrentBundle();
      const localBuildResponse = await fetch('ota-build.json?ts=' + Date.now(), {cache:'no-store'});
      let localBuild = null;
      if(localBuildResponse.ok){
        try { localBuild = await localBuildResponse.json(); } catch (_) {}
      }
      if(localBuild && localBuild.bundleId === manifest.bundleId){
        if(current && current.bundleId && current.bundleId !== manifest.bundleId){
          if(typeof live.reset !== 'function') throw new Error('Esta versão não permite recuperar o pacote nativo. Atualize o APK.');
          storageSet(PENDING_KEY,'__native__');
          await live.reset();
          await live.reload();
          return;
        }
        if(!current || !current.bundleId || current.bundleId === manifest.bundleId){
          if(manual) alert('O EriMax já está atualizado. Você está usando a versão mais recente disponível.');
          return;
        }
      }
      if(current && current.bundleId === manifest.bundleId){
        if(manual) alert('O EriMax já está atualizado. Você está usando a versão mais recente disponível.');
        return;
      }
      const versionCode = typeof live.getVersionCode === 'function' ? Number((await live.getVersionCode()).versionCode) : 0;
      const minimum = Number(manifest.minimumNativeVersionCode || 1);
      if(versionCode && minimum > versionCode) throw new Error('Esta atualização exige uma versão mais recente do aplicativo Android.');
      try{
        await live.downloadBundle({url:bundleUrl.toString(),bundleId:manifest.bundleId,checksum:manifest.checksum});
      }catch(downloadError){
        // O LiveUpdate pode manter um pacote já baixado mesmo que ele ainda
        // não esteja selecionado. Nesse caso, reutiliza o bundle existente.
        const message = downloadError && downloadError.message ? downloadError.message : String(downloadError);
        if(!/bundle already exists/i.test(message)) throw downloadError;
        console.info('[EriMax OTA] Pacote já existe localmente; reutilizando:',manifest.bundleId);
      }
      await live.setNextBundle({bundleId:manifest.bundleId});
      const next = typeof live.getNextBundle === 'function' ? await live.getNextBundle() : null;
      if(!next || next.bundleId !== manifest.bundleId) throw new Error('O pacote foi baixado, mas o Android não confirmou a seleção para atualização.');
      const notes = typeof manifest.message === 'string' && manifest.message.trim() ? '\n\n' + manifest.message.trim() : '';
      const applyNow = window.confirm('Nova atualização do EriMax disponível!' + notes + '\n\nDeseja atualizar agora? Se estiver preenchendo uma O.S., escolha “Cancelar” e a atualização será aplicada na próxima abertura do aplicativo.');
      if(applyNow){
        storageSet(PENDING_KEY,manifest.bundleId);
        await live.reload();
      }
    }catch(error){
      console.error('[EriMax OTA] Verificação/instalação não concluída:',error);
      alert('Não foi possível concluir a atualização do EriMax.\n\nMotivo: '+(error && error.message ? error.message : String(error))+'\n\nNenhum dado das ordens de serviço foi apagado.');
    }finally{
      checking = false;
    }
  }

  window.erimaxOTA = {ready,checkForUpdate};
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded',()=>{ready();},{once:true});
  else ready();
})();