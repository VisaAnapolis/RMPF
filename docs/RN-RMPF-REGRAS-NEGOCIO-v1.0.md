# DOC — Regras de Negócio do RMPF
## Relatório Mensal de Produtividade Fiscal — app RMPF v1.42
### Regras de negócio recriadas a partir do código em produção · Versão 1.0 · Novembro/2026

---

## CONTROLE DO DOCUMENTO

| Atributo | Valor |
|----------|-------|
| Identificador | RN-RMPF-REGRAS-NEGOCIO-v1.0 |
| Base | Código do app RMPF **v1.42.0** (05/11/2026), `changelog.html`, testes de `tests/` |
| Substitui | `integracao-visa-rmpf.md`, `validacao-escala-plantao.md`, `firestore-indices.md`, `plano-melhoria-1-importacao-visa.md`, `mirror-sem-pat.md` (removidos; continuam no histórico do git) |
| Companheiros | `docs/README.md` (arquitetura e índice) · `docs/lancamento-360.md` (detalhe do Lançamento manual do 360) · VISA: `docs/DOC-WCVS-REGRAS-NEGOCIO-v2.0.md` |
| Base legal | **Decreto Municipal 49.723/2023, Anexo VII** (tabela de pontuação e não cumulatividade) · **LC 548/2023, art. 11** (afastamentos que mantêm a produtividade) · LC 377/2018 (complexidade das atividades, refletida no `cnae.csv` do VISA) |

### Como ler

Cada regra tem identificador `RN-<domínio>-NNN` e classificação:
**[C]** confirmada no código (arquivo/função citados); **[I]** inferida, a validar com a gerência.
Todas as regras deste documento são **[C]**, salvo indicação.

> **Escopo.** O RMPF calcula a produtividade mensal de cada fiscal. Os pontos
> vêm de três portas: **importação** do WCVS (inspeções do `inspecoes.csv`) e do
> SIM (auditorias de contribuintes), **Lançamento manual do 360** (inspeção feita
> no 360 e lançada no RMPF até a importação por .csv) e **lançamento manual** do fiscal. Tudo passa pela **Conferência**
> (homologação) e termina no **Fechamento** da competência.

---

## 1. PERFIS E ACESSO (RN-ACE)

**RN-ACE-001** Login Google (Firebase Auth) + cadastro ativo em `usuarios` (a mesma coleção do VISA). Sem cadastro ou com `ativo === false`, a sessão é encerrada. *Evidência: `js/guard.js`.*

**RN-ACE-002** Perfis (`perfil`): **Fiscal** (lança e acompanha a própria produção), **Administrador** (conferência, ocorrências, fechamento, parametrização) e **Administrativo** (só o painel, em visão de apresentação; sem Fechamento, Conferência, Ocorrências e Changelog). *Evidência: páginas (`perfil === 'Administrador'`…); changelog v1.3.0.*

**RN-ACE-003** Inatividade: **30 min** em computador marcado como compartilhado (sai também da conta Google); **8 h** nos demais aparelhos. *Evidência: `js/guard.js` (`IDLE_MS`).*

**RN-ACE-004** O salvamento no **Lançamento manual do 360** está liberado a todos os fiscais, pela habilitação `usuarios.transicao360` (feita no Admin do VISA). Sem ela a página só calcula. *Evidência: `lancamento-360.html`, `js/insp360.js`.*

**RN-ACE-005** **O que o fiscal pode gravar em `manuais`** (garantido no servidor pelas rules, não só pela tela): só o **próprio lançamento manual** — cria em rascunho/enviado (nunca com decisão do gestor, pontos homologados ou autorização de 3º fiscal); edita enquanto rascunho; "Corrigir e Reenviar" do recusado (volta a enviado); troca anexo só em rascunho/enviado; exclui em rascunho/enviado/recusado. **Importados (CVS/SIM) e ocorrências são somente leitura** para o fiscal (importar é só do Administrador). Lançamento manual do 360: só o fiscal-360 da inspeção, até a homologação. Homologar, recusar, autorizar e fechar são do Administrador. *Evidência: VISA `firestore.rules` (bloco `manuais`, **deploy manual**); teste no emulador em VISA `scripts/rules-test/`.*

---

## 2. TABELA DE PONTUAÇÃO (RN-PTS)

**RN-PTS-001** Tipos de atividade e itens (Anexo VII). "Só importação" = não pode ser lançado à mão. *Evidência: `js/utils.js` (`TIPOS_ATIVIDADE`, `TABELA_PONTUACAO`, `_ITEM_PONTUACAO_TO_DECRETO`).*

| Tipo | Item interno → Anexo VII | Pontos | Entrada |
|---|---|---|---|
| VIS — Vistoria ou atendimento a denúncia | 1 / 2 / 3 → itens 1 / 2 / 3 | Alta 48 · Média 12 · Baixa 6 | só importação / 360 |
| ARQ — Análise de projeto arquitetônico | 4 / 5 → itens 7 / 8 | Alta 24 · Média 12 | só importação |
| PLT — Plantão fiscal | 6 → item 9 | 48 | manual |
| COL — Coleta de amostra | 7 → item 10 | 12 | só importação |
| MAN — Manifestação do fiscal autuante | 8 → item 11 | 12 | só importação |
| CUR — Curso, palestra, evento | 9 → item 12 | 24 | manual |
| REL — Relatório técnico de inspeção | 10 / 11 / 12 → itens 13 / 14 / 15 | Alta 48 · Média 12 · Baixa 6 | só importação |
| RLH — Relatório técnico harmonizado (SNVS) | 13 → item 16 | 48 | só importação |
| SRV — Serviços técnicos requisitados pela chefia | 14 → item 17 | 48 | manual |
| OPF — Operação fiscal extraordinária | 15 → item 18 | 48 | manual |
| CER — Certidão | 16 → item 19 | 2 | só importação |
| RPA — Análise de RPA (Registro de Produto Alimentício) | 17 → item 17 (decisão da gerência, 16/12/2026) | 48 por fiscal | só importação / 360 |

**RN-PTS-002** **Complexidade** = a do `cnae.csv` do VISA (fonte única, lido a cada importação), **salvo as exceções do Decreto (item C)**: média para 4639-7/02, 3831-9/01, 3831-9/99, 3832-7/00, 3839-4/99 (C.1); baixa para 8630-5/03 (C.2). O lançamento reclassificado mostra ⚖️ "origem → atual". CNAE **informado** que não consta no `cnae.csv` pontua como **média** (padrão, 12 pts); CNAE **extra** sem competência no `cnae.csv` é ignorado com aviso. *Evidência: `js/utils.js` (`EXCECOES_COMPLEXIDADE_DECRETO`), `js/visa-import.js` (`montarCnaeMapVisa`).*

**RN-PTS-003** **Alta de alimentação por área** (equipes IA/AG): ≤ 100 m² → 8 pts (item 6); > 100 e < 400 → 16 (item 5); ≥ 400 ou sem área → 48 (item 4). A área sai de CODIGO → `regulados.csv` (inscrição) → `taxa.csv` (observação "Área"). Liga/desliga em Parametrização (`app_config/visa_area_alimentacao`, ligado por padrão). *Evidência: `js/visa-import.js` (`pontosPorAreaVisa`, `parseTaxaArea`).*

**RN-PTS-004** **Redução por dupla/trio (item E.2)**: em vistoria com **2 ou mais fiscais**, média cai de 12 para **9** e baixa de 6 para **3**, para cada fiscal. Alta (inclusive 8/16/48 por área) **não** reduz. *Evidência: `js/visa-import.js` (`pontosReduzidosDuplaVisa`).*

**RN-PTS-005** **CNAEs da vistoria e teto de 48**: entram o CNAE informado e os CNAEs extras marcados pelo fiscal no WCVS (`inspecoes_cnae.csv`). Cada CNAE vira um lançamento; seleciona-se por **maior pontuação primeiro** (empate: o informado), somando enquanto **≤ 48**; o que não cabe não é lançado. A redução E.2 e a área são aplicadas antes do teto. Os demais tipos geram **um único lançamento**, pelo CNAE informado e pelos pontos do tipo — sem extras, sem área e sem redução E.2. **Documento não entregue** (coluna `Entrega` falsa no CVS; "Documento entregue? Não" no 360): visita **a partir de 01/12/2026** (`DATA_CORTE_NAO_ENTREGUE`; início da competência de dezembro — novembro, já fechado, segue a regra antiga, inclusive em lançamento retroativo) pontua **como entregue** — a falta de entrega só gera o alerta 📭 (RN-CNF-010); visita **anterior** ao corte segue a regra antiga (vistoria com um único lançamento pelo CNAE informado). *Evidência: `js/visa-import.js` (`montarAlvosInspecaoVisa`, `extrasCortadosNaoEntregue`).*

**RN-PTS-006** Tipo do documento do WCVS → tipo RMPF: Manifestação do Fiscal Autuante/Atuante → MAN; Termo de Coleta → COL; Relatório Técnico → REL (por complexidade); Análise de PAS → ARQ; **Análise de RPA → RPA, tipo próprio (48 pts fixos por fiscal, sem complexidade, CNAEs extras nem redução por dupla; dispositivo: item 17 do Anexo VII), na importação e no Lançamento manual do 360, para visitas a partir de 01/12/2026** — antes do corte cai em VIS. Até 16/12/2026 a RPA era pontuada como MAN (12 pts): na reimportação os **não homologados** passam a RPA 48; os já homologados (e os devolvidos) como MAN são preservados — a troca de regra não reabre nem gera alerta de "alterado no CVS" (`visaDiffSemReclassRpa`); Relatório Harmonizado → RLH; Certidão → CER; **Prorrogação → PLT com 0 pt**; qualquer outro → VIS. *Evidência: `js/visa-import.js` (`resolverTipoVisa`).*

**RN-PTS-007** Inspeção cuja origem da demanda é **"PLANTÃO FISCAL"** entra com **0 pt** (já contemplada no plantão, item 9). *Evidência: `js/visa-import.js`.*

**RN-PTS-008** **CNAE 9999-9/99** (enquadramento de alta complexidade indicado pelo fiscal) pontua como alta, mas mostra **alerta azul** para a gerência conferir o enquadramento. Exibição controlada em Parametrização (`app_config/cnae_alta_alerta`). *Evidência: `js/utils.js` (`cnaeAltaIndicada`).*

**RN-PTS-009** **Fiscais de 30 h**: fator **40/30** sobre a pontuação por atividade, aplicado na homologação (pré-preenche "Pts Homologados"). **Quem é de 30 h vem do cadastro**: `usuarios.turno` = `mat30` ou `vesp30` (campo "Turno" da Administração do VISA) — desde dez/2026 não há mais lista de e-mails no código (o repositório é público); mudar o Turno de alguém muda o fator dele. Liga/desliga em Parametrização (`app_config/fiscais_30h`, **desligado por padrão**), que também relaciona os fiscais de 30 h. Com a regra ativa, `db_getFiscais30hConfig` carrega o cadastro; se a leitura falhar, a Conferência mostra aviso fixo em vez de pré-preencher calada sem o fator. **Não** se aplica ao rateio de ocorrências. *Evidência: `js/utils.js` (`definirFiscais30h`, `pontosComFator30h`), `js/firestore.js` (`db_getFiscais30h`, `db_getFiscais30hConfig`), `tests/fiscais-30h.test.js`.*

**RN-PTS-010** Todo lançamento grava o **dispositivo legal** que embasa — ou, quando zerado, o item que **rejeita** — a pontuação. *Evidência: `js/utils.js` (`dispositivoLegal`).*

---

## 3. NÃO CUMULATIVIDADE NO MESMO DIA (RN-NCU)

Regras **por fiscal**. "Inspeção" = origem `visa_csv`, `sim_csv` ou `insp360`.

**RN-NCU-001** **Plantão × vistoria (item 9)**: Plantão Fiscal manual na data **zera** as vistorias do dia; o mesmo vale se o fiscal está **escalado pela gerência** para plantão na data (escala do VISA), mesmo sem plantão lançado. *Evidência: `js/visa-import.js` (`regraDiaVistoriaVisa`), `js/sim-import.js`.*

**RN-NCU-002** ~~**Operação fiscal × vistoria (item 18)**: OPF manual na data zera as vistorias do dia.~~ **Revogada em dez/2026 (v1.54.0) — ver RN-NCU-010.**

**RN-NCU-003** **Relatório técnico de alta × vistoria (item 13)**: o REL de alta mantém os pontos e a vistoria do dia é zerada. *Evidência: idem (`relAltaDatas`).*

**RN-NCU-004** **Atividades de dia inteiro entre si**: PLT (48 pts) não convive com OPF nem com SRV no mesmo dia, e nenhuma das três se repete na data — a segunda é **bloqueada** (no lançamento, na edição e na correção de data) e, se já homologadas, **reabertas** na revalidação. **Exceção (v1.43.0): OPF + SRV no mesmo dia é permitido, em qualquer ordem** — o Anexo VII não veda o item 17 com o item 18 (o item 18 só é não cumulativo com vistoria). Vale só entre lançamentos **manuais**. *Evidência: `js/visa-import.js` (`TIPOS_DIA_INTEIRO_MANUAL`, `PARES_DIA_INTEIRO_CUMULATIVOS`, `conflitamDiaInteiro`), `lancamento.html`, `meus-lancamentos.html`.*

**RN-NCU-009** **Correção pontual de nov/2026 (transição 360)**: as Operações fiscais lançadas no mesmo dia de inspeção do próprio fiscal podem ser convertidas em **Serviços técnicos** (mesmos 48 pontos) pela página `corrige-opf-srv.html` (desde dez/2026, só o usuário desenvolvedor), quando a competência está aberta e não há outro Serviço técnico ou Plantão no dia. Vale também para as **já homologadas** (e para as que a revalidação reabriu por esse conflito): o SRV fica homologado com 48 pontos (× fator 30h, quando a regra está ativa) e a inspeção do dia homologada com 0 pela OPF recebe a pontuação devida, já homologada — 360 pelo `pontos_nominal` e SIM (48) na hora; CVS é marcada (`restaurar_pontos_opf_srv`) e a importação seguinte grava os pontos do CNAE homologados, sem reabrir, só se a única diferença da origem for a pontuação e nada mais zerar a vistoria (senão a marca cai e segue o fluxo normal). Relatório técnico de alta no dia impede o restauro (item 13). Os alertas desses lançamentos (`zerado_motivo`, `reaberto_*` de incompatibilidade) são limpos. Grava `controle_anterior`, `convertido_de: 'OPF'`, `convertido_em/por` e `restaurado_*`; **nenhuma observação** é gravada (a das primeiras conversões é retirada); o fiscal não é notificado. Depois roda a revalidação do mês. *Evidência: `js/corrige-opf-srv.js`, `js/visa-import.js` (`_restauraOpfSrv`); teste em `tests/corrige-opf-srv.test.js`.*

**RN-NCU-005** Bloqueios na entrada manual: Plantão em data com inspeção **que pontua**. Inspeção zerada não bloqueia plantão. (O bloqueio de OPF em data com inspeção saiu em dez/2026 — RN-NCU-010.) *Evidência: `lancamento.html`, `meus-lancamentos.html`.*

**RN-NCU-006** Toda zeragem grava `zerado_motivo`, exibido em ℹ️ clicável ao fiscal e ao administrador, com explicação em linguagem simples. *Evidência: `js/utils.js` (`zeradoWarningHtml`).*

**RN-NCU-008** **Base legal sob demanda e tom das mensagens**: a citação legal (Decreto 49.723/2023, LC 548/2023) não aparece solta nas telas — fica no link discreto **"ver base legal"**, fechado por padrão, dentro das janelas de detalhe (pontuação zerada, nova conferência, "detalhes" do lançamento homologado e da ocorrência), para fiscal e gestor. O `dispositivo_legal` continua gravado igual (vai ao PDF do fechamento). Textos gravados antigos (`zerado_motivo`, `reaberto_motivo`, `motivo_pendencia`) são suavizados **na exibição** — sem citação, sem MAIÚSCULAS de ênfase, "WCVS" como "CVS" —, sem regravar o banco. Bloqueio de regra é aviso (`info`/`warn`), nunca erro (`danger`, só para falha técnica); para o fiscal, "recusado" aparece como **Devolvido**. *Evidência: `js/utils.js` (`semCitacaoLegal`, `baseLegalLinkHtml`, `detalhesLancamentoHtml`, `motivoPendenciaFiscal`).*

**RN-NCU-010** **Operação fiscal × inspeção acumulam (dez/2026, v1.54.0 — decisão da gerência)**: OPF manual e inspeção no mesmo dia **somam as duas**, nos dois sentidos — a OPF não zera a vistoria (importação do CVS, do SIM e Lançamento 360, revalidação do mês e checagem na homologação) e a inspeção não impede lançar OPF. Vistoria 360 ainda não homologada que tinha sido zerada pela OPF volta a pontuar na revalidação; a do CVS/SIM, na próxima importação. Homologada com 0 pela OPF não muda sozinha (decisão já tomada pelo gestor). Continua valendo: plantão/escala (RN-NCU-001), relatório técnico de alta (RN-NCU-003) e plantão × OPF entre lançamentos de dia inteiro. **Flag (v1.55.0):** Parametrização › *Operação Fiscal e Inspeção no Mesmo Dia* (`app_config/opf_vistoria_acumula`, padrão **ativo**). Desligada, volta a RN-NCU-002 (item 18) e o bloqueio de OPF em dia de vistoria, em todos os pontos acima; homologados não mudam sozinhos. *Evidência: `js/visa-import.js` (`opfAcumulaVistoria`, `carregarRegraOpfVistoria`, `regraDiaVistoriaVisa`, `motivoNaoCumulatividadeVistoria`, `revalidarCruzadoMes`), `js/sim-import.js`, `lancamento.html`, `lancamento-360.html`.*

**RN-NCU-007** Lançamento já homologado **não é zerado** em silêncio: a conferência revalida e, havendo conflito, o administrador decide; conflito entre manual e importado depois da homologação **reabre os dois**. *Evidência: `js/visa-import.js` (`revalidarCruzadoMes`), `conferencia.html`.*

---

## 4. ESCALA DE PLANTÃO DO VISA (RN-ESC)

**RN-ESC-001** Plantão Fiscal manual só é aceito se o fiscal está na **escala do dia** (`plantao/AAAA-MM`, casamento por nome normalizado). *Evidência: `js/plantao-escala.js`, `lancamento.html`.*

**RN-ESC-002** **Fail-open**: mês sem escala publicada ou falha de leitura **não bloqueia** nem zera nada. *Evidência: `js/plantao-escala.js`.*

**RN-ESC-003** Na homologação, conflito com a escala **avisa** o administrador, que decide caso a caso (não bloqueia). *Evidência: `conferencia.html`.*

---

## 5. IMPORTAÇÃO DO WCVS (RN-IMP)

**RN-IMP-001** Fonte: CSVs do repositório **privado** `garrado/VISA`, lidos pela API do GitHub com o token salvo em `app_config/github_token`: `inspecoes.csv`, `inspecoes_cnae.csv`, `inspecoes_fiscais.csv`, `cnae.csv`, `regulados.csv`, `taxa.csv`, `requerimento.csv`, `oficio.csv`, `denuncia.csv`, `tramitacao.csv`, `feriados.csv`. *Evidência: `js/firestore.js` (`fetchGitHubCSV`), `js/visa-import.js`.*

**RN-IMP-002** **Automática, logo depois de cada envio do WCVS** (desde a v1.59.0): o workflow `.github/workflows/auto-import-visa.yml` roda às **8h25, 10h25, 12h25, 14h25, 16h25 e 18h25 (seg–sex) e à 1h25 (todos os dias)** e executa o mesmo código do app no Node com a conta de serviço. Os horários seguem os envios completos do WCVS a `garrado/VISA` (`data/exportador_config.ini`: 8h, 10h, 12h, 14h, 16h, 18h e 1h), que terminam até ~:10; :25 dá folga e bate com o "Próximo upload ~hh25" do dashboard. Só reimporta quando algum CSV mudou (SHA de cada arquivo, `app_config/import_state`); as mudanças da sincronização "leve" de 30 em 30 min entram no envio completo seguinte. Protegida por **lock distribuído** com *heartbeat*. Cada rodada grava `app_config/import_state.visa_verificacao` (hora e desfecho) e as importações registram `origem` (`github-actions` ou `navegador`, a manual) em `runs[]`; o dashboard mostra, numa linha só, a data em que o RMPF ficou em dia com o CVS (a partir desses dados; sem registro, a do `data/cvs_sync.txt`) e a previsão da próxima atualização (desde a v1.76.2). **Não roda mais no navegador** do administrador (até a v1.58.0 rodava com a Conferência/Parametrização abertas). Importação manual e **simulação** (só leitura, relatório de divergências) ficam em Parametrização. *Evidência: `js/visa-auto-import.js`, `.github/scripts/auto-import-visa.js`.*

**RN-IMP-003** Período mínimo: **abril/2026**. Só a **competência aberta**; competência fechada é intocável. *Evidência: `js/visa-import.js` (`VISA_IMPORT_INICIO_*`, `visaMesAberto`).*

**RN-IMP-004** **Um lançamento por fiscal e por CNAE**: id `visa_{CONTROLE}_{CNAE}_{email}`. O nome do fiscal do CSV casa com `usuarios` por nome normalizado (sem acento, maiúsculas, espaços colapsados). *Evidência: `js/firestore.js` (`db_visaDocId`), `js/visa-import.js` (`normNomeVisa`).*

**RN-IMP-005** **Lançamentos importados são somente leitura para o fiscal** (selo CVS): não edita, não exclui, não muda status. *Evidência: `meus-lancamentos.html`.*

**RN-IMP-006** **Reimportação** (o WCVS é a fonte da verdade da competência aberta):
- não existe → cria como `enviado`;
- não homologado e não recusado → **sobrescreve** com o dado atual;
- **recusado** → **nunca** é sobrescrito; se a origem mudou depois da recusa, grava só a marca `recusa_alterado_diff` (ícone **vermelho**), avisa fiscal e administradores por push e e-mail, e a marca some se a alteração for desfeita;
- **homologado** → comparado nos **13 campos de identidade/pontuação** (data, tipo, item, complexidade, CNAE, pontos, área, nº de fiscais, documento, regulado, origem da demanda, nº da OS, origem do CNAE); igual → intacto; diferente → **volta à conferência** com selo **Reaberto** (🔄) e push agregado ao fiscal;
- campos **informativos** (nº impresso do documento, lista de participantes) acompanham sempre a origem, sem reabrir nada.
*Evidência: `js/visa-import.js` (`VISA_CAMPOS_ORIGEM`, `visaDiffOrigem`, `VISA_CAMPOS_INFORMATIVOS`).*

**RN-IMP-007** **Sumiu do CSV** (órfão): não homologado → excluído; homologado → **zerado e visível**, aguardando o administrador, com o motivo certo: *inspeção alterada/excluída na origem*, *fiscal removido da inspeção* (reincluir no WCVS devolve a pontuação) ou *CNAE reclassificado* — neste caso a homologação **migra** para o lançamento do CNAE atual (🔁) e a linha antiga sai. *Evidência: `js/visa-import.js` (`_motivoFiscalRemovido`, `_motivoCnaeMigrado`).*

**RN-IMP-008** **Fonte incompleta**: se `cnae.csv`, `inspecoes_cnae.csv` ou `inspecoes_fiscais.csv` falharem, a rodada importa mas **não reabre nem zera** homologados e não troca a lista de participantes. *Evidência: `js/visa-import.js` (`fontesIncompletas`, `fiscaisIncompletos`).*

**RN-IMP-009** **Mais de dois fiscais exige autorização prévia**: o 3º fiscal e seguintes só entram como `enviado` se a OS é requerimento com `prioridade = true` ou ofício com `terceiro = true`; senão entram **pendentes** até o administrador autorizar. *Evidência: `js/visa-import.js` (`isTerceiroFiscalAutorizado`).*

**RN-IMP-010** **Dia coberto por ocorrência aceita** → a inspeção não é importada para aquele fiscal. *Evidência: `js/visa-import.js`, `js/sim-import.js`.*

**RN-IMP-011** **Prazo da OS × data da visita**: grava `prazo_os` e `fora_do_prazo`. Requerimento, ofício e denúncia usam o `Prazo` do CSV; protocolo = encaminhamento ao fiscal + 15 dias úteis. Prazo em fim de semana/feriado **prorroga** para o próximo dia útil (art. 224, §1º, CPC, por analogia). O alerta ⚠️ é **informativo** (não muda pontos) e some após o fechamento. *Evidência: `js/utils.js` (`prazoEfetivo`, `cumpridoForaDoPrazo`).*

**RN-IMP-012** Descrição gerada: `Vistoria VISA — OS {nº} — CNAE {código} — {descrição}`; controle `VISA-{CONTROLE}`. *Evidência: `js/visa-import.js`.*

---

## 6. IMPORTAÇÃO DO SIM — AUDITORIAS (RN-SIM)

> **Aposentada na v1.59.0** (10/12/2026): a importação das auditorias do SIM deixou de existir (sem automática e sem botão manual; `js/sim-import.js` e `js/sim-auto-import.js` removidos). Os lançamentos `sim_csv` já gravados permanecem como histórico: continuam exibidos (somente leitura), não são apagados pelo botão "Apagar Lançamentos Importados" da Parametrização (que, desde a v1.59.1, só apaga os do VISA) e contam normalmente na apuração dos meses fechados. Desde a v1.59.1 o RMPF também não tem mais nenhuma leitura de `ordens_servico` nem trava `sim_import_locks`. As regras abaixo ficam como registro histórico.

**RN-SIM-001** Fonte: coleção `ordens_servico` (Firestore), OS com `statusOs` "Concluída" e `dataCumprimento` no mês; fiscal pelo `fiscalEmail` da OS (só perfil Fiscal). *Evidência: `js/sim-import.js`.*

**RN-SIM-002** Toda auditoria é **vistoria de alta complexidade (48 pts)**. *Evidência: `js/sim-import.js`.*

**RN-SIM-003** Mesmas regras de não cumulatividade, ocorrência, competência fechada, recusa definitiva (comparando `data`, `pontos`, `item_pontuacao`, `prazo_os`) e órfãos da importação do WCVS; fora do prazo = `dataCumprimento` > `prazo` prorrogado. *Evidência: `js/sim-import.js` (`SIM_CAMPOS_ORIGEM`).*

**RN-SIM-004** Automática (sessão de Administrador, ~1 hora; 10 min até a v1.57.0), com detecção de mudança por *watermark* de 1 leitura (maior `updatedAt`). *Evidência: `js/sim-auto-import.js`.*

---

## 7. LANÇAMENTO 360 (RN-360) — detalhe em `docs/lancamento-360.md`

**RN-360-001** Inspeção feita no 360 e lançada manualmente no RMPF (até a importação por .csv), com **o mesmo motor de cálculo** da importação. Grava `insp360/360-AAAA-NNNNN` e um lançamento por CNAE para cada fiscal da equipe marcado como 360 (origem `insp360`). *Evidência: `js/insp360.js`, `js/visa-import.js`.*

**RN-360-002** Modalidade fixa **TRANSIÇÃO 360** (gravada, fora do formulário), **nº da OS opcional** informado pelo fiscal (`os_numero`, exibido na coluna OS) e sem prazo; data da visita **a partir de 03/11/2026** e não futura; tudo o que a chefia confere é obrigatório, inclusive o **nº do documento**. *Evidência: `js/insp360.js` (`DATA_INICIO_360`, `validarInspecao360`).*

**RN-360-003** CVS e 360 **convivem**: a mesma inspeção pelos dois caminhos recebe o alerta **CVS×360** na Conferência e o gestor homologa um e recusa o outro. *Evidência: `js/utils.js` (`idsDuplicidade360`).*

**RN-360-005** **Vistoria 360 em dia que já tem plantão, operação fiscal ou relatório técnico de alta do próprio fiscal**: não é bloqueada (a inspeção existe e os colegas pontuam), mas sai com 0 ponto para ele; a prévia mostra o aviso e o Salvar exibe um aviso azul (sem janela modal) com o botão "Confirmar e salvar". *Evidência: `lancamento-360.html` (`zeragensDoUsuario`); teste em `tests/insp360-calculo.test.js`.*

**RN-360-004** O fiscal edita/exclui **até a decisão do gestor** (cada regravação conta como revisão do fiscal — `revisao_fiscal`, selo ✏️ na Conferência, RN-CNF-009); decidido algum lançamento da inspeção (homologado, recusado ou fechado), a inspeção inteira fica **só leitura**, como o lançamento manual — para corrigir, o gestor a devolve à fila ("↩ Pendente"). O prazo do lançamento manual não se aplica; 3º fiscal em diante entra pendente. *Evidência: `js/insp360.js`.*

**RN-360-006** **Barreiras contra lixo e dupla contagem** (nov/2026, alinhadas à RN do WCVS): (a) **documentos** do 360 sem **Orientação Sanitária** (saiu do catálogo do CVS em 19/10/2026) e sem **Prorrogação** (no CVS só existe no Plantão Fiscal, com o nº do TI prorrogado, e vale 0 ponto); (b) **CNAE informado e extras só das atividades cadastradas do regulado** (`data/reg`, como o combo Atividade do CVS) — regulado sem atividade cadastrada (regulado especial) segue só a tabela de competência, e se a leitura do cadastro falhar o 360 não salva; (c) **mesma inspeção não é lançada duas vezes**: mesmo regulado + data + documento + nº do documento já gravado no 360 (por qualquer fiscal) é recusado — corrige-se pelo "Editar". *Evidência: `js/insp360.js` (`DOCUMENTOS_360`, `validarInspecao360`, `insp360Duplicada`, `salvarInspecao360`), `js/firestore.js` (`getInsp360PorRegulado`); testes em `tests/insp360-calculo.test.js`.*

---

## 8. LANÇAMENTO MANUAL (RN-MAN)

**RN-MAN-001** O fiscal lança só os tipos **PLT, CUR, SRV e OPF**; os demais são exclusivos da importação. *Evidência: `lancamento.html` (`somenteCsv`).*

**RN-MAN-002** **Prazo de lançamento**: a data da atividade não pode ter mais de **N dias** em relação a hoje (padrão **7** só quando o parâmetro não existe; configurável — inclusive **0**, só o próprio dia — e desligável em Parametrização, `app_config/fiscal_deadline`). Na **edição** o prazo só é reconferido se a **data da atividade mudar**. *Evidência: `js/firestore.js` (`db_validateDeadlineReleaseDate`), `lancamento.html`.*

**RN-MAN-003** Bloqueado em **competência fechada** — inclusive quando um mês posterior já foi fechado. *Evidência: `lancamento.html`.*

**RN-MAN-004** Bloqueado em **dia coberto por ocorrência aceita**, sem exceção de pontos (o antigo teto de 24 pts/dia foi abolido). *Evidência: `lancamento.html`; changelog v1.14.4.*

**RN-MAN-005** Pode ser salvo como **rascunho** ou **enviado**; anexo opcional (PDF ou imagem). Recusado volta ao fiscal para **corrigir e reenviar**. *Evidência: `lancamento.html`, `meus-lancamentos.html`.*

**RN-MAN-005a** **Anexo conferido na escolha e foto reduzida antes do envio.** Assim que o fiscal escolhe o arquivo, a tela confere o tipo (PDF, JPEG, PNG, WebP, GIF; HEIC/HEIF só se o navegador conseguir convertê-lo) e o tamanho — arquivo recusado limpa o campo e mostra o motivo; antes, a recusa só aparecia depois de o lançamento estar salvo. Foto (JPEG/PNG/WebP/HEIC) é regravada em **JPEG, lado maior ≤ 2000 px, qualidade 0,80**, e só substitui o original se ficar **ao menos 10% menor** (HEIC é sempre convertido). **PDF escaneado** (desde dez/2026; nenhuma das 3 primeiras páginas com texto), **não assinado** e com **≥ 250 KB por página** é regravado no navegador (`js/pdf-escaneado.js`: cada página em JPEG, lado maior ≤ 1600 px, qualidade 0,70, mesmo tamanho de página; o resultado precisa ter o mesmo número de páginas) e só substitui o original se ficar ao menos 10% menor; a tela explica ao fiscal o que é PDF escaneado (foto do papel), avisa que a compactação pode perder qualidade e recomenda sempre o **PDF gerado** (salvo pelo sistema, Word ou navegador). Medição de 09/12/2026 com PDFs reais: 14 MB/2 pág. → 0,31 MB; 17 MB/3 pág. → 0,48 MB, legíveis. **PDF com texto, PDF assinado digitalmente** (`/ByteRange`, `/Type /Sig` ou campo de assinatura) **e GIF seguem intactos** — mexer no PDF assinado invalidaria a assinatura. Sem pdf.js/jsPDF (CDN fora do ar), o PDF segue original e só os limites valem (medição de 09/12/2026 nos 900 anexos do Storage: imagens −85%, 247,6 → 37,9 MB). Limites, sempre **estritamente menores** e aplicados ao arquivo **já preparado**: **PDF com texto ou assinado 5 MB** (até dez/2026, 10 MB), **PDF escaneado 2 MB** (depois de compactado; sem compactação possível, vale para o original), **imagem 2 MB** (reduzidas, as 170 imagens medidas ficaram abaixo de 0,6 MB — o limite só pesa se a redução falhar ou num GIF grande; com o original acima de 2 MB, a cópia entra mesmo com ganho < 10%). Nos tipos **OPF, SRV e CUR** (menor peso; ~97% do volume de anexos em nov/2026), **qualquer anexo vai até 2 MB** (`erroLimiteTipo`), conferido na escolha e de novo ao salvar (o tipo pode mudar depois). Todos esses limites são **só da tela**: as Storage rules seguem em 10 MB porque o caminho `anexos/` é compartilhado com os anexos de OS do VISA (`aud-os.html`). Na **troca de anexo** (edição), o anterior só é apagado **depois** que o novo subiu e o lançamento passou a apontar para ele — falha no envio mantém o anexo antigo. O tamanho original da foto fica no `customMetadata.original_bytes` do arquivo no Storage (não em `manuais`, cujas rules limitam os campos de anexo). *Evidência: `js/anexo-preparo.js`, `js/firestore.js` (`uploadAnexoManual`, opção `substituir`), `lancamento.html`, `meus-lancamentos.html`; testes em `tests/anexo-preparo.test.js`.* As imagens anexadas **antes** da v1.56.0 são recompactadas uma única vez pela página `recompacta-anexos.html` (só o desenvolvedor), com a mesma regra; lá o **original é apagado** depois de cada troca (decisão de 09/12/2026).

**RN-MAN-005b** **Excluir lançamento apaga o arquivo do anexo** (desde dez/2026). Toda exclusão de lançamento manual (`deleteManual`: "Excluir/Retirar" em Meus Lançamentos, importação do SIM, férias automáticas; `deleteLancamentosDia`) apaga também o arquivo em `anexos/` — **só se nenhum outro lançamento** citar o mesmo `anexo_path` (a recompactação e a migração de e-mail podem deixar dois lançamentos no mesmo arquivo). É *best effort*: falha no Storage não desfaz a exclusão (páginas sem o SDK de Storage o carregam na hora). Antes a exclusão deixava sempre o arquivo órfão — 09/12/2026: a pasta `anexos/` media ~130 MB a mais que a soma dos cards; os órfãos antigos são conferidos e apagados pelo workflow manual **Conciliar anexos do Storage** do VISA (`conciliar-anexos.yml`). *Evidência: `js/firestore.js` (`apagarAnexosSemUso`), `tests/exclusao-anexo.test.js`.*

**RN-MAN-006** **Edição até a decisão do gestor** (mesmo modelo da importação do CSV e do Lançamento manual do 360: até a decisão, vale o último dado). O fiscal altera o próprio lançamento manual em **rascunho**, **enviado** (aguardando homologação) e **recusado** ("Corrigir e Reenviar") pelo **mesmo formulário** do lançamento novo (`lancamento.html?editar=ID`), com **todas** as validações refeitas a cada salvamento (competência fechada — a nova e a original —, plantão × vistoria, plantão fora da escala, OPF × vistoria, dia inteiro, ocorrência aceita, prazo se a data mudou), excluindo o próprio lançamento das checagens do dia. Tipo/item podem mudar (o controle é regerado se o tipo mudar). Anexo pode ser trocado até a decisão. Fora do rascunho, cada edição grava `revisao_fiscal` + 1, `alterado_fiscal_em/por`, e o gestor vê o selo **✏️ Alterado** na Conferência. Homologado/fechado: só leitura — o gestor devolve à fila ("↩ Pendente"). *Evidência: `lancamento.html` (`carregarEdicao`, `motivoNaoEditavel`), `meus-lancamentos.html`, `js/utils.js` (`alteradoFiscalHtml`), `VISA/firestore.rules`.*

---

## 9. OCORRÊNCIAS — AFASTAMENTOS (RN-OCR)

**RN-OCR-001** Tipos = hipóteses do **art. 11 da LC 548/2023**: casamento (II), luto (III), júri (IV), licença para tratamento da própria saúde (V), doença em pessoa da família (VI), gestante (VII), paternidade (VIII), adoção (IX), cargo em comissão (X). **Férias (I)** e **licença-prêmio anterior à LC 548** não são digitadas: vêm da escala de férias do VISA. *Evidência: `js/utils.js` (`TIPOS_OCORRENCIA`).*

**RN-OCR-002** O fiscal registra (status `pendente`) e pode excluir a própria ocorrência enquanto não decidida; o **Administrador aceita ou recusa**. Licenças de saúde (V e VI) só são aceitas após **perícia médica comprovada no Resoluto** (aviso na tela). *Evidência: `ocorrencias.html`.*

**RN-OCR-003** Aceite gera um lançamento por **dia útil** com **1000 ÷ dias úteis do mês** (2 casas), com a memória do cálculo na descrição; **sem fator 30 h**. Fins de semana e feriados do período não recebem lançamento. *Evidência: `js/utils.js` (`taxaDiariaOcorrencia`), `js/firestore.js` (`aceitarOcorrencia`).*

**RN-OCR-004** O aceite é bloqueado se houver **qualquer** lançamento em algum dia do período; ocorrências não podem ter datas sobrepostas. *Evidência: `ocorrencias.html`; changelog v1.14.5.*

**RN-OCR-007** **Sem pontos em dobro nem sobra** (v1.77.4): o deferimento é recusado, sem gravar nada, se algum dia do período já tiver pontos de **outra** ocorrência (registro repetido); deferir de novo a mesma ocorrência não recria os pontos, só completa dias úteis que faltem (deferimento interrompido). **Indeferir** uma ocorrência já deferida **exclui os lançamentos** que ela gerou, após confirmação e na mesma gravação; se houver pontos em competência fechada para o fiscal, é recusado até a reabertura. *Evidência: `js/firestore.js` (`aceitarOcorrencia`, `indeferirOcorrencia`), `ocorrencias.html`; teste em `tests/ocorrencia-decisao.test.js`.*

**RN-OCR-005** **Sincronização de férias** (sessão de Administrador, *watermark* `ferias/escala.updatedAt` + lock): cria, **aceita automaticamente** e remove as ocorrências `ferias_visa` da competência aberta; se o dia já tem lançamento, a ocorrência fica pendente e é reportada. Nunca altera lançamentos manuais. *Evidência: `js/ferias-auto-sync.js`.*

**RN-OCR-006** Dia útil: exclui sábado, domingo, feriados nacionais fixos, móveis (Carnaval seg/ter, Sexta-feira Santa, Corpus Christi, pela Páscoa) e municipais (`data/feriados.csv`). *Evidência: `js/utils.js` (`ehDiaUtil`).*

---

## 10. CONFERÊNCIA / HOMOLOGAÇÃO (RN-CNF)

**RN-CNF-001** Ciclo de status: `rascunho` → `enviado` → (`pendente` se falta autorização de fiscal) → **`aceito`** ou **`recusado`** → `fechado` (no fechamento). `homologado` é o status dos lançamentos de ocorrência. *Evidência: `js/utils.js` (`badge`), `conferencia.html`.*

**RN-CNF-002** **A homologação é do documento**: aceitar, recusar ou devolver alcança todos os lançamentos do mesmo `visa_controle` (todos os fiscais e CNAEs). O modal mostra antes o alcance (quem recebe quanto). Não se aceita um CNAE e recusa outro do mesmo documento. No **Lançamento manual do 360** o documento é a inspeção (`insp360_numero`: todos os fiscais-360 e CNAEs). Lançamentos sem controle (manual, SIM) são grupo de um. *Evidência: `conferencia.html`, `js/firestore.js` (`db_getManuaisPorVisaControle`, `db_getManuaisPorInsp360`).*

**RN-CNF-003** **Replicação proporcional**: o administrador decide quanto do valor padrão homologa; a mesma proporção vale para cada participante sobre a base dele (respeita fator 30 h e zeragens). *Evidência: `js/utils.js` (`pontosHomologadosReplicados`).*

**RN-CNF-004** Ficam **fora** da decisão do documento: competência fechada de um participante, fiscal **removido** da inspeção (campo de pontos travado em zero) e quem não tem lançamento (ocorrência, sem cadastro) — tudo listado como ressalva. *Evidência: `conferencia.html` (v1.39.1–v1.39.4).*

**RN-CNF-005** Aceitar documento com 3º fiscal pendente **autoriza** e homologa todos juntos (confirmação explícita). *Evidência: `conferencia.html`.*

**RN-CNF-009** **Decisão sobre a versão que o gestor viu**: aceitar, recusar, autorizar e devolver gravam em **transação** (`db_decidirManuais`), conferindo que cada lançamento do documento ainda tem o **status** e a **`revisao_fiscal`** exibidos. Se o fiscal (ou a importação) alterou algo depois que a tela carregou, **nada é gravado** e a Conferência pede para recarregar. *Evidência: `js/firestore.js` (`decidirManuais`), `conferencia.html` (`homologar`); teste em `tests/visa-import-snapshot.test.js`.*

**RN-CNF-008** **A autorização do 3º fiscal em diante é definitiva para a equipe autorizada**: "🔔 Autorizar" (ou homologar o documento com pendentes) grava `terceiro_autorizado = true` (+ `_em`, `_por`) em cada lançamento autorizado — todos os pendentes do mesmo documento (3º, 4º, 5º… e cada CNAE) de uma vez — `visa_controle` no CVS, `insp360_numero` no 360. A reimportação do CSV e a regravação do 360 respeitam a marca e **não voltam o lançamento a `pendente`**, mesmo sem OS/Ofício autorizado nos CSVs. Lançamento já homologado e depois reaberto conta como autorizado. **A autorização vale para a equipe** (`terceiro_autorizado_equipe` = nomes normalizados e ordenados): fiscal **incluído, trocado ou retirado** — no WCVS ou no 360 — **revoga** a autorização e o 3º fiscal em diante volta a `pendente` ("Equipe da inspeção alterada depois da autorização do gestor"), até nova autorização. Só a ordem dos nomes, CNAE, documento ou nº **não** revogam. Autorização anterior a esta regra (sem a chave) usa como referência a equipe anterior do próprio lançamento. Com `inspecoes_fiscais.csv` indisponível na rodada (RN-IMP-008), nada é revogado. O fiscal-360 não consegue gravar a marca por conta própria (rules). *Evidência: `conferencia.html` (`homologar`), `js/utils.js` (`equipeChave`, `autorizacaoTerceiroVigente`), `js/visa-import.js`, `js/insp360.js` (`salvarInspecao360`); testes em `tests/visa-import-snapshot.test.js` e `tests/insp360-calculo.test.js`.*

**RN-CNF-010** **Documento não entregue (📭)**: em vistoria (TI, TN, AI, AIP) e coleta de amostra (`documentoExigeEntrega`: VIS e COL) com documento não entregue ao estabelecimento, o lançamento grava `doc_nao_entregue = true` (CVS: coluna `Entrega`; 360: resposta "Não") e exibe o ícone **📭** com modal explicativo na **Conferência** (texto para a chefia: "confira antes de homologar"), em **Meus Lançamentos** e no **calendário do dashboard** do fiscal (texto para o fiscal: "se foi entregue, corrija no CVS/360"). É só sinalização: não pontua, não reabre homologação (campo informativo da importação, `VISA_CAMPOS_INFORMATIVOS`). Lançamentos 360 anteriores à marca são preenchidos pela Conferência a partir de `insp360.entregue` (`db_sincronizarDocNaoEntregue360`). Nos demais documentos o 360 desativa a pergunta ("Não se aplica"). *Evidência: `js/utils.js` (`docNaoEntregueHtml`), `js/insp360.js` (`insp360ExigeEntrega`).*

**RN-CNF-011** **Homologar todos**: com lançamentos `enviado` do fiscal carregado, o Administrador vê o botão vermelho "✓ Homologar todos (N)". Ao acioná-lo, uma mensagem de confirmação pergunta se todos os lançamentos em aberto do fiscal foram conferidos; só confirmada a homologação é executada. Cada documento é **aceito** com a pontuação requerida (`pontosComFator30h`; Plantão Fiscal = 0) e a decisão alcança o documento inteiro (RN-CNF-002/003), mas só os lançamentos `enviado` — decisões já tomadas não são sobrescritas. **Ficam de fora**, para o modal individual: repetição 360 (segue o original), reaberto pelo WCVS 🔄, fora do documento (órfão / fiscal removido), documento com 3º fiscal `pendente` de autorização, plantão manual fora da escala e vistoria com conflito de não cumulatividade. Gravação em uma transação por documento (RN-CNF-009); o resultado lista o que foi aceito e o que ficou de fora, com o motivo. Sem push ao fiscal (primeiro aceite, como no modal). *Evidência: `conferencia.html` (`homologarTodos`, `analisarLoteHomologacao`), `js/utils.js` (`motivoForaDoLoteHomologacao`); teste em `tests/homologar-todos.test.js`.*

**RN-CNF-012** **Homologar todos os fiscais**: na barra de filtros da Conferência, o Administrador vê o botão "✓ Homologar todos os fiscais", que vale para a competência selecionada. Ao acioná-lo, uma mensagem de confirmação pergunta se todos os lançamentos em aberto de todos os fiscais foram conferidos; confirmada, cada fiscal do seletor é carregado e processado **exatamente** como na RN-CNF-011 (mesma análise `analisarLoteHomologacao`, mesmo patch `_homPatchDecisao`, uma transação por documento — RN-CNF-009). O que já foi aceito como co-signatário de um documento anterior não está mais `enviado` e não é decidido de novo. Fiscal cuja carga falha não é processado e é listado como erro (a lista do fiscal anterior nunca é reaproveitada). O resultado consolida documentos e lançamentos homologados e lista o que ficou para conferência individual, com o nome do fiscal. Ao final, volta ao fiscal que estava aberto. *Evidência: `conferencia.html` (`homologarTodosGeral`).*

**RN-CNF-006** **Rever** decisão: "↩ Pendente" devolve à fila (zera homologado, apaga motivo, avisa o fiscal); "Aceitar" só grava se os pontos mudarem (notifica "Lançamento Sobrescrito"). *Evidência: `conferencia.html` (v1.33.0).*

**RN-CNF-007** **A recusa é definitiva**: só o gestor a reverte, pelo "Rever". O motivo da recusa aparece ao fiscal (banner e modal), que recebe push e e-mail; a recusa vai também ao WCVS por `data/rmpf_recusas.csv` (VISA). *Evidência: `conferencia.html`, `js/notifications.js`; `VISA/.github/scripts/exportar-recusas-rmpf.js`.*

---

**RN-CNF-014** **Dados da consulta** (v1.77.2): na Conferência, trocar o fiscal, o mês ou o ano limpa a tela (pontuação, lançamentos e avisos) até clicar em "Consultar"; consulta em andamento que perdeu a vez é descartada. Durante a homologação geral (RN-CNF-012), fiscal, mês e ano ficam travados (v1.77.3). *Evidência: `conferencia.html` (`limparConferencia`).*

**RN-CNF-013** **Registro das ações gerenciais**: cada ação de gestão grava uma linha em `rmpf_logs_acoes` com quem fez (sessão logada), quando, a ação, o fiscal, a competência, a referência e o detalhe — homologar, devolver, devolver à fila e autorizar o 3º fiscal (uma linha por **documento**, RN-CNF-002; a liberação automática é marcada como tal), deferir/indeferir ocorrência (RN-OCR), fechar e reabrir competência (RN-APU; a reabertura guarda quem tinha fechado, já que o fechamento é apagado). A coleção é só de inclusão e **só o Master lê**, na Administração do VISA (aba Acessos RMPF); nada é exibido no RMPF. O registro é acessório: falha de gravação nunca desfaz nem trava a ação, e ações anteriores a dez/2026 não têm autor. *Evidência: `js/firestore.js` (`registrarAcaoGerencial`, `_acaoDaDecisao`, `decidirManuais`), `js/fechamento.js`, `ocorrencias.html`; teste em `tests/acao-log.test.js`; rules em `VISA/firestore.rules` (deploy manual).*

## 11. APURAÇÃO E FECHAMENTO (RN-APU)

**RN-APU-001** **Fórmula** (`js/calculo.js`):
- **PP** = soma dos pontos dos lançamentos `aceito`/`fechado`/`homologado` (usa `pontos_homologado` quando existe);
- **PN** = glosas informadas no fechamento;
- **PV** = máx(0, PP − PN), limitado a **1000** (teto);
- **Apuração (%)** = ⌈ mín( (PV − 250) × 0,2666 ; **200** ) ⌉, nunca negativa.

**RN-APU-005** **Pontos à espera — conta única** (`resumoPontosAguardando`, `js/calculo.js`), igual no Dashboard (fiscal e administrador), em Meus Lançamentos e na Conferência: **Pts Enviados** = soma de `pontos` dos `enviado` (aguardam homologação); **Aguardando Autorização** = soma dos `pendente` (3º fiscal em diante, aguardam o gestor) — os dois nunca se misturam e nenhum entra no PP. No Dashboard do administrador são as colunas "Pts Req." e "Pts Aut."; o rodapé do calendário do fiscal (que soma tudo, menos recusados) informa quanto dele aguarda autorização.

**RN-APU-002** **Fechamento** (Administrador, por fiscal ou em lote — os dois na página Fechamento desde dez/2026; o lote saiu de Parametrização): os aceitos/homologados viram `fechado`, o registro fica em `fechamentos` (com PN e observação; no lote, PN 0 e sem observação) e o PDF do relatório sai com o brasão do município. **Guarda de ordem**: só se fecha a **competência aberta do fiscal** (mês seguinte ao último fechamento dele; quem nunca fechou pode fechar qualquer mês) — fechar um mês posterior com o anterior aberto é bloqueado (no individual e no lote, que pula o fiscal e informa o motivo), porque travaria o anterior em silêncio (`isMesFechado`). **Pendências**: lançamentos `enviado`/`pendente` não bloqueiam, mas a tela e a confirmação informam quantos lançamentos/pontos ficarão fora do PP. *Evidência: `js/fechamento.js` (`fecharCompetenciaFiscal`, `fecharLote`), `fechamento.html`; teste em `tests/fechamento.test.js`.*

**RN-APU-007** **Ocorrência não analisada bloqueia o fechamento** (dez/2026): enquanto o fiscal tiver ocorrência `pendente` registrada na competência, ou com algum dia do período dentro dela, a competência dele não fecha — nem no individual (botão desabilitado) nem no lote (o fiscal fica de fora). A gerência precisa **deferir ou indeferir** antes. A situação é relida do banco no momento de fechar; se a leitura falhar, nada é fechado. O Painel do administrador avisa quais são, de todos os fiscais (inclusive as de outras competências abertas); a Conferência avisa só as do fiscal escolhido, na competência do seletor (v1.77.2) — ambos com link "Analisar". **Não contam como pendentes** (v1.77.1) as que só alcançam competências já fechadas para o fiscal nem as que já têm lançamento de ocorrência em todos os dias úteis do período (registro que ficou `pendente` apesar de o afastamento já ter sido deferido). *Evidência: `js/fechamento.js` (`fechCarregarOcorrenciasPendentes`, `fechOcorrenciasDoMes`, `fecharCompetenciaFiscal`, `fechAvisoOcorrenciasHtml`), `js/firestore.js` (`getOcorrenciasPendentes`); teste em `tests/fechamento.test.js`.*

**RN-APU-003** **Reabertura** só se nenhum mês **posterior** estiver fechado (do mais recente para o mais antigo) — vale também na reabertura em lote, que pula o fiscal e informa o motivo; os `fechado` voltam a `aceito` e o registro de `fechamentos` é removido. *Evidência: `js/fechamento.js` (`reabrirCompetenciaFiscal`, `reabrirLote`).*

**RN-APU-004** A **competência ativa** (geral, `app_config/competencia_aberta`) delimita importações automáticas (CVS, SIM), sincronização de férias e exportação de recusas e é o mês padrão das telas do administrador. É **recalculada após todo fechamento ou reabertura** (individual ou lote) como a **menor competência aberta entre os fiscais ativos que já têm algum fechamento** (fiscal inativo ou sem fechamento não segura o mês): fechar o **último fiscal ativo** avança para o mês seguinte e reabrir recua — **sem perguntar**, com aviso destacado ("🎉 … fechado para todos os fiscais ativos"). Não há pergunta porque recusar o avanço deixaria as importações gravando num mês já fechado, sem erro visível. **Autocorreção só para frente** (dez/2026): ao abrir Dashboard (administrador), Conferência, Fechamento ou Parametrização, se a competência gravada estiver atrás da calculada (mês que todos os ativos já fecharam), ela avança e o administrador é avisado; competência gravada à frente (ajuste manual) é respeitada. Caso que motivou: fechamentos de 30/11/2026 feitos um a um, antes do recálculo automático, deixaram Novembro ativo e Dezembro sem importação até o ajuste manual. O card "Competência Ativa" de Parametrização fica como **reserva** para correção manual: mostra a competência calculada e pede confirmação, explicando o efeito, quando se escolhe um mês diferente. *Evidência: `js/fechamento.js` (`fechCompetenciaGeral`, `fechSincronizarCompetenciaGeral`, `fechCorrigirCompetenciaGeral`, `fechAvisoCompetenciaGeral`), `dashboard.html`, `conferencia.html`, `fechamento.html`, `parametrizacao.html`; testes em `tests/fechamento.test.js`.*

**RN-APU-006** **Visão geral do fechamento** (`fechamento.html`, abre direto): para a competência escolhida, uma linha por fiscal com a **competência aberta do fiscal** (verde = a escolhida; vermelho = ficou para trás; toque abre o detalhe naquele mês), a **situação** (Fechada com data/autor, Aberta, Aguarda mês anterior, Travada por mês posterior fechado), os lançamentos **aguardando decisão** (enviados, autorização de 3º fiscal, recusados, rascunhos) e a apuração (gravada ou prévia com PN 0). O banner diz quantos faltam, quem está atrasado, quem tem pendências, se o mês ainda está em curso, e oferece "Fechar os N restantes" e "Reabrir para todos". Fiscais inativos aparecem no fim, marcados. Em tela pequena cada fiscal vira um cartão compacto. O detalhe (`?fiscal=…&mes=…&ano=…`) mostra a competência aberta do fiscal e desabilita o fechamento fora de ordem. Leituras: `usuarios` (fiscais) + 1 consulta `limit(1)` em `fechamentos` por fiscal + `manuais` e `fechamentos` do mês. *Evidência: `js/fechamento.js` (`fechMontarVisao`, `fechResumo`), `js/firestore.js` (`getUltimoFechamentoFiscal`), `fechamento.html`.*

---

## 12. NOTIFICAÇÕES (RN-NOT)

**RN-NOT-001** Push (FCM) e e-mail por **evento**: recusa, devolução à análise, sobrescrita, reabertura (agregada por fiscal) e alteração no WCVS depois da recusa. *Evidência: `js/notifications.js` (dispara `notify-fiscal.yml` e `notify-fiscal-email.yml`); repescagem manual de recusas sem aviso em `notify-recusas.yml` (`.github/scripts/notify_recusas.py`).*

**RN-NOT-002** Resumos semanal e mensal são **só por disparo manual** (Actions ou botão do admin). Os tokens do RMPF ficam em `rmpf_fcmTokens` (separados dos do VISA), no máximo 5 por usuário; token morto é podado. *Evidência: workflows `notify-*.yml`; changelog v1.31.0 e v1.37.0.*

---

## 13. PARÂMETROS (Parametrização → `app_config`)

| Documento | Efeito | Padrão |
|---|---|---|
| `competencia_aberta` | competência em trabalho | — |
| `fiscal_deadline` | prazo do lançamento manual (dias) | 7, ativo |
| `fiscais_30h` | fator 40/30 na homologação | desligado |
| `visa_area_alimentacao` | pontuação por área (alimentos alta) | ligado |
| `cnae_alta_alerta` | alerta azul do CNAE 9999-9/99 | ligado |
| `github_token` | leitura dos CSVs do VISA privado | — |
| `import_state` | SHA/watermarks das importações automáticas | — |
| `notif_config` | convite e lembrete de push | — |

---

## 14. PONTOS A VALIDAR COM A GERÊNCIA [I]

- A média `MEDIA_PRODUTIVIDADE_OCORRENCIA = 1000` é marcada no código como *placeholder* "até existir média real do fiscal": confirmar se o afastamento deve render o teto ou a média histórica.
- As listas de fiscais de 30 h e de contas com regra liberada vivem no código; avaliar levá-las ao cadastro.

---

*Documento recriado em 05/11/2026 a partir do código do RMPF v1.42.0.*
