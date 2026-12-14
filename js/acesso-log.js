// js/acesso-log.js
// Log histórico de acessos do RMPF (a partir de 29/11/2026).
//
// Alimenta a aba "🧾 Acessos RMPF" do admin.html do VISA (Master). Mesmo
// modelo do VISA (js/sidebar.js → logs_acesso / logs_paginas), em coleções
// próprias para não misturar os números dos dois apps:
//   rmpf_logs_acesso  — 1 doc por sessão de navegador (sessionStorage);
//   rmpf_logs_paginas — 1 doc por carregamento de página protegida.
// Chamado pelo js/guard.js depois que o cadastro ativo foi validado; o
// index.html (login) não passa pelo guard e por isso não é registrado.
// Best-effort: qualquer falha é engolida e nunca afeta a navegação.
// Rules: blocos rmpf_logs_* em VISA/firestore.rules (deploy MANUAL no Console).
// Ver VISA/docs/acessos-rmpf.md.

(function () {
  'use strict';

  // Contas que NÃO entram no log, em minúsculas: as do desenvolvedor, que
  // distorciam as estatísticas — a Master (= _MASTER_EMAIL do
  // VISA/js/sidebar.js) e, desde 04/12/2026, a de perfil Fiscal (os menus
  // diferem por perfil, então ele também entra como Fiscal). O admin.html do
  // VISA filtra as mesmas contas na leitura (ACESSO_CFG.rmpf.emailsFora), o que
  // cobre os registros gravados antes de cada exclusão.
  var EMAILS_FORA_DO_LOG = ['mens.agitat.molem.cns@gmail.com', 'claudio@anapolis.go.gov.br'];
  var CHAVE_SESSAO = 'rmpf_log_acesso_gravado';

  /* Dados do dispositivo — mesma classificação do VISA
     (_sidebarColetarDispositivo), para os gráficos das duas abas baterem. */
  function coletarDispositivo() {
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    var so = 'Desconhecido';
    if (/android/i.test(ua)) so = 'Android';
    else if (/iPad|iPhone|iPod/.test(ua)) so = 'iOS';
    else if (/Windows/.test(ua)) so = 'Windows';
    else if (/Macintosh|Mac OS X/.test(ua)) so = 'macOS';
    else if (/Linux/.test(ua)) so = 'Linux';

    var navegador = 'Desconhecido', versaoNavegador = '';
    if (ua.indexOf('Edg/') !== -1) { navegador = 'Edge'; versaoNavegador = (ua.match(/Edg\/([\d.]+)/) || [])[1] || ''; }
    else if (ua.indexOf('OPR/') !== -1) { navegador = 'Opera'; versaoNavegador = (ua.match(/OPR\/([\d.]+)/) || [])[1] || ''; }
    else if (ua.indexOf('Chrome/') !== -1) { navegador = 'Chrome'; versaoNavegador = (ua.match(/Chrome\/([\d.]+)/) || [])[1] || ''; }
    else if (ua.indexOf('Safari/') !== -1) { navegador = 'Safari'; versaoNavegador = (ua.match(/Version\/([\d.]+)/) || [])[1] || ''; }
    else if (ua.indexOf('Firefox/') !== -1) { navegador = 'Firefox'; versaoNavegador = (ua.match(/Firefox\/([\d.]+)/) || [])[1] || ''; }

    var pwa = false;
    try {
      pwa = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
            (window.navigator && window.navigator.standalone === true);
    } catch (e) {}

    var largura = 0, altura = 0;
    try { largura = screen.width || 0; altura = screen.height || 0; } catch (e) {}

    var toques = 0;
    try { toques = navigator.maxTouchPoints || 0; } catch (e) {}
    var tipo;
    if (so === 'iOS') tipo = /iPad/.test(ua) ? 'tablet' : 'mobile';
    else if (so === 'Android') tipo = /\bMobile\b/.test(ua) ? 'mobile' : 'tablet';
    else if (so === 'macOS' && toques > 1) tipo = 'tablet';
    else if (so === 'Windows' || so === 'macOS' || so === 'Linux') tipo = 'desktop';
    else {
      var maior = Math.max(largura, altura);
      tipo = maior && maior < 700 ? 'mobile' : (maior && maior < 1200 ? 'tablet' : 'desktop');
    }

    var norm = function (s) { return s.toLowerCase().replace(/[^a-z0-9]/g, ''); };
    return {
      sistemaOperacional: so,
      navegador: navegador,
      versaoNavegador: versaoNavegador,
      isPWA: !!pwa,
      modoAcesso: pwa ? 'PWA' : 'Navegador',
      resolucao: largura + 'x' + altura,
      tipoDispositivo: tipo,
      dispositivo: norm(so) + '_' + norm(navegador)
    };
  }

  function paginaAtual() {
    try { return location.pathname.split('/').pop() || 'dashboard.html'; }
    catch (e) { return 'desconhecida'; }
  }
  function sessaoJaGravada() {
    try { return !!sessionStorage.getItem(CHAVE_SESSAO); } catch (e) { return false; }
  }
  function marcarSessao() {
    try { sessionStorage.setItem(CHAVE_SESSAO, '1'); } catch (e) {}
  }

  /**
   * Grava o log da página atual (+ o da sessão, 1x por sessão de navegador).
   * @param {object} usuario  window.currentUser do guard (email, nome, grupo)
   * @param {object} [opts]   { db, pagina } — injeção para testes
   * @returns {Promise<void>} nunca rejeita
   */
  window.rmpfRegistrarAcessoLog = function (usuario, opts) {
    opts = opts || {};
    try {
      var email = String((usuario && usuario.email) || '').toLowerCase().trim();
      if (!email || EMAILS_FORA_DO_LOG.indexOf(email) !== -1) return Promise.resolve();
      var db = opts.db || firebase.firestore();
      var ts = firebase.firestore.FieldValue.serverTimestamp();
      var d = coletarDispositivo();
      var pagina = opts.pagina || paginaAtual();
      var versao = (typeof window.APP_VERSION === 'string' && window.APP_VERSION) || '';
      var grupo = (usuario && usuario.grupo) || '';
      // Papel NO RMPF (campo `perfil` do cadastro) — é o que a aba "Acessos
      // RMPF" exibe. `grupo` é o Grupo VISA, independente: quem é Administrador
      // no VISA e Fiscal aqui saía como "Administrador" no log (até 14/12/2026).
      var perfil = (usuario && usuario.perfil) || '';
      var gravacoes = [];

      gravacoes.push(db.collection('rmpf_logs_paginas').add({
        email: email,
        pagina: pagina,
        grupo: grupo,
        perfil: perfil,
        versao: versao,
        dispositivo: d.dispositivo,
        tipoDispositivo: d.tipoDispositivo,
        modoAcesso: d.modoAcesso,
        timestamp: ts
      }).catch(function () {}));

      if (!sessaoJaGravada()) {
        // Marca ANTES de gravar: páginas abertas em sequência rápida não
        // duplicam a sessão (mesma estratégia do VISA).
        marcarSessao();
        gravacoes.push(db.collection('rmpf_logs_acesso').add({
          email: email,
          nome: (usuario && usuario.nome) || '',
          grupo: grupo,
          perfil: perfil,
          timestamp: ts,
          sistemaOperacional: d.sistemaOperacional,
          navegador: d.navegador,
          versaoNavegador: d.versaoNavegador,
          isPWA: d.isPWA,
          modoAcesso: d.modoAcesso,
          resolucao: d.resolucao,
          tipoDispositivo: d.tipoDispositivo,
          appVersion: versao,
          pageLast: pagina
        }).catch(function () {}));
      }
      return Promise.all(gravacoes).then(function () {});
    } catch (e) {
      return Promise.resolve();
    }
  };
})();
