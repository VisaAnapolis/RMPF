# Lançamento manual do 360 — inspeção feita no 360 e lançada no RMPF

> Página `lancamento-360.html` · módulo `js/insp360.js` · motor de cálculo em
> `js/visa-import.js` · regras em `VISA/firestore.rules` (deploy manual).

## 1. Para que serve

O "360" é o sistema transacional que vai substituir o CVS (WCVS/Paradox). Até
ser possível importar o 360 por `.csv`, a inspeção feita no 360 é **lançada
manualmente** no RMPF (Lançamento manual do 360), com o cálculo da produção na hora.

- A página fica disponível a **todo fiscal** (menu "🔄 Lançamento manual do 360").
- Todos os fiscais estão habilitados a salvar. Tecnicamente, a habilitação é o
  campo `usuarios.transicao360 = true` no Admin de usuários do VISA
  (`admin.html` › Editar usuário), para o **Perfil RMPF** Fiscal, não o Grupo VISA.

## 2. Decisões de negócio

| Tema | Regra |
|---|---|
| Efeito do salvamento | Gera lançamentos de produção em `manuais` (origem `insp360`), que seguem para a Conferência como qualquer outro. |
| CVS × 360 | **Convivem.** Enquanto o CVS estiver em uso, a mesma inspeção pode chegar pelos dois caminhos; o gestor homologa um e recusa o outro. A Conferência marca o par com o selo amarelo **CVS×360** (mesmo fiscal + data + regulado + CNAE; recusado não conta). |
| Modalidade / OS | Um único tipo de OS: **"TRANSIÇÃO 360"**, gravado em `modalidade`/`motivo_os` mas **fora do formulário** (era igual para todas; nas telas aparece como o balão 🔄 360). No lugar, desde dez/2026, o campo **"Nº da OS" (opcional)**: o fiscal informa o número da ordem de serviço do 360, gravado em `os_numero` (inspeção e lançamentos) e exibido na coluna OS da Conferência, de Meus Lançamentos e da lista do próprio Lançamento 360. Sem prazo e sem "fora do prazo". A modalidade "PLANTÃO FISCAL" (que zera a vistoria) não existe no 360. |
| Duração da Inspeção | **Só para TERMO DE NOTIFICAÇÃO (decisão da gerência, 17/12/2026):** com qualquer outro documento o combo nem aparece e a inspeção gera um único lançamento (`duracaoPermitida360`, js/insp360.js; a validação recusa duração > 1 fora do TN). Antes, qualquer documento podia repetir — uma Análise de RPA (48 pts) de 5 dias daria 240 pts por fiscal. Inspeções de outro documento já gravadas com mais de 1 dia mantêm os dias extras até serem salvas de novo (os não travados somem). Combo **"Duração da Inspeção (execução prevista, em dias úteis)"** logo após o Nº da OS (dez/2026, v1.53.0): só fica liberado quando a OS está no formato **`OS-AAAA-00000`** (ex.: `OS-2026-00025`); escolhe-se de **1 a 5 dias úteis** ("1 dia útil" … "5 dias úteis", v1.59.2). Cada lançamento da inspeção (fiscal × CNAE) é registrado **uma vez em cada dia de inspeção** — mesmos pontos, cada um com o seu id. Escolhido o número, uma nota informa: *"Inspeção com execução prevista em X dias úteis, conforme procedimento específico"* e as datas dos dias de inspeção; ao salvar com mais de 1 dia útil, o fiscal **confirma** numa janela. Sem OS válida, a duração é sempre 1 (o combo volta a 1 e trava). Gravado em `duracao` (inspeção) e em `insp360_duracao`/`insp360_repeticao` (lançamentos). Na Conferência e em Meus Lançamentos, a coluna OS mostra o balão azul **🔁 N/X** (`duracao360Html`, js/utils.js) — *dia de inspeção N de X*, para não confundir com lançamento digitado em duplicidade; no calendário do Dashboard, o chip ganha 🔁N/X. **Vocabulário (v1.59.2):** "execução prevista em X dias úteis, conforme procedimento específico", "dia de inspeção N de X", "dias de inspeção subsequentes" e "1º dia de inspeção" — sem "repetição" e sem verbo no passado (os dias de inspeção costumam ser futuros na data do lançamento). Funções de texto: `duracaoDiasTxt`, `execucaoPrevista360Txt` e `descricaoLancamentoTxt` (js/utils.js). |
| Campos | Só os que entram no cálculo: regulado, data da visita, documento lavrado (TIPO), nº impresso, CNAE informado, CNAEs extras, fiscais. Demais colunas do `inspecoes.csv` (prazo, "necessita retorno", ação, meio…) ficam de fora por decisão do gestor: não entram na produção. |
| Tela dos CNAEs | Regulado com atividades no cadastro do CVS (`data/reg`): **"CNAE principal da inspeção"** é um combo só com essas atividades (código · descrição · tipo; com uma atividade só, já vem escolhida) e **"Outras atividades vistoriadas"** é uma lista vertical de marcar com as demais — nada entra no cálculo sem ser escolhido/marcado. Regulado sem atividade cadastrada (ou antes de escolher o regulado): digitação livre na tabela de competência (input + `datalist`, chips com ×). CNAE gravado fora do cadastro (edição antiga, troca de regulado) aparece sinalizado "fora do cadastro" para trocar/desmarcar. Antes (até dez/2026) eram chips de sugestão + input com `datalist`, que no Android abre como faixa horizontal com a tabela inteira — ilegível. |
| PDF do 360 (assinaturas) | Campo **opcional** "📄 PDF do documento (360)" no lugar do antigo link (que o app não consegue abrir: login e bloqueio de origem). O fiscal baixa o PDF no 360 e anexa; o app lê no navegador e confere as assinaturas — ver §2.1. O link do portal (`link_360`) **não é mais exibido** em tela nenhuma; com o PDF anexado (até o fechamento), o próprio documento/nº na Conferência e em Meus Lançamentos abre o PDF (📄, `documentoComLink360Html`). |
| Documento entregue | A pergunta **"Documento entregue?" saiu** do formulário (dez/2026). A entrega passa a ser a **assinatura do regulado no PDF**: sem PDF = não se sabe (nada de 📭, só ✍️ cinza); PDF com o quadro do responsável em branco ou ausente = **não entregue** (📭); "conferir" = não marca 📭. Os pontos não mudam (regra do corte de 01/12/2026, RN-CNF-010). |
| Editar × Salvar | Formulário parado (página aberta, depois de salvar, Limpar/Cancelar): Salvar desativado e Editar da lista ativo. Em uso (inspeção aberta pelo Editar ou nova sendo digitada): Salvar ativo, Editar desativado em todas as linhas e Excluir desativado na inspeção aberta; "Limpar" vira "Cancelar edição". |
| Documentos | Os do CVS, **sem Orientação Sanitária** (saiu do catálogo do WCVS em 19/10/2026) e **sem Prorrogação** (no WCVS só existe no Plantão Fiscal, com o nº do TI prorrogado; vale 0 ponto). Inspeção 360 antiga com um desses documentos, ao ser editada, pede outro documento da lista. O motor da importação continua reconhecendo os dois. |
| Coautores | Gera um lançamento por CNAE para **cada fiscal da lista que também é 360**. Os demais continuam recebendo pela importação do CVS. A redução de dupla/trio conta **todos** os nomes. |
| 3º fiscal em diante | Entra `pendente` (sem OS, não há autorização prévia a conferir); o administrador autoriza na Conferência, como no CVS. Na Conferência, "🔔 Autorizar" vale para **todos** os pendentes da inspeção (agrupados por `insp360_numero`) e a autorização é definitiva **para a equipe autorizada** (`terceiro_autorizado` + `terceiro_autorizado_equipe`): incluir, trocar ou retirar fiscal na regravação revoga e o 3º em diante volta a `pendente` (RN-CNF-008). Com **Duração da Inspeção** acima de 1, as repetições 2..5 do mesmo fiscal × CNAE **herdam** a autorização vigente da repetição 1 (mesmo documento de origem, mesma equipe): entram `enviado`, com `terceiro_autorizado_herdado_de` = id da repetição 1 — inclusive as que já estavam pendentes, na próxima gravação. **Liberação automática (dez/2026, v1.55.0):** com a flag da Parametrização *Inspeção com mais de dois fiscais — Liberação automática* (`app_config/terceiro_fiscal_auto`) ligada, o fiscal grava o 3º em diante como `enviado` com `terceiro_liberacao: 'automatica'` (sem `terceiro_autorizado`, que as rules reservam à chefia); se as rules recusarem, grava `pendente` e a sessão do Administrador libera em até ~10 min (`liberarPendentesTerceiroFiscal`, js/utils.js). Desligada a flag, regravar volta a `pendente`. |
| Correção | O fiscal-360 edita/exclui a inspeção **só até a decisão do gestor**. Depois que algum lançamento dela fica `aceito`/`homologado`/`fechado`/`recusado`, a inspeção inteira fica **só leitura**, como o lançamento manual: "Editar" avisa e não abre, e `salvarInspecao360` recusa a gravação (senão incluir CNAE ou fiscal criaria lançamento novo num documento já decidido). Para corrigir, o gestor devolve o documento à fila ("↩ Pendente" na Conferência). A exclusão também fica bloqueada. |
| Prazo de lançamento | O prazo do lançamento manual (`db_validateDeadlineReleaseDate`) não se aplica — como no CVS. Competência fechada bloqueia. |
| Datas | Data da visita a partir de **03/11/2026** (início do Lançamento manual do 360; outubro/2026 já fechado — `DATA_INICIO_360`, `js/insp360.js`) e não futura. |
| Validação ao salvar | Tudo o que a chefia confere é obrigatório (`validarInspecao360`, `js/insp360.js`): regulado, data, documento lavrado, **nº do documento em todo documento** (qualquer formato — a numeração do 360 não é a do talão do CVS; basta haver um nº), CNAE da tabela de competência (extras também) **e das atividades cadastradas do regulado** (`data/reg`, como o combo do CVS — regulado sem atividade cadastrada segue só a competência; falha na leitura do cadastro impede salvar), fiscais (com o logado, sem repetição). O Salvar fica ativo e lista as pendências, destacando os campos. |
| Duplicidade | A mesma inspeção não entra duas vezes: mesmo regulado + data + documento + nº do documento (nº sem espaços/caixa) já gravado no 360, por qualquer fiscal, é recusado ao salvar (`insp360Duplicada` + `db_getInsp360PorRegulado`, em `salvarInspecao360`), com o nº 360 existente na mensagem — corrige-se pelo "Editar". A própria inspeção em edição não conta. |
| Edição depois do envio | Cada regravação de lançamento existente grava `revisao_fiscal` + 1 e `alterado_fiscal_em/por`; a Conferência mostra **✏️ Alterado** e só grava a decisão se a revisão ainda for a exibida (RN-CNF-009). |
| Salvar grava o que está na tela | `salvar()` recalcula a partir do formulário atual antes de gravar (antes, o último campo alterado antes do clique podia se perder). |

### 2.1 PDF do 360 e assinaturas

O 360 gera o PDF no navegador (jsPDF), **sem assinatura digital**: as assinaturas
são imagens. Os fiscais assinam no papel e fotografam (o botão do 360 que tira o
fundo nem sempre é usado direito); o regulado assina no tablet, com dedo ou caneta.

Leitura (`js/pdf360-assinaturas.js`, pdf.js 3.11.174 do cdnjs, carregado só quando
o fiscal escolhe o arquivo):

1. **Texto**: nº (`TN-2026-00050`), CPF/CNPJ e data da inspeção do cabeçalho,
   comparados com o formulário; legendas "NOME — Matrícula N" + "Fiscal — data,
   hora" e "Nome" + "Responsável pelo Estabelecimento — data, hora".
2. **A legenda só localiza o quadro — não prova assinatura** (o 360 imprime nome,
   matrícula e carimbo assim que o fiscal entra no documento). O que vale é o
   **traço real** dentro do quadro: a página é desenhada em 3×, cada pixel é
   comparado com a média da vizinhança (sombra e fundo cinza mudam devagar, caneta
   não), retiram-se linhas retas longas (régua, borda da foto), pontos soltos e
   manchas cheias (fundo mal removido). Foto opaca é medida só por dentro.
3. Resultado por pessoa: ✅ **ok** (traço), ⚠️ **conferir** (traço fraco ou duvidoso
   — o gerente olha o PDF) ou ❌ **em branco**; fiscal da equipe que não aparece no
   PDF = **ausente**. Casamento com a equipe: matrícula do cadastro; sem ela, nome
   (sem acento, sem partículas; nome abreviado casa se o 1º nome bate e há ≥ 2
   nomes em comum).
4. **Nunca bloqueia, nunca zera, não muda pontos**: só tira o ✅.
5. **Assinatura digital (dez/2026)**: fiscais (principalmente pelo **gov.br**) e
   contribuinte podem baixar o PDF e assiná-lo digitalmente. Aí o quadro fica sem
   traço (e o 360 pode nem ter o nome) — a prova é o campo `/Sig` do PDF
   (`/ByteRange` + PKCS#7/CAdES; vários assinantes = revisões incrementais). O app
   confere no navegador (WebCrypto): **integridade** (hash dos trechos assinados =
   `messageDigest`), **assinatura** do titular (RSA, RSA-PSS ou ECDSA P-256/384/521)
   e **validade** do certificado na data. Valendo os três = ✅, **com qualquer
   certificado**. Falhou algum = ⚠️ conferir, com o motivo (PDF alterado depois de
   assinado nunca fica ✅).
   - A cadeia só **classifica**: `icp` (raiz em `RAIZES_ICP_BRASIL` — hoje a v5 —
     ou AC "ICP-Brasil"), `govbr` (raiz em `RAIZES_GOV_BR` ou AC "Governo Federal
     do Brasil") ou `outro`. Raiz fora das listas gera só um **aviso** na janela ✍️
     ("raiz não confirmada" / "autoridade não reconhecida") — atenção: certificado
     autoassinado com qualquer nome também passa, e o aviso é o sinal para o gerente.
   - Casamento: nome de fiscal do PDF → esse fiscal; nome de fiscal da **equipe do
     formulário** (mesmo que o 360 não o traga) → esse fiscal; qualquer outro
     (e-CPF, e-CNPJ, gov.br do responsável) → o contribuinte. Os certificados ficam
     em `assinaturas_360.certificados` e o casamento é refeito a cada recálculo.
   - O resumo guarda nome, CPF **mascarado** (CNPJ inteiro), AC, tipo, motivo e
     aviso. **Não consulta revogação (LCR/OCSP)** — para valor jurídico, validar
     em validar.iti.gov.br.
   - Para confirmar uma raiz (gov.br, ICP v10/v11…), acrescentar o SHA-256 do
     certificado raiz em `RAIZES_GOV_BR` / `RAIZES_ICP_BRASIL`.

Calibração com o PDF real (TN-2026-00050, só no ambiente de teste, sem commit): os
4 fiscais (um com foto de traço fraco e desfocado) e o regulado deram ✅; cópias com
quadro apagado, papel com sombra/grão/dobra, sobra de fundo e traço clareado deram
❌ ou ⚠️, nunca ✅.

Gravação: o resumo `assinaturas_360` (< 1 KB) vai na inspeção e em cada lançamento.
O PDF vai **compactado (gzip, ~0,9 MB em vez de 4,8 MB)** para o Storage em
`pdf360/AAAA-MM/{nº 360}.pdf.gz` (sem `CompressionStream` no navegador, vai o PDF
puro) e é **apagado no fechamento do mês** (`db_limparPdfs360`, quando todos os
lançamentos da inspeção estão `fechado`; falha não trava o fechamento e é refeita no
próximo). O resumo fica para sempre. Conta: 700 lançamentos/mês × 0,9 MB ≈ 0,6 GB
por mês, pico ≈ 0,8 GB.

Qualquer fiscal-360 da equipe (`editores`) anexa, troca ou retira o PDF, até a
decisão da chefia (mesma trava da inspeção).

**No Lançamento 360 o fiscal não vê nada sobre assinaturas nem conferência**
(dez/2026, v1.53.0): saíram os selos ✅/⚠️/❌ ao lado de cada fiscal, o resumo das
assinaturas e dos certificados digitais, os avisos 📭 de "não entregue" e a nota
"facilita à gerência na conferência". A tela só diz se o PDF foi lido, se está
anexado e permite retirá-lo. A leitura das assinaturas continua sendo feita e
gravada (`assinaturas_360`, `entregue`/📭): a chefia acompanha pelo modal ✍️.

Telas: na Conferência e em Meus Lançamentos **a linha não muda** — só um ícone ✍️
na coluna Status (lançamento 360 de documento entregue ao estabelecimento):
**verde** = todos os fiscais e o regulado assinaram e nº/CNPJ/data conferem;
**amarelo** = falta assinatura, há algo a conferir ou o PDF é de outro documento;
**cinza** = PDF não anexado. Clicar abre o detalhe (cada fiscal, regulado,
conferência dos dados) e "📄 Abrir PDF" (o app baixa e descompacta no navegador —
Chrome 80+, Safari 16.4+, Firefox 113+); depois do fechamento, "PDF apagado no
fechamento".

**Matrícula**: campo novo em `usuarios` (Admin ▸ editar usuário; só o Master grava
o cadastro de outros). É aprendida do PDF: quando um administrador abre a
Conferência, fiscal casado pelo nome e sem matrícula recebe a lida no PDF
(`matricula_origem: 'pdf360'`).

## 3. Cálculo — o mesmo motor da importação

`js/visa-import.js` expõe o motor que a importação do `inspecoes.csv` usa, e o
360 chama exatamente as mesmas funções:

- `montarCnaeMapVisa(texto)` — `cnae.csv` → mapa de competência/complexidade (com override do Decreto 49.723/2023).
- `montarAlvosInspecaoVisa({...})` — CNAEs-alvo: informado + extras de competência, área (alta de alimentação IA/AG: 8/16/48, flag da Parametrização), redução dupla/trio (12→9, 6→3), teto guloso de 48. Documento **não entregue** em vistoria: a partir de 01/12/2026 pontua como entregue (só o alerta 📭, RN-CNF-010); antes do corte, só o CNAE informado (extras desconsiderados).
- `regraDiaVistoriaVisa({...})` — zeragem por plantão manual/escala (item 9), relatório técnico de alta (item 13) e item 4 da alimentação. OPF deixou de zerar em dez/2026 (RN-NCU-010).

### 3.1 Não cumulatividade — igual ao CSV

As inspeções acumulam entre si. Plantão (item 9, inclusive pela escala da
gerência) e relatório técnico de alta (item 13) não acumulam com vistoria no
mesmo dia. Operação fiscal **acumula** com inspeção desde dez/2026 (RN-NCU-010). Vale nos dois sentidos, exatamente como para
o que vem do `inspecoes.csv`, porque as regras reconhecem a origem `insp360`
(`ehOrigemImportada`):

- `ehVistoriaQualquer` e `ehRelAltaImportada` incluem `insp360`;
- `ehPlantaoManual`, `ehOpfManual` e `ehAtividadeDiaInteiroManual` excluem `insp360`
  (uma "PRORROGAÇÃO" vira PLT com 0 pt e não é plantão manual).

| Sentido | Comportamento |
|---|---|
| Lançar plantão/OPF depois (`lancamento.html`, edição em `meus-lancamentos.html`) | Plantão bloqueado em dia com vistoria 360 que pontua; OPF bloqueada em dia com qualquer vistoria 360; serviço técnico (SRV) permitido — mesmas mensagens do CSV, citando "CVS, SIM ou Lançamento manual do 360". |
| Lançar a inspeção no 360 depois — **fiscal logado** | A página lê os próprios lançamentos, ocorrências aceitas e escala: vistoria zerada (com `zerado_motivo` e ℹ️) ou não lançada em dia de ocorrência. A zeragem do próprio fiscal **não bloqueia** (a inspeção aconteceu e precisa ficar registrada; os colegas pontuam): aparece como aviso azul no topo da prévia e, ao Salvar, um aviso azul (sem janela modal, mesmo padrão do Lançar Atividade) traz o botão **💾 Confirmar e salvar** — a ciência vale para o formulário exatamente como está (`zeragensDoUsuario`, `lancamento-360.html`). O mesmo vale para inspeção que não gera pontos. No sentido inverso, o `lancamento.html` bloqueia a OPF/plantão. |
| Lançar a inspeção no 360 depois — **colegas 360** | O fiscal não lê lançamentos, ocorrências (licenças médicas) nem escala dos colegas: o lançamento nasce com a pontuação nominal e a **revalidação do mês** (importação automática, logo depois de cada envio do WCVS) aplica as regras do dia. |

**Revalidação disparada pelo 360.** Todo salvamento/exclusão no 360 grava
`insp360_sequencia/rev` (`{ em, por }`). A importação automática
(`js/visa-auto-import.js`, no workflow `auto-import-visa.yml`, logo depois de
cada envio do WCVS — 8h25 a 18h25 de 2 em 2 horas nos dias úteis, e 1h25) compara com `app_config/import_state.insp360_rev`: CSVs sem mudança e 360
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
| `os_numero` | nº da OS informado pelo fiscal (opcional; `null` se vazio) — também em cada lançamento (`os_numero`, `""` se vazio) |
| `duracao` | Duração da Inspeção em dias, 1 a 5 (1 sem OS no formato `OS-AAAA-00000` ou fora do Termo de Notificação); cada lançamento se repete `duracao` vezes |
| `cnae`, `cnaes_extras` | CNAEs informados |
| `fiscais` | `[{ nome, email, eh360 }]` na ordem informada |
| `editores` | e-mails dos fiscais-360 (quem pode alterar) |
| `chaves` | `["AAAA-MM|email", …]` — listagem por `array-contains`, sem índice composto |
| `lancamentos` | ids em `manuais` |
| `assinaturas_360` | resumo da conferência do PDF (também em cada lançamento) |
| `pdf360_url`, `pdf360_path`, `pdf360_gzip`, `pdf360_bytes`, `pdf360_apagado_em` | PDF no Storage (também nos lançamentos); `null` + data depois do fechamento |
| `criado_por/em`, `alterado_por/em` | auditoria |

**`manuais/i360_{numero}_{cnae}_{email}`** — mesmos campos que a importação do
CVS grava (tipo, item, complexidade, pontos, `zerado_motivo`, `dispositivo_legal`,
`visa_cnae`, `cnae_origem`, `codigo`, `razao`, `visa_area`, `qtd_fiscais`,
`fiscais_participantes`…), com `origem: 'insp360'`, `controle` = nº 360,
`insp360_numero`, `insp360_editores`, `motivo_os: 'TRANSIÇÃO 360'`, `os_numero: ''`,
`prazo_os: null`, `fora_do_prazo: false`, `insp360_duracao` e `insp360_repeticao`
(1..duração = nº do dia de inspeção). Do 2º dia de inspeção em diante o id ganha o sufixo **`_rN`**
(`i360_{numero}_{cnae}_{email}_r2` … `_r5`) e a descrição termina com
"(dia de inspeção N de X)" — os gravados antes da v1.59.2 terminam com "(repetição N/X)" e
são **exibidos** no formato novo (`descricaoLancamentoTxt`; o banco não é alterado, e a
inspeção salva de novo grava o texto novo). Reduzir a duração exclui os dias de inspeção que
sobram. **Um dia de inspeção por dia útil:** o 1º tem a data do documento e cada um dos
seguintes cai no próximo dia útil (pula sábado, domingo, feriados nacionais e os de
`data/feriados.csv` — `insp360DataRepeticao`). `data`, `mes` e `ano` são os do dia de
inspeção (pode cair no mês seguinte; a inspeção ganha a `chave` de listagem dos dois meses)
e `insp360_data_documento` guarda a data do documento. As regras do dia (plantão, relatório
de alta, afastamento) valem para cada dia de inspeção na revalidação do mês. **Só o 1º dia
de inspeção é editado, excluído, aceito ou homologado:** os dias subsequentes mostram
"🔁 Segue o 1º dia" (`repeticaoSegueHtml`, `ehRepeticao360`, `idOriginal360` em
`js/utils.js`). A edição e a exclusão da inspeção já regravam ou apagam todos os dias de
inspeção, e a decisão da Conferência alcança o grupo inteiro do nº 360, com todos os dias
incluídos. O botão de decisão só aparece no 1º dia, e o modal aberto por um dia subsequente
passa para o 1º dia. **Não** tem `visa_controle`: na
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

- **Herança da autorização do 3º fiscal (Duração da Inspeção, dez/2026):** o
  fiscal-360 não cria lançamento com `terceiro_autorizado` (`lanc360SemAutorizacaoPropria`),
  exceto quando a marca é herdada (`lanc360AutorizacaoHerdada`). Nesse caso,
  `terceiro_autorizado_herdado_de` aponta para o lançamento da mesma inspeção e do mesmo
  fiscal que o gestor autorizou, com a mesma equipe. Sem essa regra publicada,
  regravar uma inspeção cujos dias de inspeção subsequentes do 3º fiscal precisam ser
  criados falha com *permission denied*. Para isso não travar o fiscal, a tela regrava com
  `herdarAutorizacao: false`, e esses dias de inspeção aguardam a chefia.

- **Liberação automática do 3º fiscal (dez/2026, v1.55.0):** com a flag ligada, o
  fiscal-360 cria/atualiza o 3º fiscal em diante com `status: 'enviado'` e o campo
  `terceiro_liberacao: 'automatica'` (nunca `terceiro_autorizado`). Se as rules
  publicadas restringirem o status do 3º fiscal ou os campos aceitos, a tela regrava
  como pendente (sem erro para o fiscal) e a varredura da sessão do Administrador
  (js/visa-auto-import.js) completa a liberação com `terceiro_autorizado: true`.

Sem a publicação manual no Console ▸ Firestore ▸ Rules, o salvamento falha com
"permission denied".

**Storage (VISA/storage.rules — DEPLOY MANUAL)**: `match /pdf360/{comp}/{fileName}`
— leitura/gravação por autenticado, até 10 MB, `application/gzip` ou
`application/pdf`. Cole o arquivo **do VISA** (o `storage.rules` do RMPF é só
referência e não tem as regras do VISA). Sem isso, o anexo falha e a inspeção fica
salva sem o PDF (aviso amarelo).

## 6. Telas afetadas

- `lancamento-360.html` (nova) — formulário, cálculo ao vivo, "Minhas inspeções 360" com editar/excluir.
- `meus-lancamentos.html`, `dashboard.html` — selo **360** (somente leitura, link "Editar no Lançamento 360").
- `conferencia.html` — alerta **CVS×360** e ícone **✍️** das assinaturas (também em `meus-lancamentos.html`). O selo **360** saiu da coluna Status (dez/2026): a coluna "Origem da demanda" já mostra "TRANSIÇÃO 360"; continua só em Ações, no lugar do Homologar/Editar.
- `fechamento.html` — apaga os PDFs do 360 do mês fechado.
- `admin.html` — campo **Matrícula** no cadastro do usuário.
- Menus do perfil Fiscal em todas as páginas.
- `VISA/admin.html` — checkbox de habilitação ao Lançamento manual do 360 (campo `transicao360`) e selo na lista de usuários.

## 7. Diagnóstico (`diagnostico-360.html`)

Página **exclusiva do desenvolvedor** (dez/2026, `requireDev` — não depende do
perfil), fora do menu (acesso só pela URL, aceita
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
| INS-08…11 | fiscais (sem repetição, autor na lista); fiscal habilitado gravado × `usuarios.transicao360` de hoje; `editores`/`chaves`; modalidade |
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
do corte, RPA como tipo próprio de 48 pts (homologado como Manifestação preservado), coleta, CNAE sem competência); ícone 📭; regras do dia do fiscal logado; gravação/edição/travas/exclusão;
origens nas regras de não cumulatividade; duplicidade CVS×360; validação (catálogo, CNAE do cadastro) e duplicidade 360×360;
Duração da Inspeção (só Termo de Notificação, formato da OS, repetições com ids `_rN`, edição reduzindo a duração, validação).
`tests/visa-auto-import-360.test.js` — revalidação do 360 com o GitHub indisponível, com CSVs sem mudança e com CSVs alterados.
`tests/visa-import-snapshot.test.js` continua garantindo que a importação não
mudou com a extração do motor.
`tests/pdf360-assinaturas.test.js` — leitor do PDF com dados fictícios: legendas/quadros, cabeçalho, traço de tablet × quadro vazio, foto desfocada × papel com sombra, mancha, traço claro (conferir), nº/CNPJ/data, nomes, resumo, o ícone ✍️ e as assinaturas digitais (cadeias de teste geradas no próprio teste: ICP RSA, gov.br ECDSA, outro RSA-PSS, várias assinaturas, fiscal pela equipe, PDF alterado, vencido).
`tests/diagnostico-360.test.js` — diagnóstico: inspeção gravada pelo 360 sai limpa; corrupções acusadas pela regra certa; relatórios.
