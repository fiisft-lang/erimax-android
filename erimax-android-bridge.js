(function () {
  'use strict';

  function iniciarLoginBridge() {
    const botao = document.querySelector('#login .btn-submit');
    if (botao) {
      botao.type = 'button';
      botao.onclick = function (event) {
        event.preventDefault();
        const loginFn = window.entrar || (typeof entrar === 'function' ? entrar : null);
        if (!loginFn) {
          const area = document.getElementById('lgErro');
          if (area) area.textContent = 'O módulo de login não carregou. Atualize a página e tente novamente.';
          console.error('[EriMax] A função entrar() não está disponível.');
          return;
        }
        Promise.resolve().then(function () { return loginFn(); }).catch(function (error) {
          console.error('[EriMax] Falha ao executar o login:', error);
          const area = document.getElementById('lgErro');
          if (area) area.textContent = 'Não foi possível iniciar o login. Verifique a conexão e tente novamente.';
        });
      };
    }

    const email = document.getElementById('lgEmail');
    if (email && !email.dataset.erimaxEnterBound) {
      email.dataset.erimaxEnterBound = '1';
      email.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && botao) botao.click();
      });
    }
  }

  function tratarVoltarAndroid() {
    if (document.body && document.body.classList.contains('menu-lateral-aberto') &&
        typeof window.fecharMenuLateral === 'function') {
      window.fecharMenuLateral();
      return;
    }
    if (typeof window.voltarSistema === 'function') {
      window.voltarSistema();
      return;
    }
    if (window.history.length > 1) window.history.back();
  }

  window.addEventListener('erimaxandroidback', tratarVoltarAndroid);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarLoginBridge, { once: true });
  } else {
    iniciarLoginBridge();
  }
})();
