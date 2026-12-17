/* ===================================================================
   TEMA CLARO/ESCURO — escolha manual do usuário
   -------------------------------------------------------------------
   Arquivo IDÊNTICO no VISA (js/tema.js) e no RMPF (js/tema.js): mexeu
   num, copie para o outro.

   O CSS dos dois apps define o modo escuro em blocos
   `@media (prefers-color-scheme: dark)` (segue o sistema). Este script
   NÃO muda isso: quando o usuário força um tema, ele troca em tempo de
   execução a condição dessas regras de mídia por uma sempre verdadeira
   ou sempre falsa. CSS novo continua sendo escrito com a media query.

   Preferência: localStorage `visa_tema` = 'claro' | 'escuro'; ausente =
   automático (segue o sistema). É por aparelho/navegador.

   Carregar de forma SÍNCRONA no fim do <head> (depois dos CSS), para a
   página já nascer no tema certo, sem piscar.

   API: window.VisaTema.escuro()   → true se o tema em vigor é o escuro
        window.VisaTema.modo()     → 'claro' | 'escuro' | 'auto'
        window.VisaTema.alternar() → troca o tema
        evento `visa:tema` no document a cada mudança (detail.escuro)
   Ver docs/tema-claro-escuro.md (VISA).
   =================================================================== */
(function () {
  'use strict';
  if (window.VisaTema) return;

  var CHAVE = 'visa_tema';
  var RE = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi;
  var SEMPRE = '(min-width: 0px)';
  var NUNCA = '(min-width: 99999px)';

  var mqSistema = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var originais = typeof WeakMap === 'function' ? new WeakMap() : null;
  var imprimindo = false;
  var observador = null;

  function lerForcado() {
    try {
      var v = localStorage.getItem(CHAVE);
      return (v === 'claro' || v === 'escuro') ? v : null;
    } catch (e) { return null; }
  }
  function sistemaEscuro() { return !!(mqSistema && mqSistema.matches); }
  function escuro() {
    var f = lerForcado();
    return f ? f === 'escuro' : sistemaEscuro();
  }
  function modo() { return lerForcado() || 'auto'; }

  /* ── Regras de mídia ─────────────────────────────────────────────── */
  function ajustarRegra(regra, forcado) {
    var atual = regra.media.mediaText;
    var orig = originais.get(regra);
    if (orig === undefined) {
      RE.lastIndex = 0;
      if (!RE.test(atual)) return;
      orig = atual;
      originais.set(regra, orig);
    }
    var alvo = orig;
    if (forcado) {
      var quer = forcado === 'escuro' ? 'dark' : 'light';
      alvo = orig.replace(RE, function (_, esquema) {
        return esquema.toLowerCase() === quer ? SEMPRE : NUNCA;
      });
    }
    if (atual !== alvo) regra.media.mediaText = alvo;
  }

  function percorrer(lista, forcado) {
    if (!lista) return;
    for (var i = 0; i < lista.length; i++) {
      var r = lista[i];
      try {
        if (r.media && r.cssRules && r.type === 4) ajustarRegra(r, forcado); // @media
        if (r.styleSheet) percorrer(r.styleSheet.cssRules, forcado);         // @import
        else if (r.cssRules) percorrer(r.cssRules, forcado);                 // @media/@supports/@layer
      } catch (e) { /* folha de outro domínio: sem acesso */ }
    }
  }

  function aplicarFolhas() {
    if (!originais) return;
    var forcado = imprimindo ? null : lerForcado();
    var folhas = document.styleSheets;
    for (var i = 0; i < folhas.length; i++) {
      try { percorrer(folhas[i].cssRules, forcado); } catch (e) { /* outro domínio */ }
    }
  }

  /* ── <meta name="theme-color"> (barra do navegador no celular) ───── */
  function aplicarMetas() {
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    if (metas.length < 2) return; // sem par claro/escuro: nada a escolher
    var corClara = null, corEscura = null, i, m;
    for (i = 0; i < metas.length; i++) {
      m = metas[i];
      if (!m.hasAttribute('data-tema-cor')) m.setAttribute('data-tema-cor', m.getAttribute('content') || '');
      if (/dark/i.test(m.getAttribute('media') || '')) corEscura = m.getAttribute('data-tema-cor');
      else corClara = m.getAttribute('data-tema-cor');
    }
    var forcado = lerForcado();
    for (i = 0; i < metas.length; i++) {
      m = metas[i];
      var cor = m.getAttribute('data-tema-cor');
      if (forcado === 'escuro' && corEscura) cor = corEscura;
      if (forcado === 'claro' && corClara) cor = corClara;
      if (m.getAttribute('content') !== cor) m.setAttribute('content', cor);
    }
  }

  /* ── CSS inserido depois (scripts que injetam <style>/<link>) ────── */
  function vigiar() {
    var precisa = !!lerForcado();
    if (!precisa) {
      if (observador) { observador.disconnect(); observador = null; }
      return;
    }
    if (observador || typeof MutationObserver !== 'function') return;
    observador = new MutationObserver(function (muts) {
      var achou = false;
      for (var i = 0; i < muts.length; i++) {
        var nos = muts[i].addedNodes;
        for (var j = 0; j < nos.length; j++) {
          var n = nos[j];
          if (n.nodeType !== 1) continue;
          var nome = n.nodeName;
          if (nome === 'STYLE') achou = true;
          else if (nome === 'LINK') { achou = true; n.addEventListener('load', aplicarFolhas); }
          else if (n.firstElementChild && n.querySelector('style')) achou = true;
        }
      }
      if (achou) aplicarFolhas();
    });
    observador.observe(document.documentElement, { childList: true, subtree: true });
  }

  /* ── Botão ───────────────────────────────────────────────────────── */
  var SOL = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>';
  var LUA = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  /* Deixa um <button> como alternador de tema e o mantém atualizado.
     O botão mostra a AÇÃO (para onde vai): no escuro, sol + "Modo claro". */
  function ligarBotao(btn) {
    if (!btn || btn.getAttribute('data-tema-btn')) return;
    btn.setAttribute('data-tema-btn', '1');
    if (!btn.querySelector('.tema-ico')) {
      var ico = document.createElement('span');
      ico.className = 'tema-ico';
      ico.style.display = 'flex';
      btn.insertBefore(ico, btn.firstChild);
    }
    btn.addEventListener('click', alternar);
    atualizarBotao(btn);
  }
  function atualizarBotao(btn) {
    var esc = escuro();
    var rotulo = esc ? 'Modo claro' : 'Modo escuro';
    var ico = btn.querySelector('.tema-ico');
    if (ico) ico.innerHTML = esc ? SOL : LUA;
    var txt = btn.querySelector('.nav-label');
    if (txt) txt.textContent = rotulo;
    btn.setAttribute('aria-label', 'Mudar para o ' + rotulo.toLowerCase());
    btn.setAttribute('data-nav-title', rotulo);
    // Com rótulo visível o title é redundante; só com ícone, é a dica.
    if (!txt || document.body.classList.contains('sidebar-collapsed')) btn.setAttribute('title', rotulo);
    else btn.removeAttribute('title');
  }
  function atualizarBotoes() {
    var bs = document.querySelectorAll('[data-tema-btn]');
    for (var i = 0; i < bs.length; i++) atualizarBotao(bs[i]);
  }

  /* RMPF: botão de ícone no cabeçalho, antes do sino/"Sair". */
  function injetarNoCabecalho() {
    var right = document.querySelector('.app-header .header-right');
    if (!right || document.getElementById('btn-tema')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-tema';
    btn.className = 'btn-tema';
    var antes = right.querySelector('#fcm-optin-btn') || right.querySelector('.btn-logout');
    right.insertBefore(btn, antes || null);
    ligarBotao(btn);
  }

  /* ── Aplicação ───────────────────────────────────────────────────── */
  function aplicar(avisar) {
    aplicarFolhas();
    aplicarMetas();
    document.documentElement.classList.toggle('dark-mode', escuro());
    vigiar();
    if (document.body) atualizarBotoes();
    if (avisar) {
      try {
        document.dispatchEvent(new CustomEvent('visa:tema', { detail: { escuro: escuro(), modo: modo() } }));
      } catch (e) {}
    }
  }

  function alternar() {
    var novo = escuro() ? 'claro' : 'escuro';
    try {
      // Coincidiu com o sistema: volta ao automático (segue o sistema de novo).
      if ((novo === 'escuro') === sistemaEscuro()) localStorage.removeItem(CHAVE);
      else localStorage.setItem(CHAVE, novo);
    } catch (e) {}
    aplicar(true);
  }

  window.VisaTema = { escuro: escuro, modo: modo, alternar: alternar, ligarBotao: ligarBotao };

  aplicar(false);
  document.addEventListener('DOMContentLoaded', function () { aplicar(false); injetarNoCabecalho(); });
  window.addEventListener('load', function () { aplicar(false); });

  // Papel nunca sai escuro por causa do botão: na impressão vale o CSS original.
  window.addEventListener('beforeprint', function () { imprimindo = true; aplicarFolhas(); });
  window.addEventListener('afterprint', function () { imprimindo = false; aplicarFolhas(); });

  // Outra aba (ou o outro app, no mesmo domínio) mudou a escolha.
  window.addEventListener('storage', function (e) { if (e.key === CHAVE || e.key === null) aplicar(true); });

  // Sistema mudou: só interessa em automático, mas o botão/evento acompanham.
  if (mqSistema) {
    var aoMudarSistema = function () { aplicar(true); };
    if (mqSistema.addEventListener) mqSistema.addEventListener('change', aoMudarSistema);
    else if (mqSistema.addListener) mqSistema.addListener(aoMudarSistema);
  }
})();
