/**
 * ─────────────────────────────────────────────────────────────
 * RMPF — GERENCIAMENTO CENTRALIZADO DE VERSÃO
 * ─────────────────────────────────────────────────────────────
 *
 * Arquivo único de verdade para versionamento da aplicação.
 * Altere APENAS aqui e a versão será refletida em TODAS as páginas.
 *
 * ⚠️  IMPORTANTE: Ao atualizar a versão aqui, atualize também:
 *    - service-worker.js → CACHE_NAME = 'rmpf-v{versão}'
 *    - changelog.html    → adicione entrada da nova versão
 */

const APP_VERSION = '1.73.0';

// Expõe no objeto window para compatibilidade com guard.js e outros scripts
window.APP_VERSION = APP_VERSION;

// Anos do aviso de titularidade (menu lateral e tela de login)
const COPYRIGHT_ANOS = '2025–2027';

// Preenche elementos com id="appVersion", "footer-version" ou "sidebar-version" em qualquer página
document.addEventListener('DOMContentLoaded', function () {
  ['appVersion', 'footer-version', 'sidebar-version'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.textContent = APP_VERSION;
  });
});

// Titularidade (copyright) abaixo da versão no menu lateral — o app não tem
// rodapé de página. Titular: o Município (Lei 9.609/1998, art. 4º). O link
// leva à seção de proteção de dados (LGPD) do Aviso institucional do VISA.
// O menu é montado por cada página (às vezes depois do login, e remontado),
// por isso um observador acrescenta a linha sempre que .sidebar-version surge.
(function () {
  function acrescentar() {
    document.querySelectorAll('.sidebar-version').forEach(function (v) {
      var prox = v.nextElementSibling;
      if (prox && prox.classList.contains('sidebar-copyright')) return;
      var linha = document.createElement('div');
      linha.className = 'sidebar-copyright';
      linha.innerHTML = '© ' + COPYRIGHT_ANOS + '<br>Município de Anápolis<br>' +
        '<a href="https://garrado.github.io/VISA/readme.html#protecao-dados" target="_blank" rel="noopener">Privacidade (LGPD)</a>';
      v.insertAdjacentElement('afterend', linha);
    });
    var anos = document.getElementById('copyrightAnos');
    if (anos) anos.textContent = COPYRIGHT_ANOS;
  }
  document.addEventListener('DOMContentLoaded', function () {
    acrescentar();
    var agendado = false;
    new MutationObserver(function () {
      if (agendado) return;
      agendado = true;
      requestAnimationFrame(function () { agendado = false; acrescentar(); });
    }).observe(document.body, { childList: true, subtree: true });
  });
})();
