// js/utils.js

// ── Usuário DESENVOLVEDOR (dez/2026) ─────────────────────────────────────
// As páginas fora do menu (corrige-*, diagnostico-360, simula-ferias,
// migra-email, seed-produtividade) abrem só para o desenvolvedor. O critério
// é o e-mail do mantenedor — NÃO o perfil: nem Administrador nem master:true
// abrem. Mesmo critério do protectPageDev do VISA (js/guard1.js). Usado por
// requireDev (js/guard.js) e pelas páginas com login próprio (migra-email,
// seed-produtividade).
window.RMPF_EMAIL_DESENVOLVEDOR = 'mens.agitat.molem.cns@gmail.com';
window.rmpfEhDesenvolvedor = function (email) {
  return String(email || '').toLowerCase().trim() === window.RMPF_EMAIL_DESENVOLVEDOR;
};

// ── Link cross-app para o VISA no sidebar ────────────────────────────────
// Aponta sempre para a hospedagem oficial do VISA (garrado.github.io/VISA),
// independentemente de onde o RMPF está sendo servido. O index.html do VISA
// redireciona usuário já autenticado direto para o dashboard de lá.
// Só o Android em modo PWA recebe target="_blank": lá a navegação é entregue
// ao sistema, que abre o PWA do VISA se instalado (o WebAPK captura as URLs
// do próprio escopo). O iOS não tem roteamento URL→PWA — o _blank alternava
// para o Safari; sem target, a página do VISA abre no painel interno do
// próprio app, mantendo o usuário no contexto. No navegador (qualquer
// plataforma), navegação normal na mesma guia.
function visaAppSidebarLink() {
  const url = 'https://garrado.github.io/VISA/index.html';
  let pwa = false;
  try {
    pwa = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
          window.navigator.standalone === true ||
          document.referrer.indexOf('android-app://') === 0;
  } catch (e) {}
  const android = /android/i.test(navigator.userAgent || '');
  const alvo = (pwa && android) ? ' target="_blank" rel="noopener"' : '';
  // Logo abaixo do APP VISA: portal 360 da Prefeitura (painel da Vigilância
  // Sanitária). Sistema externo — abre sempre em nova guia.
  const url360 = 'https://360.anapolis.go.gov.br/dashboard/vigilancia-sanitaria/home';
  return `<a href="${url}"${alvo} class="sidebar-link sidebar-link--app-externo"><span class="icon">🏥</span>APP VISA</a>` +
         `<a href="${url360}" target="_blank" rel="noopener" class="sidebar-link"><span class="icon">🌐</span>360</a>`;
}

// ── Lançamento 360: link da inspeção no portal 360 ───────────────────────
// Endereço da inspeção no portal 360 (opcional): só o domínio oficial, para
// o link exibido na Conferência nunca levar a outro site.
const LINK_360_PREFIXO = 'https://360.anapolis.go.gov.br/';
function insp360LinkValido(v) {
  const t = String(v || '').trim();
  if (!t.startsWith(LINK_360_PREFIXO) || /\s/.test(t)) return false;
  try { return new URL(t).host === '360.anapolis.go.gov.br'; } catch (e) { return false; }
}
function insp360LinkHtml(link) {
  if (!insp360LinkValido(link)) return '';
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return ` <a href="${esc(String(link).trim())}" target="_blank" rel="noopener noreferrer" ` +
    'title="Abrir a inspeção no portal 360" class="i360-link">🔗 360</a>';
}
// Coluna Documento (Conferência e Meus Lançamentos): no lançamento 360 com o
// PDF do 360 anexado (e ainda não apagado no fechamento), o próprio
// documento/nº abre o PDF (baixa e descompacta no navegador — abrirPdf360).
// Sem PDF, o texto de sempre. O link do portal 360 (`link_360`) não é mais
// exibido (dez/2026): o PDF anexado o substituiu.
function pdf360Disponivel(m) {
  return !!(m && m.origem === 'insp360' && m.pdf360_url && !m.pdf360_apagado_em && m.status !== 'fechado');
}
function documentoComLink360Html(m) {
  const txt = documentoComNumeroHtml(m);
  if (!pdf360Disponivel(m)) return txt;
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<a href="#" class="doc-link-360" role="button" title="Abrir o PDF do documento (360)" ` +
    `data-pdf360-url="${esc(m.pdf360_url)}" data-pdf360-gzip="${m.pdf360_gzip ? '1' : ''}">` +
    `${txt} <span aria-hidden="true">📄</span></a>`;
}
function _onDocPdf360Click(e) {
  const a = e.target && e.target.closest ? e.target.closest('a.doc-link-360[data-pdf360-url]') : null;
  if (!a) return;
  e.preventDefault();
  e.stopPropagation();
  if (typeof window.abrirPdf360 === 'function') window.abrirPdf360(a.dataset.pdf360Url, a.dataset.pdf360Gzip === '1');
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', _onDocPdf360Click, true);
}
window.documentoComLink360Html = documentoComLink360Html;
window.pdf360Disponivel = pdf360Disponivel;

// Registro rolável de mensagens (importações): acrescenta a mensagem SEM apagar
// as anteriores — o usuário rola a caixa para ler todas. Acompanha o fim só se
// o usuário não subiu para ler (não "puxa" a leitura dele de volta). `max`
// limita a quantidade guardada (as mais antigas saem), para a página não pesar.
function logRolavelAppend(el, html, max) {
  if (!el) return;
  el.classList.add('log-rolavel');
  const noFim = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  el.insertAdjacentHTML('beforeend', html);
  const lim = max || 1000;
  while (el.children.length > lim) el.removeChild(el.firstElementChild);
  if (noFim) el.scrollTop = el.scrollHeight;
}
window.logRolavelAppend = logRolavelAppend;

// Coluna OS (Conferência e Meus Lançamentos): balão "🔁 N/X" no lançamento 360
// gravado com Duração da Inspeção acima de 1 (insp360_duracao/insp360_repeticao,
// js/insp360.js). Separa o dia de inspeção previsto de um lançamento digitado
// em duplicidade. Clicar mostra a explicação (celular).
// Vocabulário (v1.59.2): "execução prevista em N dias úteis, conforme
// procedimento específico"; cada lançamento é o "dia de inspeção N de X"; o
// 1º dia é o que se edita e decide. Sem "repetição" e sem verbo no passado.
// "1 dia útil" / "N dias úteis": a Duração da Inspeção (360) é contada em dias
// úteis (sábado, domingo e feriado são pulados).
function duracaoDiasTxt(n) {
  const d = Math.trunc(Number(n)) || 1;
  return d > 1 ? `${d} dias úteis` : '1 dia útil';
}
window.duracaoDiasTxt = duracaoDiasTxt;

// "execução prevista em 5 dias úteis, conforme procedimento específico"
function execucaoPrevista360Txt(n) {
  return `execução prevista em ${duracaoDiasTxt(n)}, conforme procedimento específico`;
}
window.execucaoPrevista360Txt = execucaoPrevista360Txt;

// Descrição do lançamento: os do 360 gravados antes da v1.59.2 terminam em
// "(repetição N/X)"; na tela aparecem como "(dia de inspeção N de X)".
function descricaoLancamentoTxt(m) {
  return String((m && m.descricao) || '')
    .replace(/\(repetição (\d+)\/(\d+)\)\s*$/, '(dia de inspeção $1 de $2)');
}
window.descricaoLancamentoTxt = descricaoLancamentoTxt;

function duracao360Html(m) {
  const dur = Number(m && m.insp360_duracao);
  if (!m || m.origem !== 'insp360' || !(dur > 1)) return '';
  const rep = Math.min(Math.max(Number(m.insp360_repeticao) || 1, 1), dur);
  const insp = m.insp360_numero || m.controle || '';
  const txt = `Inspeção ${insp}${m.os_numero ? ' (OS ' + m.os_numero + ')' : ''} com ${execucaoPrevista360Txt(dur)}. ` +
    `Este lançamento corresponde ao dia de inspeção ${rep} de ${dur}, com um lançamento por dia útil ` +
    'de execução — não se trata de lançamento em duplicidade.';
  return ` <span class="badge duracao360" title="${escHtml(txt)}" aria-label="${escHtml(txt)}" ` +
    `onclick="alert(this.title)" role="button" tabindex="0">🔁 ${rep}/${dur}</span>`;
}
window.duracao360Html = duracao360Html;

// Dia de inspeção subsequente (2º em diante) da Duração da Inspeção: segue o
// lançamento do 1º dia (insp360_repeticao 1). Só o 1º dia é editado,
// excluído, aceito ou homologado; a decisão e a edição se estendem aos demais.
function ehRepeticao360(m) {
  return !!m && m.origem === 'insp360' && Number(m.insp360_repeticao) > 1;
}
// Id do 1º dia: o do dia subsequente sem o sufixo _rN (firestore.js › insp360DocId).
function idOriginal360(m) {
  return String((m && m.id) || '').replace(/_r\d+$/, '');
}
function repeticaoSegueHtml(m, extra) {
  if (!ehRepeticao360(m)) return '';
  const dt = m.insp360_data_documento ? fmtData(m.insp360_data_documento) : '';
  const txt = `Dia de inspeção ${Number(m.insp360_repeticao)} de ${Number(m.insp360_duracao) || '?'} da inspeção ` +
    `${m.insp360_numero || m.controle || ''}, vinculado ao lançamento do 1º dia de inspeção${dt ? ' (' + dt + ')' : ''}. ` +
    'Edição, exclusão, aceite e homologação são feitos somente no 1º dia e se estendem a todos os dias de inspeção.';
  return `<span class="repeticao-segue" title="${escHtml(txt)}">🔁 Segue o 1º dia${dt ? ' (' + escHtml(dt) + ')' : ''}</span>` +
    (extra || '');
}
window.ehRepeticao360 = ehRepeticao360;
window.idOriginal360 = idOriginal360;
window.repeticaoSegueHtml = repeticaoSegueHtml;
window.insp360LinkValido = insp360LinkValido;
window.insp360LinkHtml = insp360LinkHtml;

const TABELA_PONTUACAO = [
  { item: 1,  complexidade: "Alta",  pontos: 48, descricao: "Vistoria ou atendimento a denúncia por estabelecimento" },
  { item: 2,  complexidade: "Média", pontos: 12, descricao: "Vistoria ou atendimento a denúncia por estabelecimento" },
  { item: 3,  complexidade: "Baixa", pontos: 6,  descricao: "Vistoria ou atendimento a denúncia por estabelecimento" },
  { item: 4,  complexidade: "Alta",  pontos: 24, descricao: "Análise de projeto arquitetônico por estabelecimento" },
  { item: 5,  complexidade: "Média", pontos: 12, descricao: "Análise de projeto arquitetônico por estabelecimento" },
  { item: 6,  complexidade: "—",     pontos: 48, descricao: "Plantão fiscal (não cumulativo com pontuação de vistorias realizadas)" },
  { item: 7,  complexidade: "—",     pontos: 12, descricao: "Coleta de amostra para análise em laboratório oficial por coleta" },
  { item: 8,  complexidade: "—",     pontos: 12, descricao: "Manifestação do fiscal autuante por peça" },
  { item: 9,  complexidade: "—",     pontos: 24, descricao: "Participação, preparação e/ou apresentação de cursos, palestras, encontros e eventos similares" },
  { item: 10, complexidade: "Alta",  pontos: 48, descricao: "Elaboração de relatório técnico de inspeção por estabelecimento (não cumulativo com vistoria)" },
  { item: 11, complexidade: "Média", pontos: 12, descricao: "Elaboração de relatório técnico de inspeção por estabelecimento" },
  { item: 12, complexidade: "Baixa", pontos: 6,  descricao: "Elaboração de relatório técnico de inspeção por estabelecimento" },
  { item: 13, complexidade: "Alta",  pontos: 48, descricao: "Elaboração de relatório técnico harmonizado conforme diretrizes SNVS" },
  { item: 14, complexidade: "—",     pontos: 48, descricao: "Serviços técnicos no âmbito da VISA, requisitados pela chefia por dia de serviço" },
  { item: 15, complexidade: "—",     pontos: 48, descricao: "Operações fiscais não previstas e/ou situações extraordinárias" },
  { item: 16, complexidade: "—",     pontos: 2,  descricao: "Certidão" },
  // Análise de RPA (Registro de Produto Alimentício) — decisão da gerência
  // (16/12/2026): tipo próprio, 48 pts fixos, embasado no item 17 do Anexo VII.
  { item: 17, complexidade: "—",     pontos: 48, descricao: "Análise de RPA (Registro de Produto Alimentício)" },
];

// ── Exceções de complexidade do Decreto 49.723/2023 (ANEXO VII, item C) ──
// A complexidade segue a LC 377/2018 (refletida no cnae.csv do VISA), SALVO
// estes CNAEs, reclassificados expressamente pelo decreto:
//   C.1 → média complexidade | C.2 → baixa complexidade
// A chave é o CNAE só com dígitos (ex.: "4639-7/02" → "4639702").
const EXCECOES_COMPLEXIDADE_DECRETO = {
  '4639702': 'Média',  // C.1
  '3831901': 'Média',  // C.1
  '3831999': 'Média',  // C.1
  '3832700': 'Média',  // C.1
  '3839499': 'Média',  // C.1
  '8630503': 'Baixa',  // C.2
};

// Retorna a complexidade imposta pelo decreto para o CNAE, ou null quando não há
// exceção (mantém-se então a classificação da fonte — cnae.csv/Firestore).
function complexidadeDecreto(cnae) {
  const norm = String(cnae || '').replace(/\D/g, '');
  return EXCECOES_COMPLEXIDADE_DECRETO[norm] || null;
}

// ── CNAE de enquadramento indicado pelo fiscal ──
// Subclasse 9999-9/99 do cnae.csv do VISA ("Atividades de Alta Complexidade —
// RDC nº 153/2017 / IN 66/2020 / Lei 13.874/2019 / Lei 11.598/2007 / Resolução
// CGSIM 62/2020", equipe AO, complexidade ALTA). Não é código sem classificação:
// é o enquadramento que o próprio fiscal escolhe no WCVS quando entende que a
// atividade é de alta complexidade por força dessas normas. Pontua como qualquer
// outra alta — o que muda é o critério de homologação, que a gerência precisa
// conferir com mais atenção. A chave é o CNAE só com dígitos, mesmo padrão de
// complexidadeDecreto acima, para não depender da formatação da subclasse.
const CNAE_ALTA_INDICADA = '9999999';

function cnaeAltaIndicada(m) {
  if (!m || !m.visa_cnae) return false;
  return String(m.visa_cnae).replace(/\D/g, '') === CNAE_ALTA_INDICADA;
}

const TIPOS_ATIVIDADE = [
  { id: 1,  codigo: "VIS", nome: "Vistoria ou atendimento a denúncia",               itensPontuacao: [1, 2, 3],    somenteCsv: true  },
  { id: 2,  codigo: "ARQ", nome: "Análise de projeto arquitetônico",                  itensPontuacao: [4, 5],       somenteCsv: true  },
  { id: 3,  codigo: "PLT", nome: "Plantão fiscal",                                    itensPontuacao: [6]          },
  { id: 4,  codigo: "COL", nome: "Coleta de amostra para laboratório",                itensPontuacao: [7],          somenteCsv: true  },
  { id: 5,  codigo: "MAN", nome: "Manifestação do fiscal autuante",                   itensPontuacao: [8],          somenteCsv: true  },
  { id: 6,  codigo: "CUR", nome: "Curso, palestra, evento ou encontro VISA",          itensPontuacao: [9]          },
  { id: 7,  codigo: "REL", nome: "Elaboração de relatório técnico de inspeção",       itensPontuacao: [10, 11, 12], somenteCsv: true  },
  { id: 8,  codigo: "RLH", nome: "Relatório técnico harmonizado (SNVS)",              itensPontuacao: [13],         somenteCsv: true  },
  { id: 9,  codigo: "SRV", nome: "Serviços técnicos requisitados pela chefia",        itensPontuacao: [14]         },
  { id: 10, codigo: "OPF", nome: "Operações fiscais não previstas / extraordinárias", itensPontuacao: [15]         },
  { id: 11, codigo: "CER", nome: "Certidão",                                          itensPontuacao: [16],         somenteCsv: true  },
  { id: 12, codigo: "RPA", nome: "Análise de RPA",                                    itensPontuacao: [17],         somenteCsv: true  },
];

const MESES = [
  "Janeiro","Fevereiro","Março","Abril","Maio","Junho",
  "Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"
];

function fmtData(d) {
  if (!d) return '—';
  if (typeof d === 'string' && d.includes('-')) {
    const [y, m, day] = d.split('-');
    return `${day}/${m}/${y}`;
  }
  if (d && d.toDate) d = d.toDate();
  if (d instanceof Date) {
    const dd = String(d.getDate()).padStart(2,'0');
    const mm = String(d.getMonth()+1).padStart(2,'0');
    return `${dd}/${mm}/${d.getFullYear()}`;
  }
  return String(d);
}

function nomeCurto(nome) {
  if (!nome) return '—';
  const parts = nome.trim().split(/\s+/);
  if (parts.length <= 2) return nome;
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

// ── Vocabulário único da situação do lançamento (glossário da revisão de
// redação, v1.61.0). O banco guarda o valor técnico (`status`); a tela mostra
// sempre o rótulo abaixo, igual para o fiscal e para a gerência.
const _SITUACAO_LANC = {
  rascunho:              ['badge-rascunho',        'Rascunho'],
  enviado:               ['badge-enviado',         'Aguardando homologação'],
  pendente:              ['badge-pendente',        'Aguardando autorização'],
  'pendente-fiscal':     ['badge-pendente-fiscal', 'Aguardando autorização'],
  'aguarda-autorizacao': ['badge-pendente-fiscal', 'Aguardando autorização'],
  aceito:                ['badge-aceito',          'Homologado'],
  homologado:            ['badge-aceito',          'Homologado'],
  recusado:              ['badge-recusado',        'Devolvido'],
  devolvido:             ['badge-recusado',        'Devolvido'],
  fechado:               ['badge-fechado',         'Competência fechada'],
  reaberto:              ['badge-reaberto',        'Em nova conferência'],
  reconferencia:         ['badge-reaberto',        'Em nova conferência'],
  cvs:                   ['badge-cvs',             'CVS'],
  manual:                ['badge-manual',          'Lançado no RMPF'],
};

// Rótulo da situação do lançamento; valor desconhecido → "—" (nunca o valor cru).
function rotuloSituacao(status) {
  const e = _SITUACAO_LANC[status];
  return e ? e[1] : '—';
}

function badge(type) {
  const [cls, label] = _SITUACAO_LANC[type] || ['badge-rascunho', '—'];
  return `<span class="badge ${cls}">${label}</span>`;
}

// Situação da ocorrência (afastamento): decisão da gerência.
function rotuloSituacaoOcorrencia(status) {
  return { pendente: 'Em análise', aceito: 'Deferida', recusado: 'Indeferida' }[status] || '—';
}

// Nome por extenso do tipo de atividade (fonte única: TIPOS_ATIVIDADE).
// Aceita o código (VIS, OPF…) ou o id numérico; desconhecido → o próprio valor.
function rotuloTipoAtividade(codigo, reserva) {
  const t = TIPOS_ATIVIDADE.find(x => x.codigo === codigo || (typeof codigo === 'number' && x.id === codigo));
  return t ? t.nome : (reserva || codigo || '—');
}

// Competência por extenso: "dezembro/2026"; curta: "dez/2026".
function fmtCompetencia(mes, ano, curto) {
  const nome = (MESES[Number(mes) - 1] || String(mes)).toLowerCase();
  return `${curto ? nome.slice(0, 3) : nome}/${ano}`;
}

// Célula de Status das tabelas de lançamentos (Conferência, Meus Lançamentos):
// o selo do status numa linha e, abaixo, os ícones/avisos em fila com quebra,
// para que vários sinais não se amontoem nem empurrem a coluna.
function statusCelulaHtml(badgeHtml, iconesHtml) {
  const icones = String(iconesHtml || '').trim();
  return `<div class="status-cel">${badgeHtml}` +
    (icones ? `<span class="status-icones">${icones}</span>` : '') + `</div>`;
}
window.statusCelulaHtml = statusCelulaHtml;

// Link compacto para abrir o anexo (📎 PDF / 🖼️ IMG).
function anexoLinkHtml(m) {
  if (!m || !m.anexo_url) return '';
  const nome = m.anexo_nome || 'arquivo';
  const ext = nome.toLowerCase().includes('.') ? nome.toLowerCase().split('.').pop() : '';
  const isImagem = ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext);
  return `<a href="${escHtml(m.anexo_url)}" target="_blank" rel="noopener" class="anexo-link"` +
    ` title="Abrir anexo: ${escHtml(nome)}" aria-label="Abrir anexo: ${escHtml(nome)}">` +
    `${isImagem ? '🖼️ Imagem' : '📎 PDF'}</a>`;
}
window.anexoLinkHtml = anexoLinkHtml;

function alerta(type, content) {
  const icons = { warn: '⚠️', info: 'ℹ️', danger: '🚨', ok: '✅' };
  const icon = icons[type] || 'ℹ️';
  return `<div class="alert alert-${type}"><span class="alert-icon">${icon}</span><div>${content}</div></div>`;
}

// Mensagem de erro para o usuário (v1.62.0): o detalhe técnico (e.message,
// em geral em inglês) vai para o console; na tela, uma frase padrão com o
// próximo passo. Erros de negócio — lançados de propósito com texto em
// português (`e.campo` das validações ou `e.negocio`) — passam como estão.
function msgErro(acao, e) {
  if (e && (e.campo || e.negocio) && e.message) return String(e.message);
  try { if (typeof console !== 'undefined') console.error('[RMPF] ' + acao + ':', e); } catch (_) {}
  return `Não foi possível ${acao}. Verifique a conexão e tente novamente. ` +
    `Se o problema persistir, procure a gerência.`;
}

// Variante das telas técnicas (Parametrização e ferramentas): mantém o detalhe,
// identificado como tal.
function msgErroTecnico(acao, e) {
  const det = e && (e.message || e.code) ? String(e.message || e.code) : '';
  try { if (typeof console !== 'undefined') console.error('[RMPF] ' + acao + ':', e); } catch (_) {}
  return `Não foi possível ${acao}.` + (det ? ` Detalhe técnico: ${det}` : '');
}

function mesAnoLabel(mes, ano) {
  return fmtCompetencia(mes, ano);
}

/** Escape a string for safe HTML insertion */
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Normaliza a complexidade armazenada (que pode vir como "alta"/"ALTA"/"Média"/…)
// para exibição padronizada. Retorna '—' quando não se aplica.
function formatComplexidade(c) {
  const n = String(c || '').trim().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (n === 'alta')  return 'Alta';
  if (n === 'media') return 'Média';
  if (n === 'baixa') return 'Baixa';
  return '—';
}

// Célula HTML da coluna "Complexidade". Quando o lançamento foi reclassificado
// pelo Decreto 49.723/2023 (campo complexidade_decreto), acrescenta o ícone ⚖️
// com tooltip mostrando "origem → atual".
function complexidadeHtml(m) {
  const c = formatComplexidade(m && m.complexidade);
  if (c === '—') return '—';
  if (m && m.complexidade_decreto && m.complexidade_origem) {
    const orig = formatComplexidade(m.complexidade_origem);
    return `${c} <span class="cx-decreto" style="cursor:help;opacity:.55;font-size:.85em" ` +
      `title="Complexidade reclassificada pela tabela de pontuação: ${orig} → ${c}">ⓘ</span>`;
  }
  return c;
}

// ── Dispositivo legal que embasa cada item de pontuação ──
// Chave: item_pontuacao interno; valor: número do item no ANEXO VII do Decreto 49.723/2023.
const _ITEM_PONTUACAO_TO_DECRETO = {
  1: 1,  2: 2,  3: 3,        // VIS por complexidade
  4: 7,  5: 8,               // ARQ por complexidade
  6: 9,                      // PLT
  7: 10,                     // COL
  8: 11,                     // MAN
  9: 12,                     // CUR
  10: 13, 11: 14, 12: 15,    // REL por complexidade
  13: 16,                    // RLH
  14: 17,                    // SRV
  15: 18,                    // OPF
  16: 19,                    // CER
  17: 17,                    // RPA (serviços técnicos — decisão da gerência, 16/12/2026)
};

// Retorna o texto do dispositivo legal que embasa (ou rejeita) a pontuação do lançamento.
// pontos: necessário para detectar os itens 5/6 (alimentação por área: 16 e 8 pts) e para
// distinguir pontuação zerada (sem base legal a corroborar, salvo rejeição conhecida).
// duplaReducao: true quando o item E.2 foi aplicado (média/baixa em dupla fiscal).
// itemDecretoOverride: item do Anexo VII já resolvido pelo chamador, usado em dois casos:
//   (a) pontos === 0 por não cumulatividade — cita o item que REJEITA (ex.: 9, 13, 18),
//       já que o item produtivo (itemPontuacao) não corrobora pontuação nenhuma aqui;
//   (b) pontos === 48 numa vistoria de alimentação de alta complexidade (item 4), caso
//       ambíguo com o item 1 genérico que os valores 8/16 (itens 6/5) não cobrem.
function dispositivoLegal(itemPontuacao, pontos, duplaReducao, itemDecretoOverride) {
  if (pontos === 0) {
    return itemDecretoOverride
      ? `Item ${itemDecretoOverride} do Anexo VII do Decreto 49.723/2023 (não cumulativo — pontuação zerada)`
      : null;
  }
  if (itemDecretoOverride) {
    let textoOverride = `Item ${itemDecretoOverride} do Anexo VII do Decreto 49.723/2023`;
    if (duplaReducao) textoOverride += ' combinado com a letra E.2 do Anexo VII do Decreto 49.723/2023';
    return textoOverride;
  }
  if (itemPontuacao === 1 && pontos === 8)  return 'Item 6 do Anexo VII do Decreto 49.723/2023';
  if (itemPontuacao === 1 && pontos === 16) return 'Item 5 do Anexo VII do Decreto 49.723/2023';
  const decretoItem = _ITEM_PONTUACAO_TO_DECRETO[itemPontuacao];
  if (!decretoItem) return null;
  let texto = `Item ${decretoItem} do Anexo VII do Decreto 49.723/2023`;
  // E.2 é LETRA do Anexo VII (redução por dupla ou trio), não item (v1.63.0).
  if (duplaReducao) texto += ' combinado com a letra E.2 do Anexo VII do Decreto 49.723/2023';
  return texto;
}

// ── Tipos de ocorrência = hipóteses do Art. 11 da LC 548/2023 ──
// Fonte única: alimenta o dropdown de ocorrencias.html (só os `manual:true`, na
// ordem dos incisos), o label de exibição e o dispositivo_legal (inciso exato).
//   - Inciso I (Férias) é sincronizado automaticamente do VISA → fora do dropdown
//     manual, mas mantido aqui para renderizar/embasar as ocorrências criadas.
//   - `licenca_premio_pre_lc548` (obs "Licença-prêmio anterior LC 548" na escala
//     do VISA) também é sincronizada e se comporta como férias: mesmo rateio de
//     produtividade. Não é hipótese do Art. 11 — o período concessivo é anterior
//     à LC 548/2023 (que retirou a produtividade da licença-prêmio), por isso o
//     `dispositivo` é próprio em vez do inciso.
//   - `afastamento_legal`/`outros` (caput) são LEGADOS: mantidos só para exibir/
//     embasar ocorrências antigas; NÃO aparecem no dropdown (sem a opção "outros").
const TIPOS_OCORRENCIA = [
  { tipo: 'ferias',            inciso: 'inciso I',    label: 'Férias',                                       manual: false },
  { tipo: 'licenca_premio_pre_lc548', inciso: null,   label: 'Licença-prêmio anterior à LC 548',             manual: false,
    dispositivo: 'Licença-prêmio com período concessivo anterior à Lei Complementar nº 548/2023 — direito adquirido ao pagamento da produtividade' },
  { tipo: 'casamento',         inciso: 'inciso II',   label: 'Casamento',                                    manual: true  },
  { tipo: 'luto',              inciso: 'inciso III',  label: 'Luto por falecimento de familiar',             manual: true  },
  { tipo: 'juri',              inciso: 'inciso IV',   label: 'Convocação para o Tribunal do Júri',           manual: true  },
  { tipo: 'licenca_medica',    inciso: 'inciso V',    label: 'Licença para tratamento da própria saúde',     manual: true  },
  { tipo: 'licenca_familia',   inciso: 'inciso VI',   label: 'Licença por doença em pessoa da família',      manual: true  },
  { tipo: 'licenca_gestante',  inciso: 'inciso VII',  label: 'Licença gestante / maternidade',               manual: true  },
  { tipo: 'paternidade',       inciso: 'inciso VIII', label: 'Nascimento de filho(a) — licença-paternidade', manual: true  },
  { tipo: 'adocao',            inciso: 'inciso IX',   label: 'Adoção de criança',                            manual: true  },
  { tipo: 'cargo_comissao',    inciso: 'inciso X',    label: 'Exercício de cargo em comissão',               manual: true  },
  // Legado (fora do dropdown; só exibição/embasamento de registros antigos):
  { tipo: 'afastamento_legal', inciso: 'caput',       label: 'Outros afastamentos funcionais imperativos',   manual: false },
  { tipo: 'outros',            inciso: 'caput',       label: 'Outros afastamentos funcionais imperativos',   manual: false },
];

const _TIPO_OCR_LABELS = {};
const _TIPO_OCR_TO_DISPOSITIVO = {};
TIPOS_OCORRENCIA.forEach(t => {
  _TIPO_OCR_LABELS[t.tipo] = t.label;
  _TIPO_OCR_TO_DISPOSITIVO[t.tipo] = t.dispositivo
    || `Art. 11, ${t.inciso}, da Lei Complementar nº 548/2023`;
});

function labelOcorrencia(tipo) {
  return _TIPO_OCR_LABELS[tipo] || tipo;
}

function dispositivoLegalOcorrencia(tipo) {
  return _TIPO_OCR_TO_DISPOSITIVO[tipo] || 'Art. 11 da Lei Complementar nº 548/2023';
}

// ─────────────────────────────────────────────────────────────
// Rateio de pontos de ocorrência por dia útil (evita ultrapassar
// o teto mensal de 1000 pontos quando o período cobre um mês inteiro)
// ─────────────────────────────────────────────────────────────
const FERIADOS_NACIONAIS_FIXOS_MMDD = ['01-01','04-21','05-01','09-07','10-12','11-02','11-15','12-25'];
const MEDIA_PRODUTIVIDADE_OCORRENCIA = 1000; // placeholder até existir média real do fiscal

// ── Feriados móveis (derivados da Páscoa) ──
// Carnaval, Sexta-feira Santa e Corpus Christi mudam de data todo ano e
// `data/feriados.csv` só lista o ano corrente. Derivá-los da Páscoa mantém o
// cálculo de dia útil correto em qualquer ano, mesmo antes de o CSV ser
// atualizado. Algoritmo de Meeus/Butcher (calendário gregoriano), em UTC para
// não depender do fuso do navegador.
function _domingoDePascoa(ano) {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, dia));
}

function _isoUTC(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
}

function _somaDiasUTC(d, dias) {
  const r = new Date(d.getTime());
  r.setUTCDate(r.getUTCDate() + dias);
  return r;
}

// Dia seguinte a uma data ISO (aritmética em UTC, imune a horário de verão).
function _proximoDiaISO(dataISO) {
  return _isoUTC(_somaDiasUTC(new Date(dataISO + 'T00:00:00Z'), 1));
}

const _feriadosMoveisCache = new Map();

// Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi do ano.
// Carnaval e Corpus Christi são ponto facultativo — tratados como não úteis,
// igual ao que o `data/feriados.csv` já faz.
function feriadosMoveisNacionais(ano) {
  if (!_feriadosMoveisCache.has(ano)) {
    const pascoa = _domingoDePascoa(ano);
    _feriadosMoveisCache.set(ano, new Set([
      _isoUTC(_somaDiasUTC(pascoa, -48)), // Carnaval — segunda-feira
      _isoUTC(_somaDiasUTC(pascoa, -47)), // Carnaval — terça-feira
      _isoUTC(_somaDiasUTC(pascoa, -2)),  // Sexta-feira Santa
      _isoUTC(_somaDiasUTC(pascoa, 60)),  // Corpus Christi
    ]));
  }
  return _feriadosMoveisCache.get(ano);
}

// Fetch memoizado: `data/feriados.csv` é estático e consultado por várias
// telas (rateio de ocorrência, alerta de prazo). O Set resolvido fica em
// `_feriadosCache` para permitir a checagem SÍNCRONA na renderização das
// tabelas (ver `prazoWarningHtml`).
let _feriadosPromise = null;
let _feriadosCache = null;

async function carregarFeriadosMunicipais() {
  if (!_feriadosPromise) {
    _feriadosPromise = (async () => {
      try {
        const resp = await fetch('data/feriados.csv');
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const texto = await resp.text();
        const linhas = texto.trim().split('\n').slice(1);
        const set = new Set(linhas.map(l => l.split(',')[0].trim()).filter(Boolean));
        _feriadosCache = set;
        return set;
      } catch (e) {
        console.warn('Não foi possível carregar data/feriados.csv — feriados municipais não serão considerados:', e);
        _feriadosPromise = null; // permite nova tentativa numa chamada futura
        return new Set();
      }
    })();
  }
  return _feriadosPromise;
}

// Set de feriados municipais já carregado, ou null se o fetch ainda não
// terminou (nunca dispara requisição — é o caminho síncrono da renderização).
function feriadosEmCache() {
  return _feriadosCache;
}

function ehDiaUtil(dataISO, feriadosSet) {
  if (!dataISO) return false;
  const d = new Date(dataISO + 'T12:00:00');
  if (d.getDay() === 0 || d.getDay() === 6) return false;
  if (FERIADOS_NACIONAIS_FIXOS_MMDD.includes(dataISO.slice(5))) return false;
  if (feriadosMoveisNacionais(Number(dataISO.slice(0, 4))).has(dataISO)) return false;
  return !(feriadosSet && feriadosSet.has(dataISO));
}

// ── Prorrogação de prazo para o próximo dia útil ──
// Prazo que vence em sábado, domingo ou feriado prorroga-se para o primeiro
// dia útil seguinte (art. 224, §1º, do CPC, aplicado por analogia ao processo
// administrativo): prazo no sábado cumprido na segunda-feira está EM DIA.
function prazoEfetivo(prazoISO, feriadosSet) {
  if (!prazoISO || !/^\d{4}-\d{2}-\d{2}$/.test(prazoISO)) return prazoISO || '';
  let iso = prazoISO;
  // O limite evita laço infinito caso alguma data inválida escape do regex.
  for (let i = 0; i < 30 && !ehDiaUtil(iso, feriadosSet); i++) iso = _proximoDiaISO(iso);
  return iso;
}

// Regra única de "cumprida fora do prazo", usada tanto na importação
// (visa-import.js; sim-import.js até a v1.58.0) quanto na exibição do alerta.
function cumpridoForaDoPrazo(prazoISO, cumprimentoISO, feriadosSet) {
  if (!prazoISO || !cumprimentoISO) return false;
  return cumprimentoISO > prazoEfetivo(prazoISO, feriadosSet);
}

function diasUteisNoMes(mes, ano, feriadosSet) {
  const diasNoMes = new Date(ano, mes, 0).getDate();
  let count = 0;
  for (let dia = 1; dia <= diasNoMes; dia++) {
    const iso = `${ano}-${String(mes).padStart(2,'0')}-${String(dia).padStart(2,'0')}`;
    if (ehDiaUtil(iso, feriadosSet)) count++;
  }
  return count;
}

// ─────────────────────────────────────────────────────────────
// Períodos de ocorrência (compartilhado entre o lançamento manual
// de ocorrencias.html e a sincronização automática de férias)
// ─────────────────────────────────────────────────────────────

/**
 * Retorna objeto agrupado por "mes-ano" com os dias (ISO) da ocorrência.
 * Lida corretamente com ocorrências que cruzam a virada do mês.
 */
function diasDaOcorrenciaPorMes(dataInicio, dataFim) {
  const fim = dataFim || dataInicio;
  const result = {};
  const cur = new Date(dataInicio + 'T12:00:00');
  const end = new Date(fim + 'T12:00:00');
  while (cur <= end) {
    const iso = cur.toISOString().split('T')[0];
    const mes = cur.getMonth() + 1;
    const ano = cur.getFullYear();
    const key = `${mes}-${ano}`;
    if (!result[key]) result[key] = { mes, ano, dias: [] };
    result[key].dias.push(iso);
    cur.setDate(cur.getDate() + 1);
  }
  return result;
}

/**
 * Verifica se dois períodos [aIni..aFim] e [bIni..bFim] se sobrepõem.
 * Datas em ISO (YYYY-MM-DD); quando não há fim, considera-se o próprio início.
 */
function periodosSeSobrepoem(aIni, aFim, bIni, bFim) {
  const a1 = aIni, a2 = aFim || aIni;
  const b1 = bIni, b2 = bFim || bIni;
  return a1 <= b2 && b1 <= a2;
}

// Arredonda para 2 casas decimais, eliminando o ruído de ponto flutuante que
// aparece ao somar valores como 45.45 várias vezes (ex.: "636.3000000000001").
function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Formata pontos para exibição: decimais só quando existem (até 2 casas, sem
 * zero à direita) — 45 · 45.45 · 636.3 · 2.67. Valor inteiro sai sem ".00".
 * Só exibição: os cálculos seguem com round2 (js/calculo.js).
 */
// Pontuação para exibição no padrão brasileiro: vírgula decimal e ponto de
// milhar (45,45 · 1.000 · 12,5). Só para exibição — nunca reler este texto
// como número.
function formatPontos(n) {
  const v = Number(round2(n).toFixed(2)) || 0; // NaN e -0 → 0
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

// ── Regra de produtividade — fiscais de 30 horas semanais ──────────────
// Carga horária reduzida (30h em vez de 40h) dá direito a pontuação
// proporcionalmente maior por atividade (fator 40/30). Lista fixa: situação
// imutável, não depende de cadastro no admin nem do sistema VISA.
const FATOR_30H = 40 / 30; // ≈ 1.3333...

const FISCAIS_30H = new Set([
  'ariannefvieira@hotmail.com',
  'edsonarantes@anapolis.go.gov.br',
  'geraldoedsonrosa@gmail.com',
  'joseluizribeiro22@gmail.com',
  'juliocteles@anapolis.go.gov.br',
  'kamillarolim@gmail.com',
  'marciorodovalho@anapolis.go.gov.br',
  'santosrat@gmail.com',
  'silviamarques@anapolis.go.gov.br',
  'tathnut@hotmail.com',
]);

function ehFiscal30h(email) {
  return FISCAIS_30H.has(String(email || '').trim().toLowerCase());
}

// ── Conferência lista fixa × cadastro (dez/2026, etapa 1) ──────────────
// A lista FISCAIS_30H vai dar lugar ao campo `turno` do cadastro
// (usuarios.turno = 'mat30' | 'vesp30' | 'f40', editado no admin do VISA).
// Antes da troca, a Parametrização mostra as duas fontes lado a lado; esta
// função só COMPARA — não participa de nenhum cálculo de pontos.
const TURNOS_30H = ['mat30', 'vesp30'];
function compararFiscais30h(usuarios, listaFixa) {
  const norm = (e) => String(e || '').trim().toLowerCase();
  const fixa = new Set(Array.from(listaFixa || []).map(norm).filter(Boolean));
  const porEmail = new Map();
  for (const u of (usuarios || [])) {
    const e = norm(u.email || u.id);
    if (e) porEmail.set(e, u);
  }
  const item = (e) => {
    const u = porEmail.get(e);
    return { email: e, nome: u ? (u.nome || e) : e, turno: u ? (u.turno || '') : '',
             grupo: u ? (u.grupo || '') : '', perfil: u ? (u.perfil || '') : '',
             semCadastro: !u };
  };
  const porNome = (a, b) => a.nome.localeCompare(b.nome);
  const cadastro30h = [...porEmail.keys()]
    .filter(e => TURNOS_30H.includes(porEmail.get(e).turno)).map(item).sort(porNome);
  const noCadastro = new Set(cadastro30h.map(i => i.email));
  const soLista = [...fixa].filter(e => !noCadastro.has(e)).map(item).sort(porNome);
  const soCadastro = cadastro30h.filter(i => !fixa.has(i.email));
  return { cadastro30h, soLista, soCadastro, totalLista: fixa.size,
           iguais: soLista.length === 0 && soCadastro.length === 0 };
}

// Aplica o fator 40/30 aos pontos de um fiscal de 30h, quando a regra
// estiver ativa (flag de Parametrização). `pontos` é o valor requerido
// (tabela); o retorno já vem arredondado em 2 casas.
function pontosComFator30h(pontos, email, regraAtiva) {
  const base = Number(pontos) || 0;
  if (regraAtiva && ehFiscal30h(email)) return round2(base * FATOR_30H);
  return round2(base);
}

// ── Taxa diária do lançamento de ocorrência ────────────────────────────
// Fonte ÚNICA da regra, compartilhada pelo aceite (aceitarOcorrencia,
// js/firestore.js), pela ferramenta "Converter Ocorrências Aceitas em Pontos"
// (parametrizacao.html) e espelhada no backfill em Python
// (.github/scripts/backfill_ocorrencia_pontos.py). Antes a fórmula estava
// copiada nos três lugares e só um deles aplicava o fator 30h — foi assim que
// uma mesma ocorrência rendeu 45,45/dia em julho e 63,49/dia em agosto.
//
// O fator 30h (FATOR_30H / pontosComFator30h) NÃO se aplica aqui: os
// MEDIA_PRODUTIVIDADE_OCORRENCIA pontos rateados já são o TETO MENSAL
// (teto_pv, js/calculo.js), não uma pontuação por atividade. Multiplicar um
// teto por 40/30 faria o mês cheio de afastamento render 1.333 pts, que a
// apuração corta em 1.000 de volta — o fiscal de 30h ganharia no afastamento
// parcial e nada no mês inteiro.
//
// `memoria` é a explicação do número, gravada na descrição do lançamento para
// que fiscal e administrador consigam auditar "por que 45,45?" sem recorrer
// ao código.
function taxaDiariaOcorrencia(mes, ano, feriadosSet) {
  const totalUteis = diasUteisNoMes(mes, ano, feriadosSet);
  const taxa = totalUteis > 0
    ? round2(MEDIA_PRODUTIVIDADE_OCORRENCIA / totalUteis)
    : 0;
  const memoria = `${MEDIA_PRODUTIVIDADE_OCORRENCIA} pts ÷ ${totalUteis} dias úteis de `
    + `${mesAnoLabel(mes, ano)} = ${formatPontos(taxa)} pt/dia útil`;
  return { taxa, totalUteis, memoria };
}

// ── Homologação conjunta: pontuação replicada aos demais participantes ──
// A inspeção é uma só, mas o valor correto varia por lançamento: o fator 30h é
// do fiscal e a não cumulatividade (plantão/OPF/relatório de alta no mesmo dia)
// pode ter zerado um participante e não o outro. Copiar o número digitado para
// todos, portanto, erraria os dois casos.
// A replicação é PROPORCIONAL: o que o administrador decide é o quanto do valor
// padrão daquele documento ele homologa, e essa mesma proporção vale para cada
// participante sobre a base dele. Mantendo o padrão (fator 1) cada um recebe o
// próprio valor; alvo zerado continua zerado; cortando pela metade, todos caem
// pela metade. Padrão zero (Plantão Fiscal) não tem proporção a extrair — segue
// a base de cada um, que também é zero.
function pontosHomologadosReplicados(docAberto, valorDigitado, alvo, regra30hAtiva) {
  const padraoAberto = pontosComFator30h(
    (docAberto || {}).pontos, (docAberto || {}).fiscal_email, regra30hAtiva);
  const fator = padraoAberto > 0 ? (Number(valorDigitado) || 0) / padraoAberto : 1;
  const padraoAlvo = pontosComFator30h(
    (alvo || {}).pontos, (alvo || {}).fiscal_email, regra30hAtiva);
  return round2(padraoAlvo * fator);
}

// ── Homologar todos (Conferência, RN-CNF-011) ──────────────────────────
// Motivo de um lançamento NÃO entrar na homologação em lote — ele fica para a
// conferência individual no modal. null = apto à primeira vista (as checagens
// que dependem de leitura — grupo do documento, escala, não cumulatividade —
// são feitas na própria Conferência).
function motivoForaDoLoteHomologacao(m) {
  if (!m) return 'lançamento inexistente';
  if (m.status !== 'enviado') return 'não está aguardando homologação';
  if (ehRepeticao360(m)) return 'dia de inspeção subsequente — decidido pelo lançamento do 1º dia';
  if (m.reaberto_tipo === 'orfao' || m.reaberto_tipo === 'fiscal_removido') {
    return 'não faz mais parte do documento (fiscal excluído da equipe da inspeção no CVS)';
  }
  if (m.reaberto_motivo) return 'retornou à conferência por alteração no CVS (🔄) — consulte o motivo antes de homologar';
  return null;
}

// Plantão Fiscal (Origem da Demanda) é homologado sempre com zero.
function ehOrigemPlantaoFiscal(m) {
  return String((m && m.motivo_os) || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().trim() === 'PLANTAO FISCAL';
}

/** Normaliza um nome para casamento tolerante (trim, minúsculas, sem acentos). */
function normalizarNome(nome) {
  return String(nome || '')
    .trim()
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ');
}

// ── Alerta "cumprida fora do prazo" (⚠️) + modal de detalhe ──
// A importação (visa-import.js; sim-import.js até a v1.58.0) grava em cada lançamento
// `fora_do_prazo` (bool) e `prazo_os` (ISO). O ícone aparece nas tabelas de
// lançamentos e, ao ser clicado, abre um modal com a redação detalhada.
// O modal é injetado uma única vez e controlado por delegação de eventos,
// então funciona em qualquer página/tabela sem wiring adicional.

// Dias corridos de atraso entre o prazo (já prorrogado para o próximo dia
// útil, quando cai em fim de semana/feriado) e a data de cumprimento —
// null se em dia.
function _prazoDiasAtraso(prazoISO, cumprISO) {
  if (!prazoISO || !cumprISO) return null;
  const a = new Date(prazoEfetivo(prazoISO, feriadosEmCache()) + 'T00:00:00');
  const b = new Date(cumprISO + 'T00:00:00');
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
  const diff = Math.round((b - a) / 86400000);
  return diff > 0 ? diff : null;
}

// HTML do ícone ⚠️ (só quando o lançamento foi cumprido fora do prazo).
// Os dados do modal viajam no próprio elemento via data-* (sem lookup externo).
function prazoWarningHtml(m) {
  if (!m || !m.fora_do_prazo) return '';
  // Reavaliação defensiva com a regra de prorrogação: lançamentos importados
  // antes dela ficaram gravados com fora_do_prazo=true mesmo quando o prazo
  // caía em fim de semana ou feriado. Com os feriados já em cache o ícone some
  // sem depender de nova importação; sem cache, vale o que está gravado.
  const feriados = feriadosEmCache();
  if (feriados && m.prazo_os && m.data && !cumpridoForaDoPrazo(m.prazo_os, m.data, feriados)) return '';
  const origem = m.motivo_os || (m.origem === 'sim_csv' ? 'Auditoria' : '—');
  return ` <span class="prazo-alerta" role="button" tabindex="0"` +
    ` style="cursor:pointer;color:var(--amar)"` +
    ` title="Cumprida fora do prazo — clique para detalhes"` +
    ` data-origem="${escHtml(origem)}" data-os="${escHtml(m.os_numero || '—')}"` +
    ` data-prazo="${escHtml(m.prazo_os || '')}" data-cumpr="${escHtml(m.data || '')}">⚠️</span>`;
}

// Preenche e exibe o modal a partir do dataset do ícone clicado.
function abrirForaPrazo(ds) {
  _initForaPrazoModal();
  const modal = document.getElementById('modal-fora-prazo');
  if (!modal) return;
  const dias = _prazoDiasAtraso(ds.prazo, ds.cumpr);
  // Quando o prazo original caiu em dia não útil, o modal mostra a data para a
  // qual ele foi prorrogado — é ela que define o atraso.
  const efetivo = ds.prazo ? prazoEfetivo(ds.prazo, feriadosEmCache()) : '';
  const prorrogado = efetivo && efetivo !== ds.prazo;
  modal.querySelector('#fp-body').innerHTML =
    `<p style="margin:0 0 12px">Esta ordem de serviço foi cumprida após o prazo de execução.</p>` +
    `<ul style="list-style:none;padding:0;margin:0;line-height:1.9">` +
    `<li><strong>Origem da demanda:</strong> ${escHtml(ds.origem || '—')}</li>` +
    `<li><strong>Nº da OS:</strong> ${escHtml(ds.os || '—')}</li>` +
    `<li><strong>Prazo para execução:</strong> ${escHtml(ds.prazo ? fmtData(ds.prazo) : '—')}` +
    (prorrogado
      ? `<br><small style="opacity:.75">Venceu em dia não útil — prorrogado para ` +
        `${escHtml(fmtData(efetivo))} (primeiro dia útil seguinte).</small>`
      : '') +
    `</li>` +
    `<li><strong>Data do cumprimento:</strong> ${escHtml(ds.cumpr ? fmtData(ds.cumpr) : '—')}</li>` +
    `<li><strong>Atraso:</strong> ${dias != null ? dias + ' dia(s)' : '—'}</li>` +
    `</ul>`;
  modal.style.display = 'flex';
}

// Injeta o markup do modal (uma vez) e registra os fechamentos.
function _initForaPrazoModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-fora-prazo')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-fora-prazo" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:440px">` +
    `<div class="modal-header"><span>⚠️ Cumprida fora do prazo</span>` +
    `<button class="modal-close" id="fp-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="fp-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="fp-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-fora-prazo');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('fp-close').addEventListener('click', hide);
  document.getElementById('fp-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

// Ativação por clique ou Enter/Espaço em qualquer .prazo-alerta (delegação).
function _onPrazoAlertaActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.prazo-alerta') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirForaPrazo(el.dataset);
}

if (typeof document !== 'undefined') {
  // Pré-carrega os feriados (arquivo estático de ~0,5 KB) para que a checagem
  // síncrona de prorrogação de prazo já tenha o Set pronto quando as tabelas
  // forem renderizadas — elas só aparecem depois das consultas ao Firestore,
  // bem mais lentas que este fetch.
  carregarFeriadosMunicipais();
  document.addEventListener('click', _onPrazoAlertaActivate);
  document.addEventListener('keydown', _onPrazoAlertaActivate);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initForaPrazoModal);
  } else {
    _initForaPrazoModal();
  }
}

// ─────────────────────────────────────────────────────────────
// Alerta de pontuação zerada por não cumulatividade
// ─────────────────────────────────────────────────────────────
// A importação grava `zerado_motivo` quando a vistoria é zerada (Plantão
// item 9 — manual ou fiscal escalado pela gerência —, OPF item 18, REL-alta
// item 13). O ícone ⚠️ ao lado dos Pontos Requeridos é CLICÁVEL e abre um
// modal com o motivo e o dispositivo legal — antes era apenas um tooltip via
// `title` (cursor:help), que vira um "?" no desktop e não abre nada no
// celular. Mesmo padrão de modal único + delegação do alerta de prazo acima.

// HTML do ícone ⚠️ (só quando o lançamento tem zerado_motivo).
// Os dados do modal viajam no próprio elemento via data-* (sem lookup externo).
// `gestao` (Conferência): a janela muda o texto dirigido ao fiscal para a
// visão de quem homologa. Vai como argumento porque utils.js carrega antes
// do guard.js (mesmo contrato de motivoRecusaHtml / recusaAlteradaWarningHtml).
function zeradoWarningHtml(m, gestao) {
  if (!m || !m.zerado_motivo) return '';
  return ` <span class="zerado-alerta" role="button" tabindex="0"` +
    ` style="cursor:pointer"` +
    ` title="Pontuação não computada nesta data — clique para ver o motivo"` +
    (gestao ? ` data-gestao="1"` : '') +
    ` data-motivo="${escHtml(m.zerado_motivo)}">ℹ️</span>`;
}

// Fecho padrão das janelas de situação negativa ao fiscal (sem base legal).
const ORIENTACAO_GERENCIA = 'Em caso de dúvida, procure a gerência.';

// Tabela "Campo / Como foi homologado / Como está hoje no CVS": os rótulos
// e valores foram gravados no registro (reaberto_diff / recusa_alterada_diff)
// com a nomenclatura antiga; na exibição seguem o glossário (v1.62.0).
const _ROTULO_CAMPO_ORIGEM = {
  'Data': 'Data',
  'Tipo': 'Tipo de atividade',
  'Item do Anexo VII': 'Item da tabela de pontuação',
  'Complexidade': 'Grau de complexidade',
  'Pontos': 'Pontuação',
  'Área (m²)': 'Área do regulado (m²)',
  'Qtd. de fiscais': 'Nº de fiscais',
  'Documento': 'Documento lavrado',
  'Regulado (código)': 'Código do regulado (CVS)',
};
function rotuloCampoOrigem(label) {
  const l = String(label == null ? '' : label);
  return _ROTULO_CAMPO_ORIGEM[l] || l;
}
function valorCampoOrigem(campo, v) {
  if (v === '' || v == null) return '—';
  if (campo === 'data' && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) return fmtData(String(v));
  if (campo === 'complexidade') return formatComplexidade(v);
  if (campo === 'tipo_codigo') return rotuloTipoAtividade(v);
  if (campo === 'cnae_origem') return v === 'INS' ? 'informado' : (v === 'CAE' ? 'adicional' : String(v));
  if (campo === 'pontos' && typeof v === 'number') return formatPontos(v);
  return String(v);
}

// Preenche e exibe o modal a partir do dataset do ícone clicado.
// Situação negativa: sem base legal na tela; a citação fica no registro
// (dispositivo_legal) e no relatório oficial do fechamento.
function abrirZeradoMotivo(ds) {
  _initZeradoModal();
  const modal = document.getElementById('modal-zerado');
  if (!modal) return;
  const gestao = !!ds.gestao;
  const motivo = semCitacaoLegal(ds.motivo);
  modal.querySelector('#zr-body').innerHTML =
    (gestao
      ? `<p style="margin:0 0 12px">A pontuação deste lançamento não é computada nesta data, ` +
        `por coincidir com outra atividade não cumulativa no mesmo dia.</p>`
      : `<p style="margin:0 0 12px">A pontuação desta atividade não é computada nesta data, ` +
        `por coincidir com outra atividade não cumulativa no mesmo dia. ` +
        `O registro permanece na lista e não indica irregularidade.</p>`) +
    `<p style="margin:0 0 12px"><strong>Ocorrência:</strong> ${escHtml(_suavizarCaixaAlta(motivo.texto) || '—')}</p>` +
    `<p style="margin:0;font-size:.92em;opacity:.85">Corrigido o registro da outra atividade do dia, ` +
    `quando lançada por engano, a pontuação desta é restabelecida automaticamente.</p>` +
    (gestao ? '' : `<p style="margin:12px 0 0">${ORIENTACAO_GERENCIA}</p>`);
  modal.style.display = 'flex';
}

// Injeta o markup do modal (uma vez) e registra os fechamentos.
function _initZeradoModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-zerado')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-zerado" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:480px">` +
    `<div class="modal-header"><span>ℹ️ Pontuação não computada nesta data</span>` +
    `<button class="modal-close" id="zr-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="zr-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="zr-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-zerado');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('zr-close').addEventListener('click', hide);
  document.getElementById('zr-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

// Ativação por clique ou Enter/Espaço em qualquer .zerado-alerta (delegação).
function _onZeradoAlertaActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.zerado-alerta') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirZeradoMotivo(el.dataset);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', _onZeradoAlertaActivate);
  document.addEventListener('keydown', _onZeradoAlertaActivate);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initZeradoModal);
  } else {
    _initZeradoModal();
  }
}

// ── Lançamento REABERTO (reconciliação com o WCVS) ───────
// O inspecoes.csv é a fonte da verdade do mês aberto: se a inspeção foi alterada
// no WCVS depois de homologada (inclusive a data do documento, que a tira da
// competência), ou se outro lançamento do mesmo dia a tornou não cumulativa,
// a importação desfaz a homologação e grava `reaberto_*`.
// O fiscal precisa entender por que a pontuação dele caiu sem ele ter feito
// nada — daí o ícone 🔄 clicável com a explicação completa. Mesmo padrão de
// modal único + delegação usado no alerta de prazo e no de pontuação zerada.

function reabertoWarningHtml(m, gestao) {
  // Sem motivo não há o que explicar: é o caso do órfão já decidido pelo
  // administrador, que mantém `reaberto_tipo` só como marca interna anti-vaivém.
  if (!m || !m.reaberto_tipo || !m.reaberto_motivo) return '';
  let diffJson = '';
  try { diffJson = m.reaberto_diff ? JSON.stringify(m.reaberto_diff) : ''; } catch (_) {}
  return ` <span class="reaberto-alerta" role="button" tabindex="0"` +
    ` style="cursor:pointer;color:var(--amar)"` +
    ` title="Retornou à conferência — clique para ver o motivo"` +
    (gestao ? ` data-gestao="1"` : '') +
    ` data-tipo="${escHtml(m.reaberto_tipo)}"` +
    ` data-motivo="${escHtml(m.reaberto_motivo || '')}"` +
    ` data-anterior="${escHtml(m.reaberto_pontos_homologado_anterior == null ? '' : String(m.reaberto_pontos_homologado_anterior))}"` +
    ` data-diff="${escHtml(diffJson)}">🔄</span>`;
}

// ── CNAE reclassificado no WCVS: homologação migrada para este lançamento ──
// A versão antiga (outro CNAE) foi removida pela importação; este aqui já traz a
// pontuação do CNAE atual e aguarda nova homologação. O fiscal também precisa
// ver: é a explicação de por que a atividade do lançamento dele mudou — e a
// instrução de como trazer a atividade anterior de volta, se ela também foi
// inspecionada, é dirigida a ele.
function cnaeMigradoWarningHtml(m, gestao) {
  if (!m || !m.cnae_migrado_motivo) return '';
  return ` <span class="reaberto-alerta" role="button" tabindex="0"` +
    ` style="cursor:pointer;color:var(--amar)"` +
    ` title="Atividade reclassificada no CVS — clique para ver o motivo"` +
    (gestao ? ` data-gestao="1"` : '') +
    ` data-tipo="cnae_migrado"` +
    ` data-motivo="${escHtml(m.cnae_migrado_motivo || '')}"` +
    ` data-anterior="${escHtml(m.cnae_migrado_pontos_anterior == null ? '' : String(m.cnae_migrado_pontos_anterior))}"` +
    ` data-diff="">🔁</span>`;
}

const _REABERTO_TITULO = {
  origem: 'A inspeção foi atualizada no CVS',
  orfao: 'A data da inspeção mudou no CVS',
  cnae_reclassificado: 'Atividade não marcada na inspeção (CVS)',
  cnae_migrado: 'Atividade reclassificada no CVS',
  fiscal_removido: 'Fiscal excluído da equipe da inspeção (CVS)',
  incompatibilidade: 'Atividade não cumulativa na mesma data',
};

function abrirReaberto(ds) {
  _initReabertoModal();
  const modal = document.getElementById('modal-reaberto');
  if (!modal) return;

  let diff = [];
  try { diff = ds.diff ? JSON.parse(ds.diff) : []; } catch (_) { diff = []; }

  // Em CNAE não selecionado o próprio motivo já é a instrução completa (o que
  // fazer no WCVS para a atividade voltar a pontuar); um parágrafo de abertura
  // aqui só repetiria a mesma informação antes dela. Nos outros casos a abertura
  // tranquiliza quem vê a pontuação cair: o lançamento não foi perdido.
  // Em CNAE reclassificado (não selecionado / migrado) o próprio motivo já é a
  // instrução completa; uma abertura genérica só repetiria a informação.
  const gestao = !!ds.gestao;
  const intro = (ds.tipo === 'cnae_reclassificado' || ds.tipo === 'cnae_migrado' ||
                 ds.tipo === 'fiscal_removido')
    ? ''
    : gestao
      ? `Lançamento já homologado que retornou à conferência para nova homologação.`
      : `Este lançamento, já homologado, retornou à conferência para nova homologação. ` +
        `Os dados foram preservados e não é necessário novo lançamento.`;

  const motivo = semCitacaoLegal(ds.motivo);
  let html =
    (intro ? `<p style="margin:0 0 12px">${intro}</p>` : '') +
    `<p style="margin:0 0 12px">${escHtml(_suavizarCaixaAlta(motivo.texto) || '—')}</p>`;

  if (ds.anterior) {
    const rotuloAnterior = ds.tipo === 'cnae_migrado'
      ? 'Pontuação homologada no CNAE anterior'
      : 'Pontuação homologada anteriormente';
    html += `<p style="margin:0 0 12px"><strong>${rotuloAnterior}:</strong> ` +
            `${escHtml(ds.anterior)} pontos.</p>`;
  }

  if (diff.length) {
    html += `<table style="width:100%;border-collapse:collapse;font-size:.92em">` +
      `<thead><tr>` +
      `<th style="text-align:left;padding:4px 6px;border-bottom:1px solid #e2e8f0">Campo</th>` +
      `<th style="text-align:left;padding:4px 6px;border-bottom:1px solid #e2e8f0">Como foi homologado</th>` +
      `<th style="text-align:left;padding:4px 6px;border-bottom:1px solid #e2e8f0">Como está hoje no CVS</th>` +
      `</tr></thead><tbody>`;
    for (const d of diff) {
      html += `<tr>` +
        `<td style="padding:4px 6px"><strong>${escHtml(rotuloCampoOrigem(d.label || d.campo || ''))}</strong></td>` +
        `<td style="padding:4px 6px">${escHtml(valorCampoOrigem(d.campo, d.de))}</td>` +
        `<td style="padding:4px 6px">${escHtml(valorCampoOrigem(d.campo, d.para))}</td>` +
        `</tr>`;
    }
    html += `</tbody></table>`;
  }

  // Situação negativa: sem base legal na tela (fica no registro e no relatório).
  if (!gestao) html += `<p style="margin:12px 0 0">${ORIENTACAO_GERENCIA}</p>`;
  modal.querySelector('#rb-title').textContent =
    '🔄 ' + (_REABERTO_TITULO[ds.tipo] || 'Lançamento em nova conferência');
  modal.querySelector('#rb-body').innerHTML = html;
  modal.style.display = 'flex';
}

function _initReabertoModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-reaberto')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-reaberto" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:620px">` +
    `<div class="modal-header"><span id="rb-title">🔄 Lançamento reaberto</span>` +
    `<button class="modal-close" id="rb-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="rb-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="rb-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-reaberto');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('rb-close').addEventListener('click', hide);
  document.getElementById('rb-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

function _onReabertoAlertaActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.reaberto-alerta') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirReaberto(el.dataset);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', _onReabertoAlertaActivate);
  document.addEventListener('keydown', _onReabertoAlertaActivate);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initReabertoModal);
  } else {
    _initReabertoModal();
  }
}

// ─────────────────────────────────────────────────────────────
// Coluna "Fiscais": contagem clicável + alerta de autorização
// ─────────────────────────────────────────────────────────────
// A importação VISA grava `fiscais_participantes` (lista de nomes) quando a
// inspeção tem 2+ fiscais. A contagem na coluna "Fiscais" vira CLICÁVEL e abre
// um modal com o nome de todos os participantes. Registros legados (sem
// reimportar) caem no fallback `qtd_fiscais` (número simples, não-clicável).
// Mesmo padrão de modal único + delegação dos alertas de prazo/zerado acima.

// HTML da contagem de fiscais (clicável quando há lista de participantes).
// Os dados do modal viajam no próprio elemento via data-* (nomes unidos por |).
function fiscaisCountHtml(m) {
  if (m && Array.isArray(m.fiscais_participantes) && m.fiscais_participantes.length >= 2) {
    return `<span class="fiscais-link" role="button" tabindex="0"` +
      ` style="cursor:pointer;text-decoration:underline"` +
      ` title="Clique para ver os fiscais participantes"` +
      ` data-fiscais="${escHtml(m.fiscais_participantes.join('|'))}">` +
      `${m.fiscais_participantes.length}</span>`;
  }
  return (m && m.qtd_fiscais != null) ? escHtml(String(m.qtd_fiscais)) : '—';
}

// Documento lavrado + o número impresso nele (coluna NUMERO do inspecoes.csv),
// que é o que o fiscal usa para localizar o papel. O número reinicia por talão,
// então acompanha o tipo e não aparece sozinho. Lançamentos importados antes
// deste campo existir ficam sem ele até a próxima importação sincronizar.
function documentoComNumeroHtml(m) {
  const tipo = (m && m.documento) ? String(m.documento).trim() : '';
  if (!tipo) return '—';
  const num = (m && m.numero != null) ? String(m.numero).trim() : '';
  if (!num) return escHtml(tipo);
  return `${escHtml(tipo)} <span class="text-muted">nº ${escHtml(num)}</span>`;
}

// Preenche e exibe o modal de participantes a partir do dataset do elemento.
function abrirFiscais(ds) {
  _initFiscaisModal();
  const modal = document.getElementById('modal-fiscais');
  if (!modal) return;
  const nomes = String(ds.fiscais || '').split('|').filter(Boolean);
  modal.querySelector('#fs-body').innerHTML =
    `<ul style="list-style:none;padding:0;margin:0;line-height:1.9">` +
    nomes.map(n => `<li>👤 ${escHtml(n)}</li>`).join('') +
    `</ul>`;
  modal.style.display = 'flex';
}

// Injeta o markup do modal (uma vez) e registra os fechamentos.
function _initFiscaisModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-fiscais')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-fiscais" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:480px">` +
    `<div class="modal-header"><span>👥 Fiscais participantes</span>` +
    `<button class="modal-close" id="fs-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="fs-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="fs-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-fiscais');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('fs-close').addEventListener('click', hide);
  document.getElementById('fs-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

// Ativação por clique ou Enter/Espaço em qualquer .fiscais-link (delegação).
function _onFiscaisActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.fiscais-link') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirFiscais(el.dataset);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', _onFiscaisActivate);
  document.addEventListener('keydown', _onFiscaisActivate);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initFiscaisModal);
  } else {
    _initFiscaisModal();
  }
}

// HTML do ícone ⚠️ de autorização pendente (só na conferência): inspeção com
// mais de dois fiscais E `motivo_pendencia` gravado (sem autorização prévia).
function fiscaisAlertaHtml(m) {
  if (!m || !Array.isArray(m.fiscais_participantes) ||
      m.fiscais_participantes.length <= 2 || !m.motivo_pendencia) return '';
  return ` <span class="fiscais-alerta" role="button" tabindex="0"` +
    ` style="cursor:pointer;color:var(--amar);font-size:1.4em;vertical-align:middle"` +
    ` title="Equipe com mais de dois fiscais aguardando autorização — clique para detalhes"` +
    ` data-fiscais="${escHtml(m.fiscais_participantes.join('|'))}">⚠️</span>`;
}

// Preenche e exibe o modal do alerta a partir do dataset do ícone clicado.
function abrirFiscaisAlerta(ds) {
  _initFiscaisAlertaModal();
  const modal = document.getElementById('modal-fiscais-alerta');
  if (!modal) return;
  const nomes = String(ds.fiscais || '').split('|').filter(Boolean);
  modal.querySelector('#fa-body').innerHTML =
    `<p style="margin:0 0 12px">Esta inspeção teve <strong>mais de dois fiscais</strong>. ` +
    `Os dois primeiros recebem a pontuação normalmente; a partir do 3º fiscal, a pontuação ` +
    `aguarda uma autorização da gerência, que é feita na conferência.</p>` +
    `<p style="margin:0 0 12px">Nenhuma providência é necessária por parte do fiscal: ` +
    `autorizado pela gerência, o lançamento segue o trâmite normal.</p>` +
    `<p style="margin:0 0 4px"><strong>Fiscais participantes:</strong></p>` +
    `<ul style="list-style:none;padding:0;margin:0;line-height:1.9">` +
    nomes.map(n => `<li>👤 ${escHtml(n)}</li>`).join('') +
    `</ul>`;
  modal.style.display = 'flex';
}

// Injeta o markup do modal (uma vez) e registra os fechamentos.
function _initFiscaisAlertaModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-fiscais-alerta')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-fiscais-alerta" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:480px">` +
    `<div class="modal-header"><span>⚠️ Autorização de fiscais pendente</span>` +
    `<button class="modal-close" id="fa-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="fa-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="fa-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-fiscais-alerta');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('fa-close').addEventListener('click', hide);
  document.getElementById('fa-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

// Ativação por clique ou Enter/Espaço em qualquer .fiscais-alerta (delegação).
function _onFiscaisAlertaActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.fiscais-alerta') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirFiscaisAlerta(el.dataset);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', _onFiscaisAlertaActivate);
  document.addEventListener('keydown', _onFiscaisAlertaActivate);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initFiscaisAlertaModal);
  } else {
    _initFiscaisAlertaModal();
  }
}

// ─────────────────────────────────────────────────────────────
// Alerta de enquadramento indicado pelo fiscal (CNAE 9999-9/99)
// ─────────────────────────────────────────────────────────────
// Diferente dos alertas acima, este não sinaliza perda de pontos: o lançamento
// pontua como qualquer alta complexidade. Ele só marca que o enquadramento foi
// escolhido pelo fiscal e por isso a gerência precisa conferi-lo com mais
// atenção — daí a cor AZUL, e não o amarelo dos alertas de prazo/zerado/fiscais.
// Como emoji não aceita `color` (o ⚠️ dos outros é amarelo por natureza, não por
// CSS), o ícone aqui é um SVG inline com fill=currentColor. Mesmo padrão de
// modal único + delegação de eventos dos demais.

const _SVG_CNAE_ALTA =
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">` +
  `<path d="M12 3.5 1.8 20.5h20.4L12 3.5Zm0 4.9a1 1 0 0 1 1 1v4.8a1 1 0 0 1-2 0V9.4a1 1 0 0 1 1-1Zm0 8.2a1.15 1.15 0 1 1 0 2.3 1.15 1.15 0 0 1 0-2.3Z"/>` +
  `</svg>`;

// Exibição controlada pelo parâmetro app_config/cnae_alta_alerta (tela de
// Parametrização). O valor é cacheado aqui porque cnaeAltaIndicadaHtml é
// síncrona (chamada inline na montagem das tabelas) — cada tela carrega a
// configuração no init via db_getCnaeAltaAlertaConfig e chama o setter antes
// de renderizar. Ligado por padrão: se a leitura falhar, o alerta aparece.
let _cnaeAltaAlertaAtivo = true;

function setCnaeAltaAlertaAtivo(ativo) {
  _cnaeAltaAlertaAtivo = ativo !== false;
}

// HTML do ícone (só quando o lançamento veio do VISA com o CNAE 9999-9/99).
// `gestao` escolhe a redação: quem homologa recebe a instrução no imperativo, o
// fiscal recebe a informação de que a gerência fará a análise. É argumento
// explícito porque a decisão é da tela — utils.js carrega antes do guard.js, e
// ler o perfil da sessão aqui dependeria da ordem de carga.
function cnaeAltaIndicadaHtml(m, gestao) {
  if (!_cnaeAltaAlertaAtivo) return '';
  if (!cnaeAltaIndicada(m)) return '';
  const rotulo = gestao
    ? 'Enquadramento indicado pelo fiscal — clique para analisar'
    : 'Enquadramento indicado pelo fiscal — clique para detalhes';
  return ` <span class="cnae-alta-alerta" role="button" tabindex="0"` +
    ` title="${rotulo}" aria-label="${rotulo}"` +
    ` data-gestao="${gestao ? '1' : ''}">${_SVG_CNAE_ALTA}</span>`;
}

// Preenche e exibe o modal a partir do dataset do ícone clicado.
function abrirCnaeAltaIndicada(ds) {
  _initCnaeAltaModal();
  const modal = document.getElementById('modal-cnae-alta');
  if (!modal) return;
  const gestao = !!(ds && ds.gestao);
  modal.querySelector('#ca-body').innerHTML =
    `<p style="margin:0 0 12px">Inspeção importada do VISA com o ` +
    `<strong>CNAE 9999-9/99 — Atividades de Alta Complexidade</strong>, ` +
    `enquadramento indicado pelo próprio fiscal.</p>` +
    (gestao
      ? `<p style="margin:0"><strong>Analise o enquadramento</strong> com base na ` +
        `<strong>atividade desenvolvida</strong> e no <strong>conteúdo do documento ` +
        `emitido</strong>.</p>`
      : `<p style="margin:0">A <strong>gerência analisará o enquadramento</strong> com ` +
        `base na <strong>atividade desenvolvida</strong> e no <strong>documento ` +
        `emitido</strong>.</p>`);
  modal.style.display = 'flex';
}

// Injeta o markup do modal (uma vez) e registra os fechamentos.
function _initCnaeAltaModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-cnae-alta')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-cnae-alta" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:480px">` +
    `<div class="modal-header"><span>Enquadramento indicado pelo fiscal</span>` +
    `<button class="modal-close" id="ca-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="ca-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="ca-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-cnae-alta');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('ca-close').addEventListener('click', hide);
  document.getElementById('ca-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

// Ativação por clique ou Enter/Espaço em qualquer .cnae-alta-alerta (delegação).
function _onCnaeAltaActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.cnae-alta-alerta') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirCnaeAltaIndicada(el.dataset);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', _onCnaeAltaActivate);
  document.addEventListener('keydown', _onCnaeAltaActivate);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initCnaeAltaModal);
  } else {
    _initCnaeAltaModal();
  }
}

// ── Alerta: registro alterado no WCVS DEPOIS da recusa ────
// A recusa do gestor é definitiva perante a importação (o lançamento recusado
// nunca é sobrescrito). Quando o fiscal mexe na inspeção no transacional depois
// disso, a importação grava `recusa_alterado_diff` e este ícone denuncia a
// alteração aos dois lados — sem ele, a mudança ficaria só no log da rodada.
// Vermelho, e não o amarelo dos demais: aqui há divergência entre o que foi
// julgado e o que existe hoje na origem. Como emoji ignora `color`, é SVG.
const _SVG_RECUSA_ALTERADA =
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">` +
  `<path d="M12 3.5 1.8 20.5h20.4L12 3.5Zm0 4.9a1 1 0 0 1 1 1v4.8a1 1 0 0 1-2 0V9.4a1 1 0 0 1 1-1Zm0 8.2a1.15 1.15 0 1 1 0 2.3 1.15 1.15 0 0 1 0-2.3Z"/>` +
  `</svg>`;

function recusaAlterada(m) {
  return !!(m && m.status === 'recusado' &&
            Array.isArray(m.recusa_alterado_diff) && m.recusa_alterado_diff.length);
}

// `gestao` muda a redação (o gestor pode rever; o fiscal precisa procurá-lo) e é
// argumento explícito porque utils.js carrega antes de guard.js — quem sabe o
// perfil é a tela, não o helper. Mesmo contrato de `cnaeAltaIndicadaHtml`.
function recusaAlteradaWarningHtml(m, gestao) {
  if (!recusaAlterada(m)) return '';
  let diffJson = '';
  try { diffJson = JSON.stringify(m.recusa_alterado_diff); } catch (_) { diffJson = ''; }
  const rotulo = gestao
    ? 'Alterado no CVS após a devolução — clique para detalhes'
    : 'Atualização registrada no CVS após a devolução — clique para detalhes';
  return ` <span class="recusa-alterada-alerta" role="button" tabindex="0"` +
    ` title="${rotulo}" aria-label="${rotulo}"` +
    ` data-gestao="${gestao ? '1' : ''}"` +
    ` data-motivo="${escHtml(m.motivo_recusa || '')}"` +
    ` data-diff="${escHtml(diffJson)}">${_SVG_RECUSA_ALTERADA}</span>`;
}

function abrirRecusaAlterada(ds) {
  _initRecusaAlteradaModal();
  const modal = document.getElementById('modal-recusa-alterada');
  if (!modal) return;

  let diff = [];
  try { diff = ds.diff ? JSON.parse(ds.diff) : []; } catch (_) { diff = []; }
  const gestao = !!(ds && ds.gestao);

  // O motivo da recusa abre o modal: num lançamento importado do VISA ele não
  // aparece em nenhum outro lugar da tela do fiscal (a coluna Ações mostra só o
  // badge CVS), e sem ele o alerta não diz o que precisa ser corrigido.
  let html = '';
  if (ds.motivo) {
    html += `<p style="margin:0 0 12px"><strong>Motivo da devolução:</strong><br>` +
            `${escHtml(ds.motivo)}</p>` +
            `<hr style="border:0;border-top:1px solid var(--cinzaL);margin:0 0 12px">`;
  }

  html += gestao
    ? `<p style="margin:0 0 12px">Este lançamento foi devolvido e, depois da devolução, a inspeção ` +
      `foi alterada no CVS pelo fiscal. A importação <strong>não aplicou</strong> a alteração — ` +
      `o lançamento continua devolvido, sem pontuação.</p>`
    : `<p style="margin:0 0 12px">Foi registrada no CVS uma atualização da inspeção posterior ` +
      `à devolução deste lançamento. A atualização, por si só, não altera a decisão: ` +
      `a reavaliação cabe à gerência.</p>`;

  if (diff.length) {
    const th = 'text-align:left;padding:4px 6px;border-bottom:1px solid var(--cinzaL)';
    html += `<table style="width:100%;border-collapse:collapse;font-size:.92em">` +
      `<thead><tr>` +
      `<th style="${th}">Campo</th>` +
      `<th style="${th}">Como estava na devolução</th>` +
      `<th style="${th}">Como está hoje no CVS</th>` +
      `</tr></thead><tbody>`;
    for (const d of diff) {
      html += `<tr>` +
        `<td style="padding:4px 6px"><strong>${escHtml(rotuloCampoOrigem(d.label || d.campo || ''))}</strong></td>` +
        `<td style="padding:4px 6px">${escHtml(valorCampoOrigem(d.campo, d.de))}</td>` +
        `<td style="padding:4px 6px">${escHtml(valorCampoOrigem(d.campo, d.para))}</td>` +
        `</tr>`;
    }
    html += `</tbody></table>`;
  }

  html += gestao
    ? `<p style="margin:12px 0 0">Se a alteração corrige o que motivou a devolução, use ` +
      `<strong>Reanalisar</strong> para reavaliar. Caso contrário, nenhuma ação é necessária.</p>`
    : `<p style="margin:12px 0 0">Caso a atualização atenda ao apontamento, ` +
      `<strong>comunique a gerência</strong> para reavaliação do lançamento.</p>`;

  modal.querySelector('#ra-body').innerHTML = html;
  modal.style.display = 'flex';
}

function _initRecusaAlteradaModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-recusa-alterada')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-recusa-alterada" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:620px">` +
    `<div class="modal-header"><span>📝 Atualizado depois da devolução</span>` +
    `<button class="modal-close" id="ra-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="ra-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="ra-close2">Entendi</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-recusa-alterada');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('ra-close').addEventListener('click', hide);
  document.getElementById('ra-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

function _onRecusaAlteradaActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.recusa-alterada-alerta') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirRecusaAlterada(el.dataset);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', _onRecusaAlteradaActivate);
  document.addEventListener('keydown', _onRecusaAlteradaActivate);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initRecusaAlteradaModal);
  } else {
    _initRecusaAlteradaModal();
  }
}

// ── Motivo da recusa (ícone ⛔ em qualquer tela) ──────────
// O motivo da recusa só chegava ao fiscal em lançamento MANUAL, como texto na
// coluna Ações de meus-lancamentos.html. Num lançamento importado do VISA/SIM
// essa coluna mostra apenas o badge CVS/SIM (somente leitura), então o fiscal
// via o badge "Recusado" e nada mais: o motivo ficava restrito ao modal de
// homologação de conferencia.html — tela que o Fiscal nem abre (é redirecionado)
// — e ao push/e-mail do momento da recusa, que se perde. O ícone ⛔ ao lado do
// badge resolve isso e vale para as duas origens. Mesmo padrão de modal único +
// delegação dos demais alertas.

// Vermelho pelo mesmo motivo do alerta de recusa alterada, e SVG porque emoji
// ignora `color`. Círculo com ✗ para não se confundir com o triângulo daquele.
const _SVG_MOTIVO_RECUSA =
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">` +
  `<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm3.54 12.12a1 1 0 1 1-1.42 1.42L12 13.41l-2.12 2.13a1 1 0 0 1-1.42-1.42L10.59 12 8.46 9.88a1 1 0 0 1 1.42-1.42L12 10.59l2.12-2.13a1 1 0 0 1 1.42 1.42L13.41 12l2.13 2.12Z"/>` +
  `</svg>`;

// `gestao` muda a orientação final (o gestor pode rever; o fiscal precisa
// procurá-lo) e é argumento explícito porque utils.js carrega antes de guard.js
// — quem sabe o perfil é a tela. Mesmo contrato de `recusaAlteradaWarningHtml`.
function motivoRecusaHtml(m, gestao) {
  if (!m || m.status !== 'recusado' || !m.motivo_recusa) return '';
  // Quando há alteração no WCVS depois da recusa, o alerta ⚠️ vermelho já abre
  // com o motivo no topo do modal. Dois ícones vermelhos lado a lado na mesma
  // célula só confundiriam — aquele, mais específico, tem precedência.
  if (recusaAlterada(m)) return '';
  const rotulo = gestao
    ? 'Lançamento devolvido — clique para ver o motivo'
    : 'Lançamento devolvido pela gerência — clique para ver o motivo';
  return ` <span class="motivo-recusa-alerta" role="button" tabindex="0"` +
    ` title="${rotulo}" aria-label="${rotulo}"` +
    ` data-gestao="${gestao ? '1' : ''}"` +
    ` data-origem="${escHtml(m.origem || '')}"` +
    ` data-motivo="${escHtml(m.motivo_recusa)}">${_SVG_MOTIVO_RECUSA}</span>`;
}

function abrirMotivoRecusa(ds) {
  _initMotivoRecusaModal();
  const modal = document.getElementById('modal-motivo-recusa');
  if (!modal) return;

  const gestao   = !!(ds && ds.gestao);
  const origem   = ds && ds.origem;
  const importado = origem === 'visa_csv' || origem === 'sim_csv' || origem === 'insp360';

  let html =
    `<p style="margin:0 0 12px"><strong>Motivo da devolução:</strong><br>` +
    `${escHtml(ds.motivo || '—')}</p>` +
    `<hr style="border:0;border-top:1px solid var(--cinzaL);margin:0 0 12px">`;

  if (gestao) {
    html += `<p style="margin:0">Este lançamento está devolvido e sem pontuação homologada. ` +
            `Para reavaliar, use <strong>Reanalisar</strong>.</p>`;
  } else if (importado) {
    // O fiscal não tem botão nenhum nesta linha: a origem é o WCVS/SIM e a
    // coluna Ações mostra só o badge. Sem dizer isso, ele tenta "corrigir e
    // reenviar" um lançamento que não é editável aqui.
    html += `<p style="margin:0 0 12px">Este lançamento provém do sistema de origem (CVS) ` +
            `e deve ser ajustado naquele sistema, não no RMPF.</p>` +
            `<p style="margin:0">Caso a decisão comporte revisão, ou a inspeção já tenha sido ` +
            `ajustada na origem, <strong>procure a gerência</strong>, a quem cabe a reavaliação.</p>`;
  } else {
    html += `<p style="margin:0">O lançamento pode ser ajustado conforme o apontamento e reenviado ` +
            `por meio de <strong>✏️ Corrigir e reenviar</strong>, em <em>Meus lançamentos</em>.</p>`;
  }

  modal.querySelector('#mr-body').innerHTML = html;
  modal.style.display = 'flex';
}

function _initMotivoRecusaModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-motivo-recusa')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-motivo-recusa" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:520px">` +
    `<div class="modal-header"><span>📝 Motivo da devolução</span>` +
    `<button class="modal-close" id="mr-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="mr-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="mr-close2">Entendi</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-motivo-recusa');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('mr-close').addEventListener('click', hide);
  document.getElementById('mr-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

function _onMotivoRecusaActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.motivo-recusa-alerta') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirMotivoRecusa(el.dataset);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', _onMotivoRecusaActivate);
  document.addEventListener('keydown', _onMotivoRecusaActivate);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initMotivoRecusaModal);
  } else {
    _initMotivoRecusaModal();
  }
}

// ── Banner de lançamentos recusados (Dashboard e Meus Lançamentos) ──────
//
// O ⛔ da coluna Status é discreto por natureza: só aparece na linha, e só
// depois que o fiscal encontra a linha. Quem foi recusado precisa saber disso
// ao abrir a tela, com o motivo escrito pela chefia à vista — daí o banner.
//
// `lista` são os lançamentos com status 'recusado' da competência aberta.
// `opts.link` acrescenta o atalho para Meus Lançamentos (só o Dashboard usa;
// em Meus Lançamentos o fiscal já está na tela da lista).
// ── Possível duplicidade CVS × Lançamento 360 ─────────────────────────────
// Na fase de transição o fiscal 360 lança a inspeção no 360 e, enquanto o CVS
// continuar em uso, a mesma inspeção também chega pela importação do
// inspecoes.csv. Não há chave comum entre as duas (o CONTROLE do CVS não
// existe no 360): a coincidência de fiscal + data + regulado + CNAE é o sinal.
// O gestor decide qual prevalece (homologa um e recusa o outro).
function _chaveDuplicidade360(m) {
  if (!m || !m.fiscal_email || !m.data || !m.codigo) return null;
  return [m.fiscal_email, m.data, String(m.codigo).trim(), m.visa_cnae || ''].join('|');
}
// Ids dos lançamentos (visa_csv ou insp360) que têm par na outra origem.
// Recusados não contam: a duplicidade já foi resolvida pelo gestor.
function idsDuplicidade360(lista) {
  const porChave = new Map();
  for (const m of (lista || [])) {
    if (m.status === 'recusado' || (m.origem !== 'visa_csv' && m.origem !== 'insp360')) continue;
    const k = _chaveDuplicidade360(m);
    if (!k) continue;
    if (!porChave.has(k)) porChave.set(k, []);
    porChave.get(k).push(m);
  }
  const ids = new Set();
  for (const grupo of porChave.values()) {
    if (grupo.some(m => m.origem === 'visa_csv') && grupo.some(m => m.origem === 'insp360')) {
      for (const m of grupo) ids.add(m.id);
    }
  }
  return ids;
}
function duplicidade360Html(m, ids) {
  if (!m || !ids || !ids.has(m.id)) return '';
  const outra = m.origem === 'insp360' ? 'importação do CVS' : 'Lançamento manual do 360';
  const txt = `Possível duplicidade: a mesma inspeção (fiscal, data, regulado e CNAE) também consta pela ${outra}. ` +
              'Homologue um dos lançamentos e recuse o outro.';
  return ` <span class="badge dup360-alerta" title="${escHtml(txt)}" aria-label="${escHtml(txt)}" ` +
         `onclick="alert(this.title)" role="button" tabindex="0">CVS×360</span>`;
}
window.idsDuplicidade360  = idsDuplicidade360;
window.duplicidade360Html = duplicidade360Html;

const _RECUSADOS_NO_BANNER = 5;

function alertaRecusadosHtml(lista, opts) {
  const itens = Array.isArray(lista) ? lista.filter(Boolean) : [];
  if (!itens.length) return '';
  const plural = itens.length > 1;
  const link = !!(opts && opts.link);

  const mostrados = itens.slice(0, _RECUSADOS_NO_BANNER);
  const ocultos   = itens.length - mostrados.length;

  // Um lançamento antigo pode não ter `motivo_recusa` gravado. Ele entra na
  // lista assim mesmo, só com o controle: o banner não pode encolher — nem
  // sumir, quando é o único — por causa de um registro sem motivo.
  const linhas = mostrados.map((m) => {
    const controle = escHtml(m.controle || m.id || '—');
    const motivo   = m.motivo_recusa ? escHtml(m.motivo_recusa) : '';
    return `<li><strong>${controle}</strong>${motivo ? ` &mdash; ${motivo}` : ''}</li>`;
  }).join('');

  let html =
    `${plural ? `<strong>${itens.length}</strong> lançamentos foram devolvidos` : 'Um lançamento foi devolvido'} ` +
    `pela gerência e ${plural ? 'requerem' : 'requer'} providência:` +
    `<ul style="margin:.5rem 0 0 1.1rem;line-height:1.6">${linhas}` +
    `${ocultos > 0 ? `<li>…e mais ${ocultos}</li>` : ''}</ul>`;

  // Mesma regra que `abrirMotivoRecusa` já explica no modal do ⛔ — a lista
  // pode misturar origens, então as duas saídas são ditas de uma vez.
  html +=
    `<p style="margin:.6rem 0 0">Atividade extra inspeção: ajuste e reenvie por meio de ` +
    `<strong>✏️ Corrigir e reenviar</strong>, em <em>Meus lançamentos</em>. ` +
    `Atividade proveniente do CVS: procure a gerência, a quem cabe a reavaliação.</p>`;

  if (link) html += `<p style="margin:.5rem 0 0"><a href="meus-lancamentos.html">Ver lançamentos</a></p>`;

  return alerta('warn', html);
}

// ─────────────────────────────────────────────────────────────
// Base legal sob demanda
// ─────────────────────────────────────────────────────────────
// A citação legal (Decreto 49.723/2023, LC 548/2023) não aparece solta na
// tela: o fiscal se sente "autuado" ao ler o artigo antes da explicação. Ela
// fica num link pequeno e cinza, "ver base legal", dentro das janelas de
// detalhe — fechado por padrão, para fiscal e gestor. O PDF do fechamento
// continua com a base legal por extenso (`dispositivo_legal` segue gravado).

// Tira do texto as citações legais e as devolve à parte. Vale para textos já
// gravados no Firestore (zerado_motivo, reaberto_motivo antigos), por isso é
// aplicado na EXIBIÇÃO. Retorna { texto, citacoes: [] }.
const _RE_CITACOES_LEGAIS = [
  /\s*\((?:Anexo VII,\s*)?item\s+[\w.]+(?:\s+do\s+Anexo VII)?\)/gi,               // (Anexo VII, item 9)
  /\s*\(?Item\s+[\w.]+\s+do\s+Anexo VII do Decreto\s+[\d.]+\/\d{4}[^)]*\)?/gi,    // Item 9 do Anexo VII do Decreto 49.723/2023
  /\s*\(?(?:combinado com )?(?:a )?letra\s+[A-Z]\.\d+\s+do\s+Anexo VII(?:\s+do\s+Decreto\s+[\d.]+\/\d{4})?\)?/gi, // letra E.2 do Anexo VII
  /\s*\(?Decreto\s+(?:Municipal\s+)?(?:n[ºo°]\s*)?[\d.]+\/\d{4}[^)]*\)?/gi,          // (Decreto 49.723/2023 …)
  /\s*\(?Art\.\s*\d+[^()]*?(?:Lei Complementar|LC)\s*(?:n[ºo°]\s*)?[\d.]+\/\d{4}\)?/gi, // Art. 11 … da LC 548/2023
];
function semCitacaoLegal(texto) {
  let t = String(texto == null ? '' : texto);
  const citacoes = [];
  for (const re of _RE_CITACOES_LEGAIS) {
    t = t.replace(re, (m) => {
      let c = m.trim();
      if (c.startsWith('(') && c.endsWith(')')) c = c.slice(1, -1).trim();
      else if (c.startsWith('(')) c = c.slice(1).trim();
      if (/^Anexo VII/i.test(c) && !/Decreto/i.test(c)) c += ' do Decreto 49.723/2023';
      if (c) citacoes.push(c);
      return '';
    });
  }
  t = t.replace(/\s+([.,;:])/g, '$1').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
  return { texto: t, citacoes };
}

// Texto gravado com ênfase em MAIÚSCULAS ("DEPOIS", "TAMBÉM", "CONTROLE")
// soa como bronca; na exibição ao fiscal volta para caixa normal. Siglas
// curtas (CVS, SIM, OS, CNAE, PLT, OPF…) ficam como estão.
const _CAIXA_ALTA_SUAVIZAR = ['DEPOIS', 'TAMBÉM', 'CONTROLE', 'NÃO', 'ZERO', 'AUTORIZA', 'ANTES'];
const _TROCAS_TEXTO_GRAVADO = [
  // "manual" é o nome interno da coleção; o usuário lança "atividades".
  // "(no WCVS ou manual)" vem antes da troca de WCVS por CVS.
  [/\(no (?:W)?CVS ou manual\)/g, '(do CVS ou lançado no RMPF)'],
  [/(plant[ãa]o fiscal) manual/gi, '$1 lançado'],
  [/(opera[çc][ãa]o fiscal(?: \(OPF\))?) manual/gi, '$1 lançada'],
  [/não cumulativ[oa] com vistoria/gi, 'não soma com vistoria no mesmo dia'],
  [/deixou de ser cumulativa/gi, 'deixou de somar'],
  [/tornou não cumulativa/gi, 'fez deixar de somar'],
  [/\bWCVS\b/g, 'CVS'],
  // Quem decide é a gerência (glossário v1.61.0); o texto gravado não muda.
  // (a ocorrência aceita vem antes: "aceita pelo administrador" → "deferida pela gerência")
  [/\baceita pelo administrador\b/g, 'deferida pela gerência'],
  [/\b(d|a|pel)o administrador\b/g, (_, p) => ({ d: 'da', a: 'à', pel: 'pela' }[p]) + ' gerência'],
  [/\bo administrador\b/g, 'a gerência'],
  [/\b(d|pel)a chefia\b/g, '$1a gerência'],
  [/(^|\s)(à|a) chefia\b/g, '$1$2 gerência'],
  [/\bManifestação do servidor autuante\b/g, 'Manifestação do fiscal autuante'],
  // Redação v1.63.0 dos textos gravados pela importação: os registros antigos
  // são exibidos já no padrão novo (o texto gravado não muda).
  [/\b[Aa] inspeção CONTROLE (\S+)/g, (m, c) => (m[0] === 'A' ? 'A' : 'a') + ' inspeção de controle nº ' + c],
  [/\(CONTROLE (\S+?)\)/g, '(controle nº $1)'],
  [/\b(o dia) (\d{4})-(\d{2})-(\d{2})\b/g, 'a data $4/$3/$2'],
  [/\bafastamento aceito\b/g, 'afastamento deferido'],
  [/ — sincronizado automaticamente do VISA\b/g, ' — registro automático a partir da escala de férias'],
  [/\bsincronizada automaticamente do VISA\b/g, 'registrada automaticamente a partir da escala de férias'],
  [/\bLançamento manual do 360\b/g, 'Lançamento 360'],
  [/ — aguardando nova autorização da gerência$/, '; aguarda nova autorização da gerência.'],
];
function _suavizarCaixaAlta(texto) {
  let t = String(texto == null ? '' : texto);
  for (const [re, novo] of _TROCAS_TEXTO_GRAVADO) t = t.replace(re, novo);
  for (const w of _CAIXA_ALTA_SUAVIZAR) {
    t = t.replace(new RegExp('\\b' + w + '\\b', 'g'), w.toLowerCase());
  }
  return t;
}

// Link discreto "ver base legal" (fechado por padrão). Aceita texto ou lista;
// ignora vazios e repetidos. Sem citação, não renderiza nada.
function baseLegalLinkHtml(citacoes) {
  const lista = (Array.isArray(citacoes) ? citacoes : [citacoes])
    .map(c => String(c == null ? '' : c).trim()).filter(Boolean);
  const unicas = [...new Set(lista)];
  if (!unicas.length) return '';
  return `<details class="base-legal" style="margin-top:14px;font-size:.78em;color:#8a94a6">` +
    `<summary style="cursor:pointer;list-style:none;display:inline;text-decoration:underline dotted">` +
    `ver base legal</summary>` +
    `<div style="margin-top:6px;line-height:1.5">${unicas.map(c => escHtml(c)).join('<br>')}</div>` +
    `</details>`;
}

// ── "Detalhes" do lançamento decidido (substitui o ⚖️ das tabelas) ───────
// Um link pequeno e cinza ao lado do status abre a janela com o resumo e,
// fechada dentro dela, a base legal. Só aparece quando há o que mostrar.
function detalhesLancamentoHtml(m) {
  if (!m || !m.dispositivo_legal) return '';
  if (!['aceito', 'homologado', 'fechado'].includes(m.status)) return '';
  const pontos = m.pontos_homologado != null ? m.pontos_homologado : m.pontos;
  return ` <a href="#" class="detalhes-lanc" role="button"` +
    ` style="font-size:.72em;color:#8a94a6;text-decoration:underline dotted"` +
    ` title="Detalhes do lançamento"` +
    ` data-controle="${escHtml(m.controle || '')}"` +
    ` data-pontos="${escHtml(pontos == null ? '' : String(pontos))}"` +
    ` data-status="${escHtml(m.status || '')}"` +
    ` data-dispositivo="${escHtml(m.dispositivo_legal)}">detalhes</a>`;
}

function abrirDetalhesLancamento(ds) {
  _initDetalhesLancModal();
  const modal = document.getElementById('modal-detalhes-lanc');
  if (!modal) return;
  const rotulo = { aceito: 'homologado', homologado: 'homologado', fechado: 'homologado e fechado' }[ds.status] || ds.status || '—';
  modal.querySelector('#dl-body').innerHTML =
    `<ul style="list-style:none;padding:0;margin:0;line-height:1.9">` +
    (ds.controle ? `<li><strong>Lançamento:</strong> ${escHtml(ds.controle)}</li>` : '') +
    `<li><strong>Situação:</strong> ${escHtml(rotulo)}</li>` +
    (ds.pontos !== '' && ds.pontos != null ? `<li><strong>Pontos:</strong> ${escHtml(ds.pontos)}</li>` : '') +
    `</ul>` +
    baseLegalLinkHtml(ds.dispositivo);
  modal.style.display = 'flex';
}

function _initDetalhesLancModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-detalhes-lanc')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-detalhes-lanc" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:440px">` +
    `<div class="modal-header"><span>📄 Detalhes do lançamento</span>` +
    `<button class="modal-close" id="dl-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="dl-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="dl-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-detalhes-lanc');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('dl-close').addEventListener('click', hide);
  document.getElementById('dl-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

function _onDetalhesLancActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.detalhes-lanc') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirDetalhesLancamento(el.dataset);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', _onDetalhesLancActivate);
  document.addEventListener('keydown', _onDetalhesLancActivate);
}

window.semCitacaoLegal         = semCitacaoLegal;
window.baseLegalLinkHtml       = baseLegalLinkHtml;
window.detalhesLancamentoHtml  = detalhesLancamentoHtml;
window.abrirDetalhesLancamento = abrirDetalhesLancamento;
window.suavizarCaixaAlta       = _suavizarCaixaAlta;

// Expose globals
window.TABELA_PONTUACAO = TABELA_PONTUACAO;
window.TIPOS_ATIVIDADE  = TIPOS_ATIVIDADE;
window.MESES            = MESES;
window.fmtData          = fmtData;
window.nomeCurto        = nomeCurto;
window.badge            = badge;
window.rotuloSituacao   = rotuloSituacao;
window.rotuloSituacaoOcorrencia = rotuloSituacaoOcorrencia;
window.rotuloTipoAtividade = rotuloTipoAtividade;
window.fmtCompetencia   = fmtCompetencia;
window.alerta           = alerta;
window.msgErro          = msgErro;
window.msgErroTecnico   = msgErroTecnico;
window.ORIENTACAO_GERENCIA = ORIENTACAO_GERENCIA;
window.rotuloCampoOrigem = rotuloCampoOrigem;
window.valorCampoOrigem  = valorCampoOrigem;
window.mesAnoLabel      = mesAnoLabel;
window.escHtml          = escHtml;
window.complexidadeDecreto = complexidadeDecreto;
window.formatComplexidade  = formatComplexidade;
window.complexidadeHtml    = complexidadeHtml;
window.dispositivoLegal         = dispositivoLegal;
window.dispositivoLegalOcorrencia = dispositivoLegalOcorrencia;
window.TIPOS_OCORRENCIA         = TIPOS_OCORRENCIA;
window.labelOcorrencia          = labelOcorrencia;
window.round2               = round2;
window.formatPontos         = formatPontos;
window.FATOR_30H             = FATOR_30H;
window.FISCAIS_30H           = FISCAIS_30H;
window.ehFiscal30h           = ehFiscal30h;
window.compararFiscais30h    = compararFiscais30h;
window.pontosComFator30h     = pontosComFator30h;
window.pontosHomologadosReplicados = pontosHomologadosReplicados;
window.motivoForaDoLoteHomologacao = motivoForaDoLoteHomologacao;
window.ehOrigemPlantaoFiscal       = ehOrigemPlantaoFiscal;
window.carregarFeriadosMunicipais = carregarFeriadosMunicipais;
window.feriadosEmCache          = feriadosEmCache;
window.feriadosMoveisNacionais  = feriadosMoveisNacionais;
window.ehDiaUtil                = ehDiaUtil;
window.prazoEfetivo             = prazoEfetivo;
window.cumpridoForaDoPrazo      = cumpridoForaDoPrazo;
window.diasUteisNoMes           = diasUteisNoMes;
window.MEDIA_PRODUTIVIDADE_OCORRENCIA = MEDIA_PRODUTIVIDADE_OCORRENCIA;
window.taxaDiariaOcorrencia     = taxaDiariaOcorrencia;
window.diasDaOcorrenciaPorMes   = diasDaOcorrenciaPorMes;
window.periodosSeSobrepoem      = periodosSeSobrepoem;
window.normalizarNome           = normalizarNome;
// ─────────────────────────────────────────────────────────────
// Balões das colunas Tipo e Origem da Demanda (Conferência e Meus Lançamentos)
// Só apresentação: o valor gravado (tipo_codigo / motivo_os) não muda. O texto
// completo vai no title, para o balão poder usar o rótulo curto.
// ─────────────────────────────────────────────────────────────
const BALAO_TIPO = {
  VIS: { ico: '🔎', txt: 'Inspeção',               cor: 'verde'   },
  ARQ: { ico: '📐', txt: 'Análise de projeto',     cor: 'azul'    },
  PLT: { ico: '🚨', txt: 'Plantão',                cor: 'laranja' },
  COL: { ico: '🧪', txt: 'Coleta de amostra',      cor: 'teal'    },
  MAN: { ico: '✍️', txt: 'Manifestação',           cor: 'rosa'    },
  CUR: { ico: '🎓', txt: 'Curso / evento',         cor: 'indigo'  },
  REL: { ico: '📄', txt: 'Relatório técnico',      cor: 'ardosia' },
  RLH: { ico: '📑', txt: 'Relatório harmonizado',  cor: 'ciano'   },
  SRV: { ico: '🛠️', txt: 'Serviço técnico',        cor: 'marrom'  },
  OPF: { ico: '🚔', txt: 'Operação fiscal',        cor: 'verm'    },
  CER: { ico: '📜', txt: 'Certidão',               cor: 'oliva'   },
  RPA: { ico: '🏷️', txt: 'Análise de RPA',         cor: 'amar'    },
};
// Chave = motivo_os sem acento, maiúsculo (como o import do WCVS compara).
const BALAO_ORIGEM = {
  'DE OFICIO':        { ico: '🏛️', txt: 'De ofício',        cor: 'azul'    },
  'PROTOCOLO':        { ico: '📨', txt: 'Protocolo',        cor: 'teal'    },
  'DENUNCIA':         { ico: '📣', txt: 'Denúncia',         cor: 'verm'    },
  'REQUERIMENTO':     { ico: '📝', txt: 'Requerimento',     cor: 'indigo'  },
  'PLANTAO FISCAL':   { ico: '🚨', txt: 'Plantão fiscal',   cor: 'laranja' },
  'VIGILANCIA ATIVA': { ico: '📡', txt: 'Vigilância ativa', cor: 'amar'    },
  'TRANSICAO 360':    { ico: '🔄', txt: '360',              cor: 'roxo'    },
};
// Sem motivo_os (lançamentos que não vêm de OS): a origem do próprio registro.
const BALAO_ORIGEM_REGISTRO = {
  sim_csv:     { ico: '🧾', txt: 'Auditoria (SIM)', cor: 'ciano'   },
  ferias_visa: { ico: '🏖️', txt: 'Férias',          cor: 'oliva'   },
  ocorrencia:  { ico: '📌', txt: 'Ocorrência',      cor: 'rosa'    },
};
// Só o ícone na tabela (o nome vai no title/hint e no aria-label); o rótulo
// .balao-txt aparece apenas no layout de cartão do celular, onde não há hover.
function _balaoHtml(b, titulo) {
  const t = escHtml(titulo || b.txt);
  return `<span class="balao balao-${b.cor}" title="${t}" aria-label="${t}" role="img">` +
    `<span class="balao-ico" aria-hidden="true">${b.ico}</span>` +
    `<span class="balao-txt" aria-hidden="true">${escHtml(b.txt)}</span></span>`;
}
function tipoBalaoHtml(m) {
  const cod = (m && m.tipo_codigo) || '';
  const t = (typeof TIPOS_ATIVIDADE !== 'undefined' ? TIPOS_ATIVIDADE : []).find(x => x.codigo === cod);
  const nome = (t && t.nome) || (m && m.tipo_nome) || cod;
  if (!nome) return '—';
  return _balaoHtml(BALAO_TIPO[cod] || { ico: '📋', txt: nome, cor: 'cinza' }, 'Tipo: ' + nome);
}
function origemBalaoHtml(m) {
  const bruto = String((m && m.motivo_os) || '').trim();
  if (bruto) {
    const chave = bruto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ');
    const b = BALAO_ORIGEM[chave] || { ico: '📌', txt: bruto, cor: 'cinza' };
    return _balaoHtml(b, 'Origem da demanda: ' + b.txt);
  }
  const reg = BALAO_ORIGEM_REGISTRO[m && m.origem];
  if (reg) return _balaoHtml(reg, 'Origem da demanda: ' + reg.txt);
  return _balaoHtml({ ico: '✍️', txt: 'Atividade', cor: 'cinza' }, 'Origem da demanda: Atividade (lançada pelo fiscal, sem ordem de serviço)');
}
// Origem do CNAE e área deixaram de ser colunas: seguem no title da
// Complexidade, para quem precisar conferir.
function complexidadeTitulo(m) {
  const partes = [];
  if (m && m.cnae_origem) partes.push('Origem do CNAE: ' + m.cnae_origem);
  if (m && m.visa_area != null) partes.push('Área: ' + (Math.round(m.visa_area * 100) / 100) + ' m²');
  return partes.join(' · ');
}
window.tipoBalaoHtml      = tipoBalaoHtml;
window.origemBalaoHtml    = origemBalaoHtml;
window.complexidadeTitulo = complexidadeTitulo;
window.prazoWarningHtml          = prazoWarningHtml;
window.abrirForaPrazo            = abrirForaPrazo;
window.zeradoWarningHtml         = zeradoWarningHtml;
window.abrirZeradoMotivo         = abrirZeradoMotivo;
window.reabertoWarningHtml       = reabertoWarningHtml;
window.cnaeMigradoWarningHtml    = cnaeMigradoWarningHtml;
window.abrirReaberto             = abrirReaberto;
window.fiscaisCountHtml          = fiscaisCountHtml;
window.abrirFiscais              = abrirFiscais;
window.documentoComNumeroHtml    = documentoComNumeroHtml;
window.fiscaisAlertaHtml         = fiscaisAlertaHtml;
window.abrirFiscaisAlerta        = abrirFiscaisAlerta;
window.CNAE_ALTA_INDICADA        = CNAE_ALTA_INDICADA;
window.cnaeAltaIndicada          = cnaeAltaIndicada;
window.cnaeAltaIndicadaHtml      = cnaeAltaIndicadaHtml;
window.setCnaeAltaAlertaAtivo    = setCnaeAltaAlertaAtivo;
window.abrirCnaeAltaIndicada     = abrirCnaeAltaIndicada;
window.recusaAlterada            = recusaAlterada;
window.recusaAlteradaWarningHtml = recusaAlteradaWarningHtml;
window.abrirRecusaAlterada       = abrirRecusaAlterada;
window.motivoRecusaHtml          = motivoRecusaHtml;
window.abrirMotivoRecusa         = abrirMotivoRecusa;
window.alertaRecusadosHtml       = alertaRecusadosHtml;
window.visaAppSidebarLink        = visaAppSidebarLink;

// ─────────────────────────────────────────────────────────────
// Autorização do 3º fiscal em diante × composição da equipe
// ─────────────────────────────────────────────────────────────
// A autorização do gestor vale para a EQUIPE que ele viu ao autorizar, não
// para o lançamento: incluir, trocar ou retirar fiscal (no WCVS ou no
// Lançamento 360) revoga a autorização, e o 3º fiscal em diante volta a
// `pendente` até nova autorização. Mudar CNAE, documento ou nº não revoga.
// A chave é a lista de nomes normalizada e ORDENADA (a ordem em que os
// fiscais foram digitados não importa — só quem está na equipe).
function equipeChave(nomes) {
  if (!Array.isArray(nomes) || !nomes.length) return '';
  return nomes
    .map(n => String(n || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase().replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .sort()
    .join('|');
}

// A autorização gravada em `existente` ainda vale para a equipe `nomesAtuais`?
// Sem a chave gravada (autorização anterior a esta regra), a referência é a
// equipe que o lançamento tinha antes desta gravação (`fiscais_participantes`
// do próprio documento): a equipe mudou agora → revoga.
function autorizacaoTerceiroVigente(existente, nomesAtuais) {
  if (!existente || existente.terceiro_autorizado !== true) return false;
  const atual = equipeChave(nomesAtuais);
  const referencia = existente.terceiro_autorizado_equipe ||
    equipeChave(existente.fiscais_participantes);
  if (!referencia || !atual) return true;   // sem como comparar: preserva
  return referencia === atual;
}

const MOTIVO_EQUIPE_ALTERADA =
  'A equipe da inspeção foi alterada após a autorização; aguarda nova autorização da gerência.';

// `motivo_pendencia` gravado (texto técnico, às vezes citando CSV/OS) → frase
// curta e tranquila para o fiscal. O texto gravado continua igual (a
// Conferência e a importação dependem dele).
function motivoPendenciaFiscal(motivo) {
  const t = String(motivo || '');
  if (/equipe/i.test(t) && /mudou|alterad/i.test(t)) {
    return 'A equipe mudou depois da autorização — aguardando nova autorização da gerência';
  }
  return 'Aguardando a autorização da gerência (equipe com mais de dois fiscais)';
}
window.motivoPendenciaFiscal       = motivoPendenciaFiscal;

window.equipeChave                 = equipeChave;
window.autorizacaoTerceiroVigente  = autorizacaoTerceiroVigente;
window.MOTIVO_EQUIPE_ALTERADA      = MOTIVO_EQUIPE_ALTERADA;

// ── Inspeção com mais de dois fiscais — liberação automática / em lote ──
// Flag da Parametrização (app_config/terceiro_fiscal_auto). Ligada, o 3º
// fiscal em diante não aguarda o "🔔 Autorizar":
//   - importação do CVS (js/visa-import.js): grava 'enviado' já autorizado;
//   - Lançamento manual do 360 (js/insp360.js): o fiscal grava 'enviado' com
//     `terceiro_liberacao: 'automatica'` (as rules não deixam o fiscal gravar
//     `terceiro_autorizado`);
//   - sessão do Administrador (js/visa-auto-import.js, a cada ~1 hora) e o workflow agendado (8h, 12h e 17h): libera
//     o que ainda estiver pendente na competência — rede de segurança.
// A página libera-terceiro-fiscal.html usa a mesma função para liberar, num
// clique, todos os pendentes de um mês (`terceiro_liberacao: 'lote'`).
const TERCEIRO_AUTO_POR = 'liberação automática (Parametrização)';

// Pendência do 3º fiscal em diante (CVS, 360 ou equipe alterada)? Outras
// pendências, se um dia existirem, não são tocadas.
function ehPendenteTerceiroFiscal(m) {
  if (!m || m.status !== 'pendente') return false;
  const t = String(m.motivo_pendencia || '');
  return /mais de dois fiscais/i.test(t) || (/equipe/i.test(t) && /mudou|alterad/i.test(t));
}

// Campos gravados ao liberar: os mesmos do "🔔 Autorizar" da Conferência
// (autorização persistente para ESTA equipe — RN-CNF-008), mais a origem.
function patchLiberacaoTerceiro(m, { por, modo, agoraISO } = {}) {
  return {
    status: 'enviado',
    motivo_pendencia: null,
    terceiro_autorizado: true,
    terceiro_autorizado_em: agoraISO || new Date().toISOString(),
    terceiro_autorizado_por: por || TERCEIRO_AUTO_POR,
    terceiro_autorizado_equipe: equipeChave(m && m.fiscais_participantes) || null,
    terceiro_autorizado_revogado_em: null,
    terceiro_liberacao: modo === 'lote' ? 'lote' : 'automatica',
  };
}

// Libera os pendentes do 3º fiscal em diante da competência mes/ano.
// Cada lançamento numa transação que só grava se ele ainda estiver pendente e
// na mesma revisão do fiscal (db_decidirManuais) — dois administradores ao
// mesmo tempo não se atropelam. Competência fechada do fiscal: não mexe.
//   modo: 'automatica' (flag) | 'lote' (página libera-terceiro-fiscal.html)
//   simulacao: só lista, não grava.
async function liberarPendentesTerceiroFiscal({ mes, ano, por, modo = 'lote', simulacao = false, onLog } = {}) {
  const log = typeof onLog === 'function' ? onLog : () => {};
  const res = { liberados: [], ignorados: [], erros: [], total: 0 };
  const pendentes = await window.db_getManuaisPendentes(mes, ano);
  res.total = pendentes.length;
  const fechado = new Map();
  const agoraISO = new Date().toISOString();
  for (const m of pendentes.sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')))) {
    if (!ehPendenteTerceiroFiscal(m)) {
      res.ignorados.push({ m, motivo: 'pendência que não é de 3º fiscal' });
      log('skip', m, 'pendência que não é de 3º fiscal');
      continue;
    }
    const email = String(m.fiscal_email || '').toLowerCase();
    if (!fechado.has(email)) {
      let f = null;
      try { f = typeof window.db_getFechamento === 'function' ? await window.db_getFechamento(m.fiscal_email, mes, ano) : null; } catch (_) { f = null; }
      fechado.set(email, !!f);
    }
    if (fechado.get(email)) {
      res.ignorados.push({ m, motivo: 'competência fechada do fiscal' });
      log('skip', m, 'competência fechada do fiscal');
      continue;
    }
    if (simulacao) { res.liberados.push(m); log('ok', m, 'será liberado'); continue; }
    try {
      await window.db_decidirManuais([{
        id: m.id,
        esperado: { status: 'pendente', revisao_fiscal: m.revisao_fiscal || 0 },
        patch: patchLiberacaoTerceiro(m, { por, modo, agoraISO }),
      }]);
      res.liberados.push(m);
      log('ok', m, 'liberado');
    } catch (e) {
      if (e && e.code === 'LANCAMENTO_ALTERADO') {
        // Outro admin (ou o fiscal) mexeu antes: a próxima rodada confere de novo.
        res.ignorados.push({ m, motivo: 'alterado durante a liberação' });
        log('skip', m, 'alterado durante a liberação — tente de novo');
      } else {
        res.erros.push({ m, erro: e });
        log('erro', m, (e && e.message) || String(e));
      }
    }
  }
  return res;
}

window.TERCEIRO_AUTO_POR              = TERCEIRO_AUTO_POR;
window.ehPendenteTerceiroFiscal       = ehPendenteTerceiroFiscal;
window.patchLiberacaoTerceiro         = patchLiberacaoTerceiro;
window.liberarPendentesTerceiroFiscal = liberarPendentesTerceiroFiscal;

// Selo "✏️" na Conferência: o fiscal alterou o lançamento DEPOIS de enviá-lo
// (manual em lancamento.html?editar=ID; 360 na regravação da inspeção). Só
// enquanto aguarda decisão — decidido, a informação deixa de importar.
function alteradoFiscalHtml(m) {
  if (!m || !m.alterado_fiscal_em || !['enviado', 'pendente'].includes(m.status)) return '';
  const d = new Date(m.alterado_fiscal_em);
  const quando = isNaN(d) ? '' : d.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    timeZone: 'America/Sao_Paulo' });
  const n = Number(m.revisao_fiscal) || 0;
  const titulo = `Alterado pelo fiscal depois do envio${quando ? ' em ' + quando : ''}` +
    (n > 1 ? ` (${n} alterações)` : '');
  // Só o ícone (o texto completo fica na dica): a célula de Status já tem selo.
  return ` <span class="badge" style="background:#fff3cd;color:#7a5a00;border:1px solid #ffc107;cursor:help"` +
    ` title="${escHtml(titulo)}" aria-label="${escHtml(titulo)}">✏️</span>`;
}
window.alteradoFiscalHtml = alteradoFiscalHtml;

// ── Documento não entregue ao estabelecimento (📭) ──────────────────────
// Documentos que se entregam ao estabelecimento: vistoria (TI, TN, AI, AIP) e
// coleta de amostra. Nos demais (certidão, PAS/RPA, relatórios, manifestação,
// prorrogação) a pergunta não se aplica. Fonte única: ícone das telas e a
// pergunta "Documento entregue?" do Lançamento 360.
const _TIPOS_COM_ENTREGA = ['VIS', 'COL'];
function documentoExigeEntrega(tipoCodigo) {
  return _TIPOS_COM_ENTREGA.includes(String(tipoCodigo || '').toUpperCase());
}

// Ícone com modal explicativo. `gerencia` = true na Conferência (texto para a
// chefia); senão, o texto é para o próprio fiscal.
function docNaoEntregueHtml(m, gerencia) {
  if (!m || m.doc_nao_entregue !== true || !documentoExigeEntrega(m.tipo_codigo)) return '';
  const eh360 = m.origem === 'insp360';
  const ref = eh360 ? (m.insp360_numero || m.controle || '') : (m.visa_controle || m.controle || '');
  return ` <span class="doc-nao-entregue" role="button" tabindex="0"` +
    ` style="cursor:pointer" title="Documento não entregue — clique para ver"` +
    ` aria-label="Documento não entregue — clique para ver"` +
    ` data-ref="${escHtml(String(ref))}"` +
    ` data-data="${escHtml(m.data || '')}"` +
    ` data-documento="${escHtml(m.documento || '')}"` +
    ` data-numero="${escHtml(m.numero || '')}"` +
    ` data-origem="${eh360 ? '360' : 'cvs'}"` +
    ` data-fiscal="${escHtml(m.fiscal_nome || '')}"` +
    ` data-gerencia="${gerencia ? '1' : ''}">📭</span>`;
}

function abrirDocNaoEntregue(ds) {
  _initDocNaoEntregueModal();
  const modal = document.getElementById('modal-doc-nao-entregue');
  if (!modal) return;
  const origem = ds.origem === '360' ? 'Lançamento manual do 360' : 'CVS';
  const p = String(ds.data || '').slice(0, 10).split('-');
  const dataBR = p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : '';
  const doc = (ds.documento || '') + (ds.numero ? ` nº ${ds.numero}` : '');
  const ehGerencia = ds.gerencia === '1';
  const linha = [
    ds.ref ? `Inspeção <strong>${escHtml(ds.ref)}</strong>` : '',
    dataBR ? escHtml(dataBR) : '',
    doc ? escHtml(doc) : '',
    ehGerencia && ds.fiscal ? 'fiscal ' + escHtml(ds.fiscal) : '',
    'origem ' + escHtml(origem),
  ].filter(Boolean).join(' · ');
  const texto = ehGerencia
    ? 'O fiscal marcou este documento como <strong>não entregue</strong> ao regulado. Confira antes de homologar.'
    : `Este documento está marcado como <strong>não entregue</strong> ao regulado. Se ele foi entregue, corrija no ${escHtml(origem)}.`;
  modal.querySelector('#dne-body').innerHTML =
    `<p style="margin:0 0 10px;color:var(--cinzaT, #5a6474);font-size:.9em">${linha}</p><p style="margin:0">${texto}</p>`;
  modal.style.display = 'flex';
}

function _initDocNaoEntregueModal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-doc-nao-entregue')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-doc-nao-entregue" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:460px">` +
    `<div class="modal-header"><span>📭 Documento não entregue</span>` +
    `<button class="modal-close" id="dne-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="dne-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="dne-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-doc-nao-entregue');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('dne-close').addEventListener('click', hide);
  document.getElementById('dne-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

function _onDocNaoEntregueActivate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.doc-nao-entregue') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  abrirDocNaoEntregue(el.dataset);
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', _onDocNaoEntregueActivate);
  document.addEventListener('keydown', _onDocNaoEntregueActivate);
}

window.documentoExigeEntrega = documentoExigeEntrega;
window.docNaoEntregueHtml    = docNaoEntregueHtml;

// ── Check do documento do 360 (ícone 🔖) ────────────────────────────────
// Marcador: informação agregadora, não obrigatória (o PDF pode nem ser anexado).
// Lançamento 360 com o PDF do documento anexado: o app conferiu no PDF o
// traço da assinatura de cada fiscal e do contribuinte (js/pdf360-
// assinaturas.js) e gravou o resumo em `assinaturas_360`. Na tabela, um
// ícone só, do tamanho do 📭 (a cara da página não muda):
//   verde   = todos os fiscais e o contribuinte assinaram (e nº/CNPJ/data batem);
//   amarelo = falta assinatura ou há uma para conferir no PDF;
//   cinza   = PDF não anexado (só em documento entregue ao estabelecimento).
// Clicar abre a janela com o detalhe e o "Abrir PDF" (até o fechamento).
const _ASS360_ROTULO = {
  ok: '✅', conferir: '⚠️', branco: '❌', ausente: '❌',
};
const _ASS360_TEXTO = {
  ok: '', conferir: 'conferir no PDF', branco: 'quadro de assinatura em branco', ausente: 'assinatura não encontrada no PDF',
};

function assinaturas360Estado(m) {
  if (!m || m.origem !== 'insp360') return null;
  const r = m.assinaturas_360;
  if (r && typeof r === 'object' && Array.isArray(r.fiscais)) return r.completo ? 'ok' : 'falta';
  return documentoExigeEntrega(m.tipo_codigo) ? 'sem' : null;
}

// Tipo da assinatura digital (js/pdf360-assinaturas.js → rotuloCertificado).
function _rotuloCert360(cert) {
  if (!cert) return '';
  return cert.tipo === 'govbr' ? 'gov.br' : cert.tipo === 'icp' ? 'certificado ICP-Brasil' : 'certificado digital';
}
// " — 🔏 gov.br (AC …)" ao lado do nome, na janela ✍️.
function _certHtml360(cert, status) {
  if (!cert) return '';
  if (status !== 'ok') return `🔏 assinatura digital: <strong style="color:var(--amar, #8a6100)">${escHtml(cert.motivo || 'não verificada')}</strong>`;
  return `🔏 ${escHtml(_rotuloCert360(cert))}${cert.ac ? ' (' + escHtml(cert.ac) + ')' : ''}` +
    (cert.aviso ? ` <em style="color:var(--amar, #8a6100)">— ${escHtml(cert.aviso)}</em>` : '');
}

function _ass360Resumo(r) {
  if (!r) return 'PDF do 360 não anexado — entrega não comprovada';
  const ok = r.fiscais.filter(f => f.status === 'ok').length;
  const n = r.fiscais.length;
  const cert = r.responsavel && r.responsavel.certificado;
  if (r.completo) return `Assinado ${n === 1 ? 'pelo fiscal' : `pelos ${n}/${n} fiscais`} e pelo contribuinte` +
    (cert ? ` (${_rotuloCert360(cert)})` : '');
  const partes = [`${ok}/${n} fiscais assinaram`];
  partes.push(r.regulado_ok ? (cert ? `contribuinte assinou (${_rotuloCert360(cert)})` : 'contribuinte assinou')
    : (r.responsavel && r.responsavel.status === 'conferir') ? 'assinatura do contribuinte a conferir'
    : 'falta a assinatura do contribuinte');
  if (r.documento_confere === false) partes.push('nº/CNPJ/data do PDF não conferem');
  return partes.join(' · ');
}

function assinaturas360Html(m) {
  const estado = assinaturas360Estado(m);
  if (!estado) return '';
  const dica = 'Check do documento — clique para ver';
  return ` <span class="ass360 ass360-${estado}" role="button" tabindex="0"` +
    ` title="${escHtml(dica)}" aria-label="${escHtml(dica)}"` +
    ` data-ass360-id="${escHtml(m.id || '')}">🔖</span>`;
}

// Registro dos lançamentos exibidos (a janela lê o resumo daqui, sem
// repetir o objeto no HTML). As páginas chamam ao redesenhar a tabela.
const _ass360Docs = new Map();
function registrarAssinaturas360(lista) {
  for (const m of (lista || [])) if (m && m.id) _ass360Docs.set(m.id, m);
}

function _fmtQuando360(q) {
  if (!q) return '';
  const [d, h] = String(q).split(' ');
  const p = d.split('-');
  return (h ? h.slice(0, 5) : '') + (p.length === 3 ? ` (${p[2]}/${p[1]})` : '');
}

// Corpo da janela 🔖: só ✅/❌, nomes e horários. Sem explicações (pedido da
// chefia): quem não assinou aparece só com ❌ e o nome; sem selo do
// certificado; de nº/CNPJ/data, só o que NÃO confere.
function _ass360CorpoHtml(m) {
  const r = m.assinaturas_360 && Array.isArray(m.assinaturas_360.fiscais) ? m.assinaturas_360 : null;
  let html = '';
  if (!r) {
    html = '<p style="margin:0 0 8px">PDF não anexado.</p>';
  } else {
    const linha = (ic, txt) => `<li style="margin:2px 0">${ic} ${txt}</li>`;
    html += '<ul style="list-style:none;padding:0;margin:0 0 8px;line-height:1.6">';
    for (const f of r.fiscais) {
      const extra = f.status === 'ok'
        ? [f.matricula ? 'mat. ' + escHtml(f.matricula) : '', escHtml(_fmtQuando360(f.quando))].filter(Boolean).join(' — ')
        : '';
      html += linha(_ASS360_ROTULO[f.status] || '❌', `${escHtml(f.nome)}${extra ? ' — ' + extra : ''}`);
    }
    const resp = r.responsavel || {};
    const respExtra = resp.status === 'ok' ? escHtml(_fmtQuando360(resp.quando)) : '';
    html += linha(_ASS360_ROTULO[resp.status] || '❌',
      `Contribuinte${resp.nome ? ': ' + escHtml(resp.nome) : ''}${respExtra ? ' — ' + respExtra : ''}`);
    html += '</ul>';
    const c = r.confere || {};
    const diverge = [['nº', c.numero], ['CNPJ', c.cnpj], ['data', c.data]]
      .filter(([, v]) => v === false).map(([rot]) => `${rot} não confere`);
    if (diverge.length) html += `<p style="margin:0 0 8px;color:var(--verm, #b42318)"><strong>${diverge.join(' · ')}</strong></p>`;
  }
  const apagado = m.pdf360_apagado_em || m.status === 'fechado';
  if (m.pdf360_url && !apagado) {
    html += `<button type="button" class="btn btn-outline btn-sm" id="ass360-abrir">📄 Abrir PDF</button>`;
  } else if (r && (apagado || m.pdf360_path === null)) {
    html += '<p class="text-muted" style="margin:0;font-size:.85em">📄 PDF apagado no fechamento.</p>';
  }
  return html;
}

function abrirAssinaturas360(id) {
  const m = _ass360Docs.get(id);
  if (!m) return;
  _initAssinaturas360Modal();
  const modal = document.getElementById('modal-ass360');
  if (!modal) return;
  const doc = (m.documento || '') + (m.numero ? ` nº ${m.numero}` : '');
  // "Check do documento": a palavra "assinatura" não aparece na tela.
  modal.querySelector('#ass360-titulo').textContent = '🔖 Check do documento' + (doc ? ' — ' + doc : '');
  modal.querySelector('#ass360-body').innerHTML = _ass360CorpoHtml(m);
  const btn = modal.querySelector('#ass360-abrir');
  if (btn) btn.addEventListener('click', () => abrirPdf360(m.pdf360_url, !!m.pdf360_gzip, btn));
  modal.style.display = 'flex';
}

// Abre o PDF numa nova aba. Guardado compactado (gzip): baixa e descompacta
// no navegador — o Storage só devolve o arquivo. A aba é aberta já no
// clique (senão o bloqueador de pop-up do celular impede).
async function abrirPdf360(url, gzip, btn) {
  if (!url) return;
  if (!gzip) { window.open(url, '_blank', 'noopener'); return; }
  const aba = window.open('', '_blank');
  const rotulo = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Abrindo…'; }
  try {
    if (typeof DecompressionStream !== 'function') throw new Error('este navegador não descompacta arquivos — atualize-o');
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(resp.status === 404 ? 'o PDF já foi apagado' : 'HTTP ' + resp.status);
    const blob = await new Response(resp.body.pipeThrough(new DecompressionStream('gzip'))).blob();
    const pdf = new Blob([blob], { type: 'application/pdf' });
    const link = URL.createObjectURL(pdf);
    if (aba) aba.location.href = link; else window.open(link, '_blank');
    setTimeout(() => URL.revokeObjectURL(link), 5 * 60 * 1000);
  } catch (e) {
    if (aba) aba.close();
    const msg = e && e.message ? e.message : String(e);
    // "Failed to fetch" / "Load failed" (Safari) = o Storage não liberou este
    // endereço do site (CORS do bucket — README, "Configuração de CORS").
    const cors = /failed to fetch|load failed|networkerror/i.test(msg);
    alert('Não foi possível abrir o PDF (' + msg + ').' + (cors
      ? '\n\nSe a internet está funcionando, o Firebase Storage não liberou este endereço do site ' +
        '(configuração de CORS do bucket). Avise o administrador do sistema.'
      : ''));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = rotulo; }
  }
}

function _initAssinaturas360Modal() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('modal-ass360')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    `<div id="modal-ass360" class="modal-backdrop" style="display:none">` +
    `<div class="modal" style="max-width:480px">` +
    `<div class="modal-header"><span id="ass360-titulo">🔖 Check do documento</span>` +
    `<button class="modal-close" id="ass360-close" aria-label="Fechar">✕</button></div>` +
    `<div class="modal-body" id="ass360-body"></div>` +
    `<div class="modal-footer"><button class="btn btn-default" id="ass360-close2">Fechar</button></div>` +
    `</div></div>`;
  document.body.appendChild(wrap.firstElementChild);
  const modal = document.getElementById('modal-ass360');
  const hide = () => { modal.style.display = 'none'; };
  document.getElementById('ass360-close').addEventListener('click', hide);
  document.getElementById('ass360-close2').addEventListener('click', hide);
  modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') hide();
  });
}

function _onAssinaturas360Activate(e) {
  const el = e.target && e.target.closest ? e.target.closest('.ass360') : null;
  if (!el) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  e.stopPropagation();
  abrirAssinaturas360(el.dataset.ass360Id);
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', _onAssinaturas360Activate, true);
  document.addEventListener('keydown', _onAssinaturas360Activate, true);
}

window.assinaturas360Estado    = assinaturas360Estado;
window.assinaturas360Html      = assinaturas360Html;
window.registrarAssinaturas360 = registrarAssinaturas360;
window.abrirAssinaturas360     = abrirAssinaturas360;
window.abrirPdf360             = abrirPdf360;

// ── Sidebar retrátil (tablet/desktop) ───────────────────────────────────
// Botão no fim do menu lateral recolhe o menu numa faixa só de ícones e
// devolve. No tablet (tela de toque de 769 a 1366 px) o menu já abre
// recolhido; a escolha do usuário fica no aparelho (localStorage) e vale para
// todas as páginas. No celular (≤ 768 px) segue o ☰ de sempre — o botão some.
// As páginas regravam o innerHTML do #sidebar depois do login: um observer
// recoloca o botão e os títulos (dica com o nome do item) a cada regravação.
(function sidebarRetratil() {
  const CHAVE = 'rmpf_sidebar_retraida';
  function ehTablet() {
    try { return window.matchMedia('(min-width: 769px) and (max-width: 1366px) and (pointer: coarse)').matches; }
    catch (e) { return false; }
  }
  function lerPreferencia() {
    try { const v = localStorage.getItem(CHAVE); if (v === '1' || v === '0') return v === '1'; } catch (e) {}
    return ehTablet();
  }
  function iniciar() {
    const nav = document.querySelector('.app-sidebar');
    const layout = nav && nav.closest('.app-layout');
    if (!nav || !layout) return;
    const aplicar = (retraida) => {
      layout.classList.toggle('sb-retraida', retraida);
      const b = nav.querySelector('.sidebar-retrair');
      if (b) {
        b.textContent = retraida ? '»' : '« Recolher menu';
        b.title = retraida ? 'Expandir o menu' : 'Recolher o menu';
        b.setAttribute('aria-expanded', retraida ? 'false' : 'true');
      }
    };
    // Celular: o nome do usuário sai do cabeçalho (não cabe) e aparece no
    // topo da gaveta do menu. Lê do #header-nome, que cada página preenche.
    const garantirUsuario = () => {
      const origem = document.getElementById('header-nome');
      const nome = origem ? origem.textContent.trim() : '';
      let u = nav.querySelector('.sidebar-usuario');
      if (!nome || nome === '—') { if (u) u.remove(); return; }
      if (!u) {
        u = document.createElement('div');
        u.className = 'sidebar-usuario';
        nav.insertBefore(u, nav.firstChild);
      }
      if (u.textContent !== nome) u.textContent = nome;
    };
    const garantirBotao = () => {
      nav.querySelectorAll('.sidebar-link').forEach(a => {
        if (!a.title) a.title = a.textContent.replace(/\s+/g, ' ').trim();
      });
      garantirUsuario();
      if (nav.querySelector('.sidebar-retrair')) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sidebar-retrair';
      b.addEventListener('click', () => {
        const r = !layout.classList.contains('sb-retraida');
        try { localStorage.setItem(CHAVE, r ? '1' : '0'); } catch (e) {}
        aplicar(r);
      });
      // No topo do menu (sempre à vista), não no rodapé da tela.
      nav.insertBefore(b, nav.firstChild);
      aplicar(layout.classList.contains('sb-retraida'));
    };
    layout.classList.toggle('sb-retraida', lerPreferencia());
    garantirBotao();
    new MutationObserver(garantirBotao).observe(nav, { childList: true, subtree: true });
    const nomeEl = document.getElementById('header-nome');
    if (nomeEl) new MutationObserver(garantirUsuario).observe(nomeEl, { childList: true, characterData: true, subtree: true });
  }
  if (typeof document === 'undefined') return;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();

// ── Gaveta do menu no celular: toque fora fecha ─────────────────────────
// No celular (≤ 768 px) o menu é uma gaveta que não cobre a tela inteira;
// tocar na área escurecida (fora do menu e do ☰) fecha, como no VISA.
(function sidebarFecharFora() {
  if (typeof document === 'undefined') return;
  document.addEventListener('click', (ev) => {
    const nav = document.getElementById('sidebar');
    if (!nav || !nav.classList.contains('open')) return;
    if (nav.contains(ev.target)) return;
    const ham = document.getElementById('hamburger');
    if (ham && ham.contains(ev.target)) return;
    nav.classList.remove('open');
    if (ham) ham.setAttribute('aria-expanded', 'false');
    ev.preventDefault();
    ev.stopPropagation();
  }, true);
})();
