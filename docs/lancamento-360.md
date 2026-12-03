# Lançamento 360 — inspeção digitada na fase de transição

> Página `lancamento-360.html` · módulo `js/insp360.js` · motor de cálculo em
> `js/visa-import.js` · regras em `VISA/firestore.rules` (deploy manual).

## 1. Para que serve

O "360" é o sistema transacional que vai substituir o CVS (WCVS/Paradox). Até
ele existir por inteiro, a inspeção que hoje chega ao RMPF pelo `inspecoes.csv`
pode ser **digitada** no Lançamento 360, com o cálculo da produção na hora.

- A página fica disponível a **todo fiscal** (menu "🔄 Lançamento 360"), para ir
  se familiarizando: preenche e vê o cálculo.
- **Só salva** quem está marcado como **Participante da Transição 360** no Admin
  de usuários do VISA (`admin.html` › Editar usuário; campo
  `usuarios.transicao360 = true`; disponível para o **Perfil RMPF** Fiscal, não o
  Grupo VISA — quem é, por ex., Grupo Administrador + Perfil Fiscal pode participar).

## 2. Decisões de negócio

| Tema | Regra |
|---|---|
| Efeito do salvamento | Gera lançamentos de produção em `manuais` (origem `insp360`), que seguem para a Conferência como qualquer outro. |
| CVS × 360 | **Convivem.** Enquanto o CVS estiver em uso, a mesma inspeção pode chegar pelos dois caminhos; o gestor homologa um e recusa o outro. A Conferência marca o par com o selo amarelo **CVS×360** (mesmo fiscal + data + regulado + CNAE; recusado não conta). |
| Modalidade / OS | Um único tipo de OS, sem número: **"TRANSIÇÃO 360"**. Sem nº de OS/Ofício/Protocolo/Denúncia, sem prazo, sem "fora do prazo". Por isso a modalidade "PLANTÃO FISCAL" (que zera a vistoria) não existe no 360. |
| Campos | Só os que entram no cálculo: regulado, data da visita, documento lavrado (TIPO), nº impresso, documento entregue, CNAE informado, CNAEs extras, fiscais. Demais colunas do `inspecoes.csv` (prazo, "necessita retorno", ação, meio…) ficam de fora por decisão do gestor: não entram na produção. |
| Tela dos CNAEs | Regulado com atividades no cadastro do CVS (`data/reg`): **"CNAE principal da inspeção"** é um combo só com essas atividades (código · descrição · tipo; com uma atividade só, já vem escolhida) e **"Outras atividades vistoriadas"** é uma lista vertical de marcar com as demais — nada entra no cálculo sem ser escolhido/marcado. Regulado sem atividade cadastrada (ou antes de escolher o regulado): digitação livre na tabela de competência (input + `datalist`, chips com ×). CNAE gravado fora do cadastro (edição antiga, troca de regulado) aparece sinalizado "fora do cadastro" para trocar/desmarcar. Antes (até dez/2026) eram chips de sugestão + input com `datalist`, que no Android abre como faixa horizontal com a tabela inteira — ilegível. |
| Link do portal 360 | Campo opcional "🔗 Link da inspeção no portal 360" (abaixo dos fiscais): o fiscal copia o endereço da barra do navegador com a inspeção aberta no 360 e cola. Só aceita `https://360.anapolis.go.gov.br/…` (`insp360LinkValido`, `js/utils.js`); grava `link_360` na inspeção e em cada lançamento, aparece como "🔗 360" na lista do 360 e, na Conferência, o próprio documento/nº vira o link (`documentoComLink360Html`). Sem campo novo nas rules. |
| Editar × Salvar | Formulário parado (página aberta, depois de salvar, Limpar/Cancelar): Salvar desativado e Editar da lista ativo. Em uso (inspeção aberta pelo Editar ou nova sendo digitada): Salvar ativo, Editar desativado em todas as linhas e Excluir desativado na inspeção aberta; "Limpar" vira "Cancelar edição". |
| Documentos | Os do CVS, **sem Orientação Sanitária** (saiu do catálogo do WCVS em 19/10/2026) e **sem Prorrogação** (no WCVS só existe no Plantão Fiscal, com o nº do TI prorrogado; vale 0 ponto). Inspeção 360 antiga com um desses documentos, ao ser editada, pede outro documento da lista. O motor da importação continua reconhecendo os dois. |
| Coautores | Gera um lançamento por CNAE para **cada fiscal da lista que também é 360**. Os demais continuam recebendo pela importação do CVS. A redução de dupla/trio conta **todos** os nomes. |
| 3º fiscal em diante | Entra `pendente` (sem OS, não há autorização prévia a conferir); o administrador autoriza na Conferência, como no CVS. Na Conferência, "🔔 Autorizar" vale para **todos** os pendentes da inspeção (agrupados por `insp360_numero`) e a autorização é definitiva **para a equipe autorizada** (`terceiro_autorizado` + `terceiro_autorizado_equipe`): incluir, trocar ou retirar fiscal na regravação revoga e o 3º em diante volta a `pendente` (RN-CNF-008). |
| Correção | O fiscal-360 edita/exclui a inspeção **só até a decisão do gestor**. Depois que algum lançamento dela fica `aceito`/`homologado`/`fechado`/`recusado`, a inspeção inteira fica **só leitura**, como o lançamento manual: "Editar" avisa e não abre, e `salvarInspecao360` recusa a gravação (senão incluir CNAE ou fiscal criaria lançamento novo num documento já decidido). Para corrigir, o gestor devolve o documento à fila ("↩ Pendente" na Conferência). A exclusão também fica bloqueada. |
| Prazo de lançamento | O prazo do lançamento manual (`db_validateDeadlineReleaseDate`) não se aplica — como no CVS. Competência fechada bloqueia. |
| Datas | Data da visita a partir de **03/11/2026** (início da Transição 360; outubro/2026 já fechado — `DATA_INICIO_360`, `js/insp360.js`) e não futura. |
| Validação ao salvar | Tudo o que a chefia confere é obrigatório (`validarInspecao360`, `js/insp360.js`): regulado, data, documento lavrado, **nº do documento em todo documento** (qualquer formato — a numeração do 360 não é a do talão do CVS; basta haver um nº), documento entregue (sem valor padrão; só em vistoria e coleta — nos demais documentos o campo fica desativado em "Não se aplica"), CNAE da tabela de competência (extras também) **e das atividades cadastradas do regulado** (`data/reg`, como o combo do CVS — regulado sem atividade cadastrada segue só a competência; falha na leitura do cadastro impede salvar), fiscais (com o logado, sem repetição). O Salvar fica ativo e lista as pendências, destacando os campos. |
| Duplicidade | A mesma inspeção não entra duas vezes: mesmo regulado + data + documento + nº do documento (nº sem espaços/caixa) já gravado no 360, por qualquer fiscal, é recusado ao salvar (`insp360Duplicada` + `db_getInsp360PorRegulado`, em `salvarInspecao360`), com o nº 360 existente na mensagem — corrige-se pelo "Editar". A própria inspeção em edição não conta. |
| Edição depois do envio | Cada regravação de lançamento existente grava `revisao_fiscal` + 1 e `alterado_fiscal_em/por`; a Conferência mostra **✏️ Alterado** e só grava a decisão se a revisão ainda for a exibida (RN-CNF-009). |
| Salvar grava o que está na tela | `salvar()` recalcula a partir do formulário atual antes de gravar (antes, o último campo alterado antes do clique podia se perder). |

## 3. Cálculo — o mesmo motor da importação

`js/visa-import.js` expõe o motor que a importação do `inspecoes.csv` usa, e o
360 chama exatamente as mesmas funções:

- `montarCnaeMapVisa(texto)` — `cnae.csv` → mapa de competência/complexidade (com override do Decreto 49.723/2023).
- `montarAlvosInspecaoVisa({...})` — CNAEs-alvo: informado + extras de competência, área (alta de alimentação IA/AG: 8/16/48, flag da Parametrização), redução dupla/trio (12→9, 6→3), teto guloso de 48. Documento **não entregue** em vistoria: a partir de 01/12/2026 pontua como entregue (só o alerta 📭, RN-CNF-010); antes do corte, só o CNAE informado (extras desconsiderados).
- `regraDiaVistoriaVisa({...})` — zeragem por plantão manual/escala (item 9), OPF (item 18), relatório técnico de alta (item 13) e item 4 da alimentação.

### 3.1 Não cumulatividade — igual ao CSV

As inspeções acumulam entre si. Plantão (item 9, inclusive pela escala da
gerência), operação fiscal (item 18) e relatório técnico de alta (item 13) não
acumulam com vistoria no mesmo dia. Vale nos dois sentidos, exatamente como para
o que vem do `inspecoes.csv`, porque as regras reconhecem a origem `insp360`
(`ehOrigemImportada`):

- `ehVistoriaQualquer` e `ehRelAltaImportada` incluem `insp360`;
- `ehPlantaoManual`, `ehOpfManual` e `ehAtividadeDiaInteiroManual` excluem `insp360`
  (uma "PRORROGAÇÃO" vira PLT com 0 pt e não é plantão manual).

| Sentido | Comportamento |
|---|---|
| Lançar plantão/OPF depois (`lancamento.html`, edição em `meus-lancamentos.html`) | Plantão bloqueado em dia com vistoria 360 que pontua; OPF bloqueada em dia com qualquer vistoria 360; serviço técnico (SRV) permitido — mesmas mensagens do CSV, citando "CVS, SIM ou Lançamento 360". |
| Lançar a inspeção no 360 depois — **fiscal logado** | A página lê os próprios lançamentos, ocorrências aceitas e escala: vistoria zerada (com `zerado_motivo` e ℹ️) ou não lançada em dia de ocorrência. A zeragem do próprio fiscal **não bloqueia** (a inspeção aconteceu e precisa ficar registrada; os colegas pontuam): aparece como aviso azul no topo da prévia e, ao Salvar, um aviso azul (sem janela modal, mesmo padrão do Lançar Atividade) traz o botão **💾 Salvar assim mesmo** — a ciência vale para o formulário exatamente como está (`zeragensDoUsuario`, `lancamento-360.html`). O mesmo vale para inspeção que não gera pontos. No sentido inverso, o `lancamento.html` bloqueia a OPF/plantão. |
| Lançar a inspeção no 360 depois — **colegas 360** | O fiscal não lê lançamentos, ocorrências (licenças médicas) nem escala dos colegas: o lançamento nasce com a pontuação nominal e a **revalidação do mês** (sessão de administrador) aplica as regras do dia. |

**Revalidação disparada pelo 360.** Todo salvamento/exclusão no 360 grava
`insp360_sequencia/rev` (`{ em, por }`). A importação automática
(`js/visa-auto-import.js`, Conferência/Parametrização abertas por administrador,
~10 min) compara com `app_config/import_state.insp360_rev`: CSVs sem mudança e 360
mudou → roda só `revalidarMesVISA` (mesmo lock, sem reimportar). A importação
completa também carimba a marca. No painel de execuções aparece como `revalida_360`.

**O 360 não depende dos CSVs.** Nenhuma validação do 360 lê `.csv`: o que fica
para depois é só o que o fiscal não tem permissão de ler (dados dos colegas), e
quem confere é a sessão de administrador. Por isso a marca do 360 é lida
**antes** dos SHAs dos CSVs no GitHub: se essa consulta falhar (token
ausente/expirado, rede) ou faltar o `inspecoes.csv`, a importação é pulada, mas
a revalidação do 360 roda mesmo assim (`_visaRevalidar360`). Antes de nov/2026
a falha no GitHub encerrava o ciclo e os lançamentos 360 dos colegas ficavam
com a pontuação nominal até o GitHub voltar. Teste:
`tests/visa-auto-import-360.test.js`.

**Casos próprios do 360 em `revalidarCruzadoMes`** (o caminho do CSV não muda):
- dia coberto por ocorrência aceita → lançamento 360 **não homologado é excluído**
  (o CSV nem o criaria); homologado é reaberto, como no CSV;
- conflito que deixou de existir → vistoria 360 não homologada **volta a pontuar**
  (`pontos_nominal`, `dispositivo_legal_nominal`, gravados no salvamento) — o CSV
  faz isso sozinho ao ser reimportado.

**Pontuação discricionária do gerente.** Na Conferência, o lançamento 360 tem
*Pts Homologados* livre, como os importados: o conflito só avisa. A revalidação age
sobre `pontos` (o calculado), nunca sobre `pontos_homologado`; homologado em
conflito é reaberto uma vez (com `pontos` zerado) e, se o gerente homologar de novo
com pontos, a decisão permanece.

O purge de órfãos da importação só toca em `visa_csv`, e
`db_deleteImportadosMes` só em ids `visa_`/`sim_` — o 360 não é reimportável.

## 4. Modelo de dados

**`insp360/{numero}`** — a inspeção. `numero` = `360-AAAA-NNNNN` (transação em
`insp360_sequencia/{ano}`, campo `ultimo`).

| Campo | Conteúdo |
|---|---|
| `codigo`, `razao`, `municipal` | regulado (municipal só quando a área precisou ser resolvida) |
| `data`, `mes`, `ano` | data da visita (ISO) |
| `documento`, `numero_documento`, `entregue` | documento lavrado |
| `modalidade` | `"TRANSIÇÃO 360"` |
| `cnae`, `cnaes_extras` | CNAEs informados |
| `fiscais` | `[{ nome, email, eh360 }]` na ordem informada |
| `editores` | e-mails dos fiscais-360 (quem pode alterar) |
| `chaves` | `["AAAA-MM|email", …]` — listagem por `array-contains`, sem índice composto |
| `lancamentos` | ids em `manuais` |
| `criado_por/em`, `alterado_por/em` | auditoria |

**`manuais/i360_{numero}_{cnae}_{email}`** — mesmos campos que a importação do
CVS grava (tipo, item, complexidade, pontos, `zerado_motivo`, `dispositivo_legal`,
`visa_cnae`, `cnae_origem`, `codigo`, `razao`, `visa_area`, `qtd_fiscais`,
`fiscais_participantes`…), com `origem: 'insp360'`, `controle` = nº 360,
`insp360_numero`, `insp360_editores`, `motivo_os: 'TRANSIÇÃO 360'`, `os_numero: ''`,
`prazo_os: null`, `fora_do_prazo: false`. **Não** tem `visa_controle`: na
Conferência cada lançamento 360 é decidido sozinho (grupo de um).

## 5. Regras do Firestore (VISA/firestore.rules — DEPLOY MANUAL)

- `is360()` = usuário ativo com `transicao360 == true`.
- `manuais`: o fiscal-360 lê, cria, atualiza e apaga lançamentos `insp360` em que
  consta em `insp360_editores`, só com status `enviado`/`pendente` e sem
  `pontos_homologado`. Homologar continua exclusivo da chefia.
- `insp360`: leitura por qualquer ativo (a listagem filtra por `chaves`); gravação
  pelo fiscal-360 que consta em `editores` (não pode se retirar da lista); admin
  altera/exclui.
- `insp360_sequencia`: escrita só por `is360()`.

Sem a publicação manual no Console ▸ Firestore ▸ Rules, o salvamento falha com
"permission denied".

## 6. Telas afetadas

- `lancamento-360.html` (nova) — formulário, cálculo ao vivo, "Minhas inspeções 360" com editar/excluir.
- `meus-lancamentos.html`, `dashboard.html` — selo **360** (somente leitura, link "Editar no 360").
- `conferencia.html` — selo **360** e alerta **CVS×360**.
- Menus do perfil Fiscal em todas as páginas.
- `VISA/admin.html` — checkbox "🔄 Participante da Transição 360" e selo na lista de usuários.

## 7. Diagnóstico (`diagnostico-360.html`)

Página de **Administrador**, fora do menu (acesso só pela URL, aceita
`?de=AAAA-MM-DD&ate=AAAA-MM-DD&c=360-AAAA-NNNNN`), **somente leitura**. Criada na
implantação da digitação (dez/2026) para conferir, sem a senha do fiscal, o que
cada inspeção 360 gravou. Lógica em `js/diagnostico-360.js`
(`diagnosticarInsp360`, puro e testado); a página só lê o Firestore e os dados do
VISA e chama o mesmo motor do 360 (`calcularInspecao360`, `montarDocLancamento360`).

Por inspeção: explicação de **por que** gerou N lançamentos (fiscais-360 × CNAEs,
informado INS + extras CAE digitados pelo fiscal — o mesmo padrão da importação do
CVS) e um checklist por regra:

| Código | Regra |
|---|---|
| INS-01…05 | regulado; data (≥ 03/11/2026, mês/ano, não futura em relação à gravação); documento no catálogo; nº do documento; entrega coerente com o tipo (+ marca 📭 nos lançamentos) |
| INS-06/07 | CNAEs na tabela de competência e **no cadastro de atividades do regulado** (`data/reg`, cadastro de hoje) |
| INS-08…11 | fiscais (sem repetição, autor na lista); participante 360 gravado × `usuarios.transicao360` de hoje; `editores`/`chaves`; modalidade |
| INS-12/13 | outra inspeção 360 do mesmo regulado e dia (mesmo documento e nº = dobro); mesma visita vinda do CVS (🚨 só se CVS e 360 estiverem homologados) |
| LAN-01/02 | lista `lancamentos` × `manuais` (faltando/órfão); quantidade pelo recálculo nominal |
| LAN-03 | campo a campo × `montarDocLancamento360` (campos que dependem da tabela de hoje — complexidade, pontos/dispositivo nominais, tipo, origem do CNAE — viram ⚠️) |
| LAN-04…06 | sem `visa_controle`/origem `insp360`; status (3º em diante `pendente` até autorizar, autorização vigente para a equipe); `pontos` ≤ `pontos_nominal`, redução só com `zerado_motivo` |
| LAN-07 | regras do dia com o **estado real de cada fiscal-360** (lançamentos do mês sem esta inspeção, escala, ocorrências aceitas) — diferença = a revalidação do mês ainda não aplicou |
| LAN-08/09 | `pontos_homologado` × status; mesmo fiscal + CNAE repetido |

Cada achado traz `colecao`, `doc_id`, `campo`, `gravado`, `esperado` e a correção
sugerida (`atualizar_campo`, `excluir_lancamento`, `regravar_inspecao`,
`revalidar_mes`, `revisar`). O resumo por fiscal separa **Enviados** de **⏳ aguardando
autorização**: o 3º fiscal em diante aparece com 0 enviados até o "🔔 Autorizar" da
Conferência, e a LAN-05 traz um ℹ️ com o nome dele e os pontos que dependem disso
(não é alerta: os pontos estão corretos). Exporta **Markdown** (leitura/colar no chat) e **JSON**
(`correcoes` = lista plana dos ⚠️/🚨 corrigíveis — entrada de um script de
correção futuro). Teste: `tests/diagnostico-360.test.js`.

## 8. Testes

`tests/insp360-calculo.test.js` — a mesma inspeção calculada pela importação do
CVS e pelo 360 sai igual campo a campo (média, baixa, dupla, trio, extras sob o
teto, alta ocupando o teto, área 80/150 m², não-VIS, não entregue antes e depois
do corte, RPA como Manifestação, coleta, CNAE sem competência); ícone 📭; regras do dia do fiscal logado; gravação/edição/travas/exclusão;
origens nas regras de não cumulatividade; duplicidade CVS×360; validação (catálogo, CNAE do cadastro) e duplicidade 360×360.
`tests/visa-auto-import-360.test.js` — revalidação do 360 com o GitHub indisponível, com CSVs sem mudança e com CSVs alterados.
`tests/visa-import-snapshot.test.js` continua garantindo que a importação não
mudou com a extração do motor.
`tests/diagnostico-360.test.js` — diagnóstico: inspeção gravada pelo 360 sai limpa; corrupções acusadas pela regra certa; relatórios.
