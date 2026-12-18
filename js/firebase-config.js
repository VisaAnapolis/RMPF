// js/firebase-config.js
// Firebase Compat SDK — initialized once, sets globals used by all pages
//
// NOTE: Firebase API keys are designed to be public (client-side) — access is
// controlled entirely by Firestore Security Rules (see firestore.rules).
// See: https://firebase.google.com/docs/projects/api-keys

const firebaseConfig = {
  apiKey: "AIzaSyDo473puJesZ9rr3IBoX5AWczCIMuKBTrg",
  authDomain: "visam-3a30b.firebaseapp.com",
  projectId: "visam-3a30b",
  storageBucket: "visam-3a30b.firebasestorage.app",
  messagingSenderId: "308899251430",
  appId: "1:308899251430:web:0053cdbd0bed7f0de76727"
};

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

window.db           = firebase.firestore();
window.auth         = firebase.auth();

// ── Modo "computador compartilhado" ──────────────────────────────────────────
// Em computador compartilhado a sessão do app NÃO deve persistir entre pessoas
// e o "Sair" encerra também a sessão do Google no navegador. A escolha é feita
// por uma caixa (bem visível) na tela de login (index.html) e guardada em
// localStorage.
//
// Sinal EFETIVO: só é compartilhado com escolha explícita '1'. Chave ausente =
// pessoal. O padrão "desktop → compartilhado" vale apenas para o ESTADO INICIAL
// da caixa (rmpfPadraoCaixa): quem loga num PC da repartição grava '1' no
// primeiro login, mas quem nunca escolheu nada não perde a sessão nem sofre o
// logout completo do Google — em desktop pessoal isso derrubava a conta do
// navegador inteiro e o app "pedia senha toda hora" (corrigido jul/2026).
window.rmpfEhCompartilhado = function () {
  try { return localStorage.getItem('rmpf_shared_device') === '1'; }
  catch (_) { return false; }
};

// Estado inicial da caixa na tela de login: escolha salva, se houver; senão,
// marcada em desktop (o clique de entrar persiste a escolha).
window.rmpfPadraoCaixa = function () {
  try {
    var v = localStorage.getItem('rmpf_shared_device');
    if (v === '1') return true;
    if (v === '0') return false;
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch (_) { return false; }
};

// Persistência conforme o modo: compartilhado → SESSION (morre ao fechar o
// navegador e não vaza para o próximo usuário); pessoal → LOCAL (mantém login).
try {
  var _rmpfPersist = window.rmpfEhCompartilhado()
    ? firebase.auth.Auth.Persistence.SESSION
    : firebase.auth.Auth.Persistence.LOCAL;
  window.auth.setPersistence(_rmpfPersist).catch(function (e) {
    console.warn('[auth] setPersistence falhou:', e);
  });
} catch (e) { console.warn('[auth] setPersistence indisponível:', e); }

window.googleProvider = new firebase.auth.GoogleAuthProvider();
// Padrão: só o seletor de contas. O clique de "Entrar" (index.html) eleva para
// prompt=login (força a senha) quando a caixa "compartilhado" está marcada —
// decidir aqui no load, antes de a escolha existir, forçava senha à toa em
// dispositivos pessoais.
window.googleProvider.setCustomParameters({ prompt: 'select_account' });

// ── Logout único (todas as páginas e o timeout de inatividade usam este) ──────
// Em compartilhado, encerra também a sessão do Google no navegador
// (accounts.google.com/Logout): as contas ficam "Desconectada" e o próximo
// login exige senha. Em pessoal, volta ao index como antes.
window.sharedLogout = function () {
  var compartilhado = window.rmpfEhCompartilhado();
  function finalizar() {
    if (compartilhado) window.location.href = 'https://accounts.google.com/Logout';
    else window.location.href = 'index.html';
  }
  return window.auth.signOut().then(finalizar).catch(finalizar);
};

// ── Firebase Cloud Messaging — captura de token FCM ──────────────────────────
// Requer que o SDK firebase-messaging-compat.js seja carregado ANTES deste
// arquivo nas páginas que precisam de notificações (ex.: dashboard.html).
// Após o login (requireAuth) cada página deve chamar window.initFCM(email).
//
// VAPID Key (Web Push Certificate):
//   Obtenha em Firebase Console → Project Settings → Cloud Messaging →
//   Web Push certificates → Key pair.
//   IMPORTANTE: sem uma VAPID Key válida o getToken() retorna null e
//   nenhum token FCM é gerado/salvo.
//   Preferencialmente mantenha a chave no Firestore em app_config/vapid_key
//   (campo "value"), para evitar hardcode em repositório público.
const _FCM_VAPID_KEY = 'BE9_750iCXVu1uz9bOsvlVZIeAPpujMOcGAbBQa-uzFnKs7-RTROCMNASyf9KrNoRSibXo4RFIpzffiMXwgyVaQ';
const _FCM_VAPID_PLACEHOLDER_FLAGS = ['PLACEHOLDER_SUBSTITUA'];

async function db_getVapidKey() {
  const snap = await window.db.collection('app_config').doc('vapid_key').get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  return (data.value || data.key || '').trim() || null;
}

async function resolveVapidKey() {
  try {
    const fromFirestore = await db_getVapidKey();
    if (fromFirestore) return fromFirestore;
  } catch (e) {
    console.warn('[FCM] Falha ao ler app_config/vapid_key:', e);
  }

  const fromConst = (_FCM_VAPID_KEY || '').trim();
  if (!fromConst || _FCM_VAPID_PLACEHOLDER_FLAGS.some(flag => fromConst === flag || fromConst.includes(flag))) return null;
  return fromConst;
}

// ── Banner promocional de notificações ───────────────────────────────────────
// Exibido quando o usuário ainda não tomou decisão sobre notificações push
// (permission === 'default'). Oferece um convite amigável para ativar antes de
// exibir o diálogo nativo do browser, explicando o benefício de acompanhar a
// pontuação em tempo real.
//
// A frequência (em dias) de reexibição é configurável pelo administrador em
// Parametrização → Notificações Push (campo promo_dias em app_config/notif_config);
// sem configuração, usa o padrão abaixo. Além disso, o administrador pode disparar
// uma campanha "re-oferecer agora" (campo promo_campaign): ao mudar seu valor, o
// convite reaparece para todos os 'default' no próximo acesso, ignorando o throttle.

const _FCM_PROMO_KEY          = 'fcmPromoLastShown';
const _FCM_PROMO_CAMPAIGN_KEY = 'fcmPromoCampaign';
const _FCM_PROMO_DAYS_DEFAULT = 7;
let   _fcmPromoShownThisSession = false;
// Garante que o estado "ainda não decidiu" seja gravado no Firestore apenas uma
// vez por sessão (initFCM roda em toda página com o SDK de messaging carregado).
let   _fcmDefaultStateSaved     = false;

/**
 * Resolve a configuração do promo a partir de app_config/notif_config.
 * Lê o Firestore diretamente (mesmo padrão de _resolveReminderDays), retornando
 * o intervalo em dias e o marcador de campanha.
 */
async function _resolvePromoConfig() {
  let dias = _FCM_PROMO_DAYS_DEFAULT, campaign = 0;
  try {
    const snap = await window.db.collection('app_config').doc('notif_config').get();
    if (snap.exists) {
      const d = snap.data() || {};
      const v = Number(d.promo_dias);
      if (Number.isFinite(v) && v > 0) dias = v;
      campaign = Number(d.promo_campaign) || 0;
    }
  } catch (e) { /* usa padrão */ }
  return { dias, campaign };
}

function _fcmPromo_shouldShow(dias, campaign) {
  if (_fcmPromoShownThisSession) return false;
  try {
    // Campanha "re-oferecer agora": se o marcador do servidor difere do último
    // visto neste navegador, mostra o convite ignorando o throttle de dias.
    if (campaign) {
      const seen = parseInt(localStorage.getItem(_FCM_PROMO_CAMPAIGN_KEY) || '0', 10);
      if (campaign !== seen) return true;
    }
    const last = parseInt(localStorage.getItem(_FCM_PROMO_KEY) || '0', 10);
    if (!last) return true;
    return (Date.now() - last) >= dias * 24 * 60 * 60 * 1000;
  } catch (e) {
    return true;
  }
}

function _fcmPromo_markShown(campaign) {
  try {
    localStorage.setItem(_FCM_PROMO_KEY, String(Date.now()));
    if (campaign) localStorage.setItem(_FCM_PROMO_CAMPAIGN_KEY, String(campaign));
  } catch (e) { /* noop */ }
}

/**
 * Exibe um MODAL decisório (estilo VISA) convidando o usuário a ativar as
 * notificações push. Diferente do antigo banner "soft" (que podia ser ignorado
 * sem registrar nada), aqui o usuário precisa escolher:
 *   - "Sim, ativar"   → vai ao diálogo nativo (initFCM _skipPromo=true);
 *   - "Não, obrigado" → registra a recusa do CONVITE no Firestore
 *                       (rmpf_notifDiag='convite_recusado'). NÃO é o "denied" do
 *                       navegador: a permissão segue 'default' e o usuário pode
 *                       ser reconvidado depois — apenas a cadência muda.
 * Com isso o painel admin deixa de marcar como "Pendente" quem na verdade já
 * decidiu, espelhando o comportamento binário do VISA.
 *
 * Só exibe quando Notification.permission === 'default' e o throttle permitir.
 * Para quem ainda não decidiu, o intervalo é promo_dias ("Convite"); para quem
 * já recusou o convite, é denied_reminder_dias ("Lembrete") — mais espaçado,
 * como o VISA, que reoferece a ativação a quem recusou em cadência maior.
 *
 * @param {string}  email      E-mail do usuário autenticado
 * @param {boolean} jaRecusou  true se o usuário já recusou o convite antes
 */
async function maybeShowFCMInviteModal(email, jaRecusou = false) {
  if (!email || typeof email !== 'string') return;
  if (Notification.permission !== 'default') return;

  // Cadência: indeciso → promo_dias (+ campanha "re-oferecer agora"); já recusou
  // → denied_reminder_dias, sem campanha (a campanha não afeta quem recusou).
  //
  // A campanha "Re-oferecer agora" vale para AMBOS. Antes ela era zerada para
  // quem havia recusado o convite — justamente o público que o administrador
  // quer alcançar ao clicar no botão. Com o clique não produzindo efeito visível
  // em ninguém que já tivesse dito "Não, obrigado", o botão parecia quebrado.
  // A cadência automática continua diferente (recusou → intervalo maior); só a
  // campanha manual passa a furar o throttle dos dois lados.
  const cfg = await _resolvePromoConfig();
  const campaign = cfg.campaign;
  const dias = jaRecusou ? await _resolveReminderDays() : cfg.dias;
  if (!_fcmPromo_shouldShow(dias, campaign)) return;
  if (document.getElementById('fcm-invite-modal')) return;

  _fcmPromoShownThisSession = true;
  _fcmPromo_markShown(campaign);

  const overlay = document.createElement('div');
  overlay.id = 'fcm-invite-modal';
  overlay.style.cssText = [
    'position:fixed', 'inset:0', 'z-index:99999',
    'background:rgba(0,0,0,.45)', 'display:flex',
    'align-items:center', 'justify-content:center', 'padding:16px',
  ].join(';');

  const card = document.createElement('div');
  card.style.cssText = [
    'background:#fff', 'border-radius:14px', 'max-width:420px', 'width:100%',
    'box-shadow:0 12px 40px rgba(0,0,0,.3)', 'padding:24px 22px 18px',
    'font-size:.95rem', 'color:#0d3a7a', 'text-align:center',
  ].join(';');
  card.innerHTML = `
    <div style="font-size:2rem;margin-bottom:6px">🔔</div>
    <h3 style="margin:0 0 8px;color:#0d3a7a;font-size:1.15rem">Ativar notificações?</h3>
    <p style="margin:0 0 6px">
      Receba notificações sobre pontuação, homologações e prazos do fechamento
      diretamente neste dispositivo.
    </p>
    <p style="margin:0 0 16px;font-size:.82rem;color:#5a6b85">
      Disponível no celular e no computador. A desativação pode ser feita a qualquer momento.
    </p>
    <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
      <button id="fcm-invite-no"
        style="background:none;border:1px solid #9aa7bd;color:#3a4a66;
               border-radius:8px;padding:8px 18px;cursor:pointer;font-size:.9rem">
        Agora não
      </button>
      <button id="fcm-invite-yes"
        style="background:#1565c0;color:#fff;border:none;border-radius:8px;
               padding:8px 18px;cursor:pointer;font-size:.9rem;font-weight:600">
        Ativar
      </button>
    </div>`;
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const fechar = () => overlay.remove();

  document.getElementById('fcm-invite-yes')?.addEventListener('click', async () => {
    fechar();
    if (typeof window.initFCM === 'function') {
      await window.initFCM(email, true); // _skipPromo=true → vai direto ao requestPermission
    }
  });

  document.getElementById('fcm-invite-no')?.addEventListener('click', async () => {
    fechar();
    // Registra a recusa do CONVITE no diagnóstico (não confundir com 'denied' do
    // navegador): a permissão segue 'default', então o usuário ainda pode ser
    // reconvidado e o diálogo nativo continua disponível pelo botão "Ativar 🔔".
    // Usa rmpf_notifDiag (já liberado nas regras do Firestore para auto-escrita)
    // em vez de um campo novo, mantendo a gravação permitida para os fiscais.
    try {
      await window.db.collection('usuarios').doc(email).set({
        rmpf_notifPermissao:    'default',
        rmpf_notifDiag:         'convite_recusado',
      }, { merge: true });
      if (window.currentUser) window.currentUser.rmpf_notifDiag = 'convite_recusado';
    } catch (e) {
      console.warn('[FCM] Falha ao registrar recusa do convite:', e);
    }
  });
}

// ── Banner de lembrete de notificações ───────────────────────────────────────
// Exibido quando o usuário negou a permissão de notificação e o intervalo
// configurado se passou desde o último lembrete. O browser não permite
// re-exibir o diálogo nativo após negação, então orientamos o usuário a
// habilitar manualmente — com instruções específicas por plataforma (o caminho
// no iOS é diferente do desktop/Android).
//
// A frequência (em dias) com que o lembrete reaparece é configurável pelo
// administrador em Parametrização → Notificações Push, persistida em
// app_config/notif_config (campo denied_reminder_dias). Sem configuração,
// usa o padrão abaixo.

const _FCM_REMINDER_KEY          = 'fcmReminderLastShown';
const _FCM_REMINDER_DAYS_DEFAULT = 15;
let   _fcmReminderShownThisSession = false; // evita re-exibição se localStorage falhar

/** Detecta iPhone/iPad/iPod, incluindo iPadOS 13+ (que se reporta como Mac). */
function _isIOS() {
  const ua = navigator.userAgent || navigator.vendor || '';
  const iOSClassic = /iPad|iPhone|iPod/.test(ua);
  // iPadOS 13+ apresenta-se como "MacIntel" — distingue-se pelo toque.
  const iPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return iOSClassic || iPadOS;
}

/**
 * Resolve o intervalo (em dias) entre lembretes para quem negou a permissão.
 * Lê app_config/notif_config (campo denied_reminder_dias); se ausente ou
 * inválido, usa _FCM_REMINDER_DAYS_DEFAULT. Lê o Firestore diretamente
 * (mesmo padrão de resolveVapidKey) para não depender de firestore.js.
 */
async function _resolveReminderDays() {
  try {
    const snap = await window.db.collection('app_config').doc('notif_config').get();
    if (snap.exists) {
      const v = Number((snap.data() || {}).denied_reminder_dias);
      if (Number.isFinite(v) && v > 0) return v;
    }
  } catch (e) { /* usa padrão */ }
  return _FCM_REMINDER_DAYS_DEFAULT;
}

function _fcmReminder_shouldShow(dias) {
  if (_fcmReminderShownThisSession) return false;
  try {
    const last = parseInt(localStorage.getItem(_FCM_REMINDER_KEY) || '0', 10);
    if (!last) return true; // primeira vez — mostra uma vez e registra
    const elapsed = Date.now() - last;
    return elapsed >= dias * 24 * 60 * 60 * 1000;
  } catch (e) {
    return true;
  }
}

function _fcmReminder_markShown() {
  try { localStorage.setItem(_FCM_REMINDER_KEY, String(Date.now())); } catch (e) { /* noop */ }
}

/**
 * @param {boolean} [force]  true quando o usuário clicou no botão do cabeçalho:
 *   ignora a trava de frequência (localStorage + flag de sessão), que só deve
 *   limitar a exibição AUTOMÁTICA. Sem isso, o clique em "Reativar notificações"
 *   não fazia nada depois que o banner automático havia sido exibido/fechado.
 */
async function maybeShowFCMReminderBanner(force) {
  if (!force) {
    const dias = await _resolveReminderDays();
    if (!_fcmReminder_shouldShow(dias)) return;
  }
  if (document.getElementById('fcm-reminder-banner')) return; // já visível

  if (!force) {
    _fcmReminderShownThisSession = true;
    _fcmReminder_markShown();
  }

  // Instruções de reativação dependem da plataforma: no iOS não há "cadeado na
  // barra de endereço" — a permissão é gerenciada nos Ajustes do sistema.
  const instrucoes = _isIOS()
    ? `No iPhone/iPad, abra <em>Ajustes → Notificações</em>, role a lista até
       encontrar <strong>RMPF</strong> e ative <em>Permitir Notificações</em>.
       Se o app não aparecer, abra o RMPF pelo ícone instalado na tela de início
       (não pelo Safari) e tente novamente.`
    : `Habilite manualmente nas configurações do navegador:
       <em>ícone de cadeado na barra de endereço → Notificações → Permitir</em>.`;

  const banner = document.createElement('div');
  banner.id = 'fcm-reminder-banner';
  banner.style.cssText = [
    'position:fixed', 'bottom:16px', 'left:50%', 'transform:translateX(-50%)',
    'z-index:9999', 'max-width:480px', 'width:calc(100% - 32px)',
    'background:#fff', 'border:1.5px solid var(--amar,#b45309)',
    'border-radius:10px', 'box-shadow:0 4px 18px rgba(0,0,0,.18)',
    'padding:14px 16px 12px', 'display:flex', 'align-items:flex-start',
    'gap:10px', 'font-size:.9rem', 'color:#78350f',
  ].join(';');

  banner.innerHTML = `
    <span style="font-size:1.3rem;flex-shrink:0;margin-top:1px">🔔</span>
    <div style="flex:1">
      <strong>🔔 Ativar notificações</strong>
      <p style="margin:4px 0 8px">
        As notificações estão desativadas neste dispositivo. Para recebê-las novamente:
        ${instrucoes}
      </p>
      <button id="fcm-reminder-close"
        style="background:#b45309;color:#fff;border:none;border-radius:6px;
               padding:5px 14px;cursor:pointer;font-size:.85rem">
        Entendido
      </button>
    </div>
    <button aria-label="Fechar"
      style="background:none;border:none;cursor:pointer;font-size:1.1rem;
             color:#78350f;padding:0 2px;flex-shrink:0"
      id="fcm-reminder-x">✕</button>`;

  const dismiss = () => banner.remove();
  document.body.appendChild(banner);
  document.getElementById('fcm-reminder-close')?.addEventListener('click', dismiss);
  document.getElementById('fcm-reminder-x')?.addEventListener('click', dismiss);
}

// ── Service Worker dedicado do FCM (escopo isolado do RMPF) ──────────────────
// O RMPF e o VISA são servidos na MESMA origem (visaanapolis.github.io) e usam
// o MESMO projeto Firebase. Se o getToken() for chamado sem
// serviceWorkerRegistration, o SDK registra/usa o firebase-messaging-sw.js da
// RAIZ da origem — que pertence ao app VISA — e o token gerado fica atrelado ao
// service worker do VISA. Resultado: pushes do RMPF eram exibidos pelo SW do
// VISA (com identidade de "OS do VISA").
//
// Para evitar isso, registramos o firebase-messaging-sw.js do próprio RMPF em
// um escopo dedicado dentro de /RMPF/ e passamos esse registro ao getToken().
// O escopo é distinto do service-worker.js principal (que controla /RMPF/),
// evitando que um sobrescreva o outro.
// ── Token deste dispositivo (higiene de rmpf_fcmTokens) ──────────────────────
// rmpf_fcmTokens é lido por notifications.js e pelos jobs do GitHub Actions, que
// disparam UM envio por token. Um token só vale enquanto a PushSubscription que
// o originou existir: reinstalar o PWA, limpar os dados do navegador ou trocar
// de versão gera um token NOVO e mata o anterior. Como o initFCM apenas
// ACRESCENTAVA, o array acumulava tokens mortos — o FCM respondia UNREGISTERED
// e o push "não chegava" sem que nada aparecesse para o administrador.
//
// Guardamos aqui o último token registrado por ESTE navegador para poder
// substituí-lo em vez de empilhar. A chave é preservada pela limpeza de versão
// do index.html (KEYS_PRESERVADAS).
const _FCM_TOKEN_LOCAL_KEY = 'rmpf_fcmTokenLocal';
const _FCM_MAX_TOKENS      = 5; // teto por usuário — corta resíduo histórico

function _fcmTokenLocalGet() {
  try { return localStorage.getItem(_FCM_TOKEN_LOCAL_KEY) || ''; }
  catch (e) { return ''; }
}

function _fcmTokenLocalSet(token) {
  try { localStorage.setItem(_FCM_TOKEN_LOCAL_KEY, token); } catch (e) { /* noop */ }
}

const _FCM_SW_PATH  = './firebase-messaging-sw.js';
const _FCM_SW_SCOPE = './firebase-cloud-messaging-push-scope';

/**
 * Aguarda o service worker do registro tornar-se `activated`.
 *
 * O getToken() do FCM chama internamente pushManager.subscribe(), que EXIGE um
 * service worker ATIVO. Logo após register(), o SW costuma estar em
 * `installing`/`waiting` e reg.active é null — chamar getToken() nesse momento
 * falha com "Subscription failed - no active Service Worker". Esta função
 * resolve quando o SW ativa (ou imediatamente, se já estiver ativo).
 */
function _aguardarServiceWorkerAtivo(reg) {
  return new Promise((resolve) => {
    if (reg.active) return resolve(reg);
    const sw = reg.installing || reg.waiting;
    if (!sw) {
      // Ainda não há worker associado; aguarda o updatefound disparar.
      reg.addEventListener('updatefound', () => {
        const novo = reg.installing;
        if (!novo) return resolve(reg);
        novo.addEventListener('statechange', () => {
          if (novo.state === 'activated') resolve(reg);
        });
      });
      return;
    }
    if (sw.state === 'activated') return resolve(reg);
    sw.addEventListener('statechange', () => {
      if (sw.state === 'activated') resolve(reg);
    });
  });
}

async function _registerFcmServiceWorker() {
  // Reaproveita um registro existente no escopo dedicado, se houver.
  try {
    const existing = await navigator.serviceWorker.getRegistration(_FCM_SW_SCOPE);
    if (existing && existing.active && existing.active.scriptURL.endsWith('firebase-messaging-sw.js')) {
      return existing;
    }
  } catch (e) { /* segue para registrar */ }
  const reg = await navigator.serviceWorker.register(_FCM_SW_PATH, { scope: _FCM_SW_SCOPE });
  // Aguarda o SW ativar antes de devolvê-lo: getToken()/pushManager.subscribe()
  // exige um worker ATIVO, senão falha com "no active Service Worker".
  await _aguardarServiceWorkerAtivo(reg);
  return reg;
}

// ── Notificação com o app ABERTO (foreground) ────────────────────────────────
// O service worker do FCM só monta a notificação (onBackgroundMessage) quando NÃO
// há aba visível do app. Com o RMPF aberto, o SW entrega a mensagem ao documento
// e cabe à página exibi-la. Como não havia handler de foreground, toda
// notificação recebida com o app aberto era descartada em silêncio — parte do
// "as notificações não chegam" relatado por quem deixa o RMPF aberto no
// computador ou no PWA.
//
// Exibimos pelo registro do próprio SW do RMPF (e não por new Notification) para
// que o visual, o ícone e o clique sejam idênticos aos do background.
let _fcmForegroundLigado = false;

function _registrarHandlerForeground(messaging, swReg) {
  if (_fcmForegroundLigado) return;
  _fcmForegroundLigado = true;
  try {
    messaging.onMessage((payload) => {
      try {
        const notif = payload.notification || {};
        const dados = payload.data || {};
        const title = notif.title || dados.title || 'RMPF';
        const body  = notif.body  || dados.body  || '';
        const url   = dados.link || 'https://visaanapolis.github.io/RMPF/dashboard.html';
        if (!swReg || typeof swReg.showNotification !== 'function') return;
        swReg.showNotification(title, {
          body,
          icon:  '/RMPF/icons/rmpf-192.png',
          badge: '/RMPF/icons/rmpf-192.png',
          // Colapsa repetições do mesmo aviso quando o usuário troca de página
          // com o app aberto, em vez de empilhar cópias idênticas.
          tag:   'rmpf-' + title,
          data:  { url },
        });
      } catch (e) {
        console.warn('[FCM] Falha ao exibir notificação em foreground:', e);
      }
    });
  } catch (e) {
    console.warn('[FCM] onMessage indisponível:', e);
  }
}

/**
 * Solicita permissão de notificação, obtém o token FCM (vinculado ao service
 * worker do RMPF) e o persiste em campos EXCLUSIVOS do RMPF no Firestore:
 *   - usuarios/{email}.rmpf_fcmTokens        (array de tokens deste app)
 *   - usuarios/{email}.rmpf_notifPermissao   ('granted' | 'denied' | 'default')
 *
 * A coleção `usuarios` é compartilhada entre RMPF, VISA e AUDITORIA; portanto
 * NUNCA tocamos em campos de outros apps (ex.: fcm_token do VISA). Todos os
 * campos gravados aqui usam o prefixo `rmpf_` e a escrita é feita com
 * { merge: true } para não sobrescrever os demais campos do documento.
 *
 * Detecção no login: como guard.js chama initFCM a cada autenticação, se o
 * usuário ainda não possui token específico do RMPF (rmpf_fcmTokens vazio) e a
 * permissão não foi negada, a autorização de notificação é solicitada e o token
 * é gerado/persistido.
 *
 * Deve ser chamado uma vez após o login bem-sucedido.
 *
 * @param {string} email  E-mail do usuário autenticado
 */
window.initFCM = async function initFCM(email, _skipPromo = false) {
  try {
    if (!email) {
      console.warn('[FCM] initFCM chamado sem email.');
      return;
    }
    if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
    if (typeof firebase.messaging !== 'function') return; // SDK não carregado nesta página

    const userRef = window.db.collection('usuarios').doc(email);

    /** Grava o estado de permissão do RMPF sem afetar campos de outros apps. */
    const salvarPermissao = async (estado) => {
      try {
        await userRef.set({
          rmpf_notifPermissao: estado,
        }, { merge: true });
      } catch (e) {
        console.warn('[FCM] Falha ao salvar estado de permissão:', e);
      }
    };

    /**
     * Registra um diagnóstico do registro de token em rmpf_notifDiag.
     * Permite a um administrador descobrir, direto no Firestore, POR QUE um
     * usuário que "aceitou" não recebe push — sem precisar do console de cada
     * navegador. Valores típicos: 'ok', 'vapid_key_ausente', 'token_null',
     * 'permissao_negada', 'permissao_default', 'erro:<mensagem>'.
     */
    const salvarDiag = async (motivo) => {
      try {
        await userRef.set({
          rmpf_notifDiag: motivo,
        }, { merge: true });
      } catch (e) {
        console.warn('[FCM] Falha ao salvar diagnóstico:', e);
      }
    };

    // Se a permissão já foi negada pelo browser, não é possível exibir o
    // diálogo nativo novamente — sugerimos reativar a cada 15 dias.
    if (Notification.permission === 'denied') {
      await salvarPermissao('denied');
      await salvarDiag('permissao_negada');
      await maybeShowFCMReminderBanner();
      return;
    }

    // Se o usuário ainda não decidiu, exibe o banner promocional convidando-o
    // a ativar notificações. O clique em "Ativar" chama initFCM novamente com
    // _skipPromo=true para ir diretamente ao requestPermission nativo.
    if (Notification.permission === 'default' && !_skipPromo) {
      // Já recusou o convite antes? (lido do doc carregado pelo guard.js)
      const jaRecusou = !!(window.currentUser && window.currentUser.rmpf_notifDiag === 'convite_recusado');

      // Registra o estado "ainda não decidiu" no Firestore. Antes, este ramo
      // apenas exibia o convite e retornava SEM gravar nada — por isso o painel
      // admin marcava como "Pendente" tanto quem nunca foi alcançado quanto quem
      // já viu o convite e ainda não decidiu, sem forma de distinguir os dois.
      // (Era o caso de "não está registrando no Firestore".) Grava uma única vez
      // por sessão e NÃO sobrescreve o estado de quem já recusou o convite.
      if (!jaRecusou && !_fcmDefaultStateSaved) {
        _fcmDefaultStateSaved = true;
        try {
          await userRef.set({
            rmpf_notifPermissao: 'default',
            rmpf_notifDiag:      'convite_pendente',
          }, { merge: true });
        } catch (e) {
          console.warn('[FCM] Falha ao registrar estado "default":', e);
        }
      }
      // Modal decisório (estilo VISA): "Sim, ativar" ou "Não, obrigado".
      await maybeShowFCMInviteModal(email, jaRecusou);
      return;
    }

    const permission = await Notification.requestPermission();
    await salvarPermissao(permission);
    if (permission !== 'granted') {
      await salvarDiag('permissao_' + permission);
      return;
    }

    const vapidKey = await resolveVapidKey();
    if (!vapidKey) {
      console.warn('[FCM] VAPID Key ausente. O usuário concedeu permissão, mas '
        + 'getToken() NÃO será chamado e rmpf_fcmTokens ficará vazio. '
        + 'Configure app_config/vapid_key (campo "value") no Firestore.');
      await salvarDiag('vapid_key_ausente');
      return;
    }

    const messaging = firebase.messaging();

    // Registra (ou reaproveita) o service worker do RMPF em escopo dedicado e
    // o usa para gerar o token — garantindo que o token pertença ao SW do RMPF
    // e não ao SW do VISA na raiz da origem.
    const swReg = await _registerFcmServiceWorker();

    // getToken() retorna um token atual ou gera um novo se expirado
    const token = await messaging.getToken({ vapidKey, serviceWorkerRegistration: swReg });
    if (!token) {
      console.warn('[FCM] getToken() retornou null/vazio — token não gerado. '
        + 'rmpf_fcmTokens não será atualizado.');
      await salvarDiag('token_null');
      return;
    }

    const snap = await userRef.get();
    const data = snap.exists ? (snap.data() || {}) : {};

    // Campo exclusivo do RMPF. NÃO migra data.fcmTokens (legado, possivelmente
    // atrelado ao SW do VISA) nem data.fcm_token (campo do VISA / AUDITORIA).
    let existing = Array.isArray(data.rmpf_fcmTokens)
      ? [...new Set(data.rmpf_fcmTokens.filter(t => typeof t === 'string' && t.trim()))]
      : [];

    // Descarta o token que ESTE dispositivo havia registrado antes: ele morreu
    // junto com a PushSubscription que o gerou e só serviria para produzir um
    // envio recusado com UNREGISTERED a cada notificação.
    const tokenAnterior = _fcmTokenLocalGet();
    if (tokenAnterior && tokenAnterior !== token) {
      existing = existing.filter(t => t !== tokenAnterior);
    }

    if (!existing.includes(token)) existing.push(token);

    // Teto por usuário: ninguém usa mais que alguns aparelhos. Mantém os mais
    // recentes (o desta sessão foi para o fim da lista) e corta o resíduo
    // histórico que multiplicava os despachos de notificação — um por token.
    if (existing.length > _FCM_MAX_TOKENS) existing = existing.slice(-_FCM_MAX_TOKENS);

    // Persiste tokens sem sobrescrever os demais campos do usuário. O
    // salvarDiag('ok') abaixo regrava rmpf_notifDiag, limpando uma eventual
    // recusa anterior ('convite_recusado') de quem ativou depois pelo cabeçalho.
    await userRef.set({ rmpf_fcmTokens: existing }, { merge: true });
    _fcmTokenLocalSet(token);
    if (window.currentUser) window.currentUser.rmpf_fcmTokens = existing;

    // Mensagem recebida com o app ABERTO: o service worker entrega ao documento
    // em vez de exibir (onBackgroundMessage não roda quando há aba visível). Sem
    // um handler de foreground a notificação era simplesmente descartada — o
    // usuário com o RMPF aberto nunca via o aviso. Exibimos pelo registro do SW
    // para ficar idêntica à de background, inclusive no clique.
    _registrarHandlerForeground(messaging, swReg);

    // O botão do cabeçalho é montado pelo guard.js em paralelo a este initFCM;
    // com o token agora registrado, some com ele sem exigir recarga da página.
    const btnOptIn = document.getElementById('fcm-optin-btn');
    if (btnOptIn) _refreshFCMOptInButton(btnOptIn);

    await salvarDiag('ok');
  } catch (e) {
    console.warn('[FCM] initFCM erro:', e);
    try {
      await window.db.collection('usuarios').doc(email).set({
        rmpf_notifDiag: 'erro:' + (e && e.message ? e.message : String(e)),
      }, { merge: true });
    } catch (_) { /* noop */ }
  }
};

// ── Botão fixo "Ativar 🔔" no cabeçalho ──────────────────────────────────────
// Ponto de entrada permanente, acionado por GESTO do usuário (requisito do iOS
// para o diálogo nativo de permissão), além do banner promocional automático.
// Injetado uma única vez no .header-right (antes do botão "Sair") por
// ensureFCMOptInButton, chamado pelo guard.js após a autenticação. Assim cobre
// todas as páginas internas sem duplicar markup em cada HTML.

/**
 * Este navegador tem token do RMPF registrado?
 *
 * A permissão do navegador é da ORIGEM inteira, e visaanapolis.github.io serve o
 * VISA na raiz: quem autorizou notificações pelo VISA chega ao RMPF já em
 * 'granted'. Só a permissão, portanto, não diz nada sobre o push do RMPF — o que
 * vale é existir token em rmpf_fcmTokens (e o registro desta sessão ter dado
 * 'ok'). Sem esta checagem, um usuário 'granted' cujo getToken falhou ficava sem
 * NENHUM caminho para tentar de novo: o botão de ativar vinha oculto.
 */
function _fcmTemTokenRegistrado() {
  const u = window.currentUser || {};
  const arr = Array.isArray(u.rmpf_fcmTokens) ? u.rmpf_fcmTokens : [];
  return arr.some(t => typeof t === 'string' && t.trim());
}

/** Ícone + rótulo separados: no celular o cabeçalho mostra só o ícone
 *  (css/rmpf.css esconde .fcm-rotulo) e o texto fica no title/aria-label. */
function _fcmRotular(btn, icone, texto) {
  btn.textContent = '';
  btn.appendChild(document.createTextNode(icone));
  const r = document.createElement('span');
  r.className = 'fcm-rotulo';
  r.textContent = ' ' + texto;
  btn.appendChild(r);
  btn.title = texto;
  btn.setAttribute('aria-label', texto);
}

/** Ajusta rótulo/visibilidade do botão conforme Notification.permission. */
function _refreshFCMOptInButton(btn) {
  const p = Notification.permission;
  if (p === 'granted' && _fcmTemTokenRegistrado()) {
    btn.style.display = 'none';   // permitido E com token → nada a fazer
    return;
  }
  btn.style.display = '';
  if (p === 'denied') {
    _fcmRotular(btn, '🔕', 'Reativar notificações');
    btn.dataset.state = 'denied';
  } else if (p === 'granted') {
    // Permitido no navegador, mas sem token do RMPF: o registro falhou (rede,
    // VAPID, service worker) ou o token foi invalidado. Oferece a repescagem.
    _fcmRotular(btn, '🔔', 'Registrar notificações');
    btn.dataset.state = 'granted_sem_token';
  } else {
    _fcmRotular(btn, '🔔', 'Ativar notificações');
    btn.dataset.state = 'default';
  }
}

/**
 * Injeta (ou atualiza) o botão de opt-in de notificações no cabeçalho.
 * Idempotente: reutiliza o botão existente. Não faz nada se o dispositivo não
 * suporta Notification ou se a página não tem .header-right.
 *
 * @param {string} email  E-mail do usuário autenticado.
 */
window.ensureFCMOptInButton = function ensureFCMOptInButton(email) {
  if (!('Notification' in window)) return;
  const right = document.querySelector('.header-right');
  if (!right) return;
  let btn = document.getElementById('fcm-optin-btn');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'fcm-optin-btn';
    btn.type = 'button';
    btn.className = 'btn-logout';          // herda o estilo dos botões do header
    btn.style.marginRight = '8px';
    const logout = right.querySelector('.btn-logout');
    right.insertBefore(btn, logout || null);
    btn.addEventListener('click', () => window.fcmOptInClick(email));
  }
  _refreshFCMOptInButton(btn);
};

/**
 * Handler do clique no botão de opt-in.
 *  - Página sem o SDK de messaging (typeof firebase.messaging !== 'function'):
 *    redireciona ao dashboard, onde o SDK existe e o guard re-roda initFCM.
 *  - permission 'denied': o browser não reabre o diálogo nativo → exibe o banner
 *    de instruções de reativação por plataforma.
 *  - permission 'default': vai direto ao requestPermission (initFCM _skipPromo).
 */
window.fcmOptInClick = async function fcmOptInClick(email) {
  if (typeof firebase.messaging !== 'function') {
    window.location.href = 'dashboard.html';
    return;
  }
  const btn = document.getElementById('fcm-optin-btn');
  if (Notification.permission === 'denied') {
    await maybeShowFCMReminderBanner(true);
    return;
  }
  if (typeof window.initFCM === 'function' && email) {
    await window.initFCM(email, true);
    if (btn) _refreshFCMOptInButton(btn);
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// Contador de leituras Firestore (client-side) — alimenta o painel
// "Custo & Leituras" do admin.html do VISA (coleção metrics_reads).
//
// O Firestore não expõe ao cliente o total de leituras faturadas; este bloco
// intercepta os .get() do SDK compat e soma o snap.size de cada consulta que
// O PRÓPRIO APP faz, acumulando por dia em metrics_reads/{YYYY-MM-DD}:
//   total, page.<app_página>, col.<coleção>, ctx.<contexto> (via increment).
// Custo: só GRAVAÇÕES (~1 flush por página/60s — a cota de gravações está em
// ~8%), ZERO leituras. É uma estimativa POR BAIXO (não vê o mínimo de 1
// leitura de queries vazias, nem transações); o número oficial continua sendo
// o do console do Google Cloud. Nunca quebra a página: tudo em try/catch.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  var FLUSH_MS = 60000;
  var buf = { total: 0, col: {}, ctx: {} };
  var sessionTotal = 0;   // acumulado da sessão (mede execuções de import)
  var ctxAtual = null;    // ex.: 'import_visa' | 'ferias_sync'
  var timer = null;
  var flushing = false;

  function pageKey() {
    var p = (location.pathname.split('/').pop() || 'index.html')
      .replace(/\.html?$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_');
    return 'rmpf_' + (p || 'index');
  }
  function hojeKey() {
    var d = new Date();
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  window.rmCountReads = function (col, n) {
    n = Number(n) || 0;
    if (n <= 0) return;
    sessionTotal += n;
    buf.total += n;
    var c = String(col || 'outros');
    buf.col[c] = (buf.col[c] || 0) + n;
    if (ctxAtual) buf.ctx[ctxAtual] = (buf.ctx[ctxAtual] || 0) + n;
    if (!timer) timer = setTimeout(flush, FLUSH_MS);
  };
  window.rmSetReadContext = function (ctx) { ctxAtual = ctx || null; };
  window.rmReadsSession   = function () { return sessionTotal; };
  window.rmFlushReads     = flush;

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (flushing || !buf.total || !window.db || !window.firebase) return;
    var envio = buf;
    buf = { total: 0, col: {}, ctx: {} };
    flushing = true;
    try {
      var inc = firebase.firestore.FieldValue.increment;
      var patch = {
        total: inc(envio.total),
        page: {},
        updated_at: firebase.firestore.FieldValue.serverTimestamp(),
      };
      patch.page[pageKey()] = inc(envio.total);
      if (Object.keys(envio.col).length) {
        patch.col = {};
        Object.keys(envio.col).forEach(function (k) { patch.col[k] = inc(envio.col[k]); });
      }
      if (Object.keys(envio.ctx).length) {
        patch.ctx = {};
        Object.keys(envio.ctx).forEach(function (k) { patch.ctx[k] = inc(envio.ctx[k]); });
      }
      window.db.collection('metrics_reads').doc(hojeKey())
        .set(patch, { merge: true })
        .catch(function () { devolve(envio); })
        .finally(function () { flushing = false; });
    } catch (e) {
      devolve(envio);
      flushing = false;
    }
  }
  // Falha na gravação (regra/offline): devolve ao buffer para a próxima tentativa.
  function devolve(envio) {
    buf.total += envio.total;
    Object.keys(envio.col).forEach(function (k) { buf.col[k] = (buf.col[k] || 0) + envio.col[k]; });
    Object.keys(envio.ctx).forEach(function (k) { buf.ctx[k] = (buf.ctx[k] || 0) + envio.ctx[k]; });
    if (!timer) timer = setTimeout(flush, FLUSH_MS);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', function () { flush(); });

  // ── Intercepta os .get() do SDK compat (cobre firestore.js, guard.js,
  //    plantao-escala.js, initFCM — tudo que usa window.db) ──
  try {
    var QP = firebase.firestore.Query.prototype;
    var origQueryGet = QP.get;
    QP.get = function (opts) {
      var self = this;
      return origQueryGet.call(this, opts).then(function (snap) {
        try { window.rmCountReads(colDaQuery(self), snap.size || 0); } catch (_) {}
        return snap;
      });
    };
    var DP = firebase.firestore.DocumentReference.prototype;
    var origDocGet = DP.get;
    DP.get = function (opts) {
      var self = this;
      return origDocGet.call(this, opts).then(function (snap) {
        try { window.rmCountReads(self.parent && self.parent.id, 1); } catch (_) {}
        return snap;
      });
    };
  } catch (e) {
    console.warn('[metrics] Não foi possível interceptar leituras do Firestore:', e);
  }
  // Nome da coleção de uma Query: CollectionReference expõe .id; Query filtrada
  // só via internals (best-effort — se a estrutura mudar, cai em "outros").
  function colDaQuery(q) {
    try {
      if (q && q.id) return q.id;
      var path = q && q._delegate && q._delegate._query && q._delegate._query.path;
      if (path && path.segments && path.segments.length) return path.segments[0];
    } catch (_) {}
    return 'outros';
  }
})();
