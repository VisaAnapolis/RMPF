# Documentação do RMPF — índice e arquitetura

> Atualizado em 05/11/2026 (app RMPF v1.42.0). Ponto de partida da
> documentação técnica. Regras de negócio numeradas:
> **[RN-RMPF-REGRAS-NEGOCIO-v1.0.md](RN-RMPF-REGRAS-NEGOCIO-v1.0.md)**.

---

## 1. O que é o sistema

**RMPF — Relatório Mensal de Produtividade Fiscal** da Vigilância Sanitária de
Anápolis. Calcula, por fiscal e por mês, a pontuação de produtividade prevista
no **Decreto Municipal 49.723/2023 (Anexo VII)** e na **LC 548/2023**, desde a
digitação/importação da atividade até a homologação pela gerência e o
fechamento da competência.

- Site estático (HTML + JS, sem build) com PWA, servido no GitHub Pages.
- Dados no **Firestore** do projeto Firebase `visam-3a30b`, o mesmo do app
  **VISA** (coleção `usuarios` compartilhada).
- As **regras de segurança do Firestore** dos dois apps ficam em
  `VISA/firestore.rules` e são publicadas **à mão** no Console.

## 2. Publicação

```
garrado/RMPF (main) ──mirror.yml (git push --mirror, chave SSH)──► VisaAnapolis/RMPF
                                                                   └─ pages-corporativo.yml publica
                                                                      https://visaanapolis.github.io/RMPF/
```

O `pages-corporativo.yml` roda **no repositório corporativo** com o
`GITHUB_TOKEN` do próprio GitHub — não depende mais de PAT (o antigo
`MIRROR_PAT` expirou em ago/2026 e congelou o site; corrigido na v1.36.0).
Anexos (PDF/imagem) vão para o Firebase Storage; o CORS do bucket está em
`cors.json` (instrução no `README.md` da raiz).
O card de anexos da Parametrização compara os anexos do RMPF com uma **cota
de 500 MB** (`COTA_ANEXOS_RMPF`), não com os 5 GB do bucket — o VISA tem outra
cota de 500 MB para os anexos dele (decisão de 09/12/2026; detalhes no VISA,
`docs/anexos-visa-armazenamento.md`). A linha "Armazenamento total do projeto"
vem de `data/uso_storage.json`, medido 1×/dia pelo `sync-storage.yml` do VISA.

## 3. De onde vêm os pontos

| Porta de entrada | Origem (`manuais.origem`) | Quem dispara |
|---|---|---|
| Importação das inspeções do WCVS (CSVs de `garrado/VISA`, privado, via API do GitHub) | `visa_csv` | automática, sem ninguém logado: o workflow `auto-import-visa.yml` roda logo depois de cada envio do WCVS (8h25, 10h25, 12h25, 14h25, 16h25 e 18h25 nos dias úteis, e 1h25 todos os dias); só reimporta se os CSVs mudaram — `js/visa-auto-import.js`, `.github/scripts/auto-import-visa.js` |
| Importação das auditorias do SIM (`ordens_servico`) | `sim_csv` | **aposentada na v1.59.0**; sem sincronização nem leitura do Firestore. Os lançamentos antigos ficam como histórico (exibidos, somente leitura, e contam na apuração dos meses em que foram importados); o botão "Apagar Lançamentos Importados" não os apaga (v1.59.1) |
| Lançamento manual do 360 (inspeção feita no 360, lançada no RMPF) | `insp360` | fiscal habilitado (todos) — `lancamento-360.html` |
| Lançamento manual (PLT, CUR, SRV, OPF) | (sem origem) | fiscal — `lancamento.html` |
| Ocorrências aceitas (afastamentos) e férias sincronizadas | `ocorrencia` | Administrador / `js/ferias-auto-sync.js` |

O motor de pontuação de inspeção (`montarCnaeMapVisa`,
`montarAlvosInspecaoVisa`, `regraDiaVistoriaVisa`, em `js/visa-import.js`) é
**o mesmo** para a importação e para o 360.

## 4. Mapa das páginas

> **Vocabulário da tela (glossário, v1.61.0).** O banco guarda o valor técnico; a tela mostra sempre o rótulo único, gerado em `js/utils.js`:
> - **Situação do lançamento** (`rotuloSituacao`/`badge`): `enviado` → Aguardando homologação; `pendente` → Aguardando autorização; `aceito`/`homologado` → Homologado; `recusado` → Devolvido; `fechado` → Competência fechada; reaberto → Em nova conferência.
> - **Situação da ocorrência** (`rotuloSituacaoOcorrencia`): Em análise / Deferida / Indeferida.
> - **Tipo de atividade** (`rotuloTipoAtividade`), **competência** (`fmtCompetencia`: "dezembro/2026", "dez/2026") e **pontuação** (`formatPontos`: 45,45 · 1.000).
> - Quem decide é a **gerência** (o perfil de acesso continua "Administrador"); o local inspecionado é o **regulado**. O PDF do fechamento (documento juntado ao SEI) não segue estas trocas: fica como na v1.60.0.

| Página | Função | Perfil |
|---|---|---|
| `index.html` | Login | todos |
| `dashboard.html` | Painel: PP, PN, PV, apuração, pendências e avisos | todos (Administrativo: só apresentação) |
| `lancamento.html` | Lançar atividade manual | Fiscal |
| `lancamento-360.html` | Lançamento 360 + "Minhas inspeções 360" | Fiscal (salvar: `transicao360`) |
| `meus-lancamentos.html` | Lançamentos do fiscal, alertas, corrigir e reenviar | Fiscal |
| `ocorrencias.html` | Registrar / deferir ou indeferir afastamentos | Fiscal registra; gerência (perfil Administrador) decide |
| `conferencia.html` | Conferência e homologação de lançamentos, por documento | Administrador |
| `fechamento.html` | Visão geral de todos os fiscais (competência aberta de cada um, situação, pendências), fechamento/reabertura individual e em lote, relatório em PDF | Administrador |
| `admin.html` | Administração: usuários (perfil e situação só para consulta — cadastro no APP VISA), matrícula, versão do aplicativo, forma de acesso | Administrador |
| `parametrizacao.html` | Competência aberta (correção manual; resumo do fechamento com link), flags, importações em lote e simulação, custos de leitura; seção recolhida "Manutenção técnica" (credencial de integração/token do GitHub, índices, disparo de notificações, anexos, conversão de ocorrências, exclusão de lançamentos) | Administrador |
| `libera-terceiro-fiscal.html` | "Autorização em lote: equipes com mais de dois fiscais" — autoriza em lote os pendentes do 3º fiscal em diante (inspeção com mais de dois fiscais) de um mês — padrão o mês corrente; simula antes de gravar. Link no card da Parametrização | Administrador |
| `changelog.html` | Histórico de versões | Fiscal e Administrador |
| `corrige-plantao.html`, `corrige-certidoes.html` | Correções pontuais de jun/2026 (histórico, acesso só pela URL) | Só o desenvolvedor |
| `corrige-opf-srv.html` | Correção pontual de nov/2026 (início do Lançamento manual do 360): Operação fiscal no mesmo dia de inspeção → Serviços técnicos, se não houver outro SRV/plantão no dia (acesso só pela URL) | Só o desenvolvedor |
| `diagnostico-360.html` | Diagnóstico do Lançamento manual do 360 (implantação da digitação, dez/2026): confere todas as regras de cada inspeção 360 do período e exporta relatório Markdown + JSON para script de correção — **somente leitura**, acesso só pela URL (`?de=AAAA-MM-DD&ate=…&c=360-…`) | Só o desenvolvedor |
| `analise-anexos.html` | Análise **só leitura** dos anexos dos lançamentos (dez/2026): PDF × foto, faixas de tamanho, por competência (clique filtra), fiscal e tipo de atividade, maiores arquivos, prováveis repetidos (mesmo arquivo em vários lançamentos; reenvio com mesmo nome e tamanho) e miniaturas de amostra — fotos com dimensões ("não reduzida" se lado > 2000 px) e 1ª página dos PDFs (pdf.js) com nº de páginas, tamanho por página e "escaneado" × "com texto". Botão opcional **"Classificar os PDFs desta seleção"**: lê todos os PDFs (3 primeiras páginas) e monta a tabela escaneado × com texto × assinado por tipo de atividade, com o volume comprimível. Lê só o Firestore; baixa do Storage só a amostra (ou, ao classificar, os PDFs da seleção). Lógica em `js/analise-anexos.js` (acesso só pela URL) | Só o desenvolvedor |
| `recompacta-anexos.html` | Recompactação **única** (dez/2026) dos anexos já enviados — escopo escolhido na tela: **fotos** (mesma redução dos anexos novos: JPEG ≤ 2000 px, q 0,80) e/ou **PDFs escaneados** (sem texto, não assinados, ≥ 250 KB/pág.; mesma compressão do envio, `js/pdf-escaneado.js`), só com ganho ≥ 10%; PDF com texto, assinado e GIF fora. Simula sem gravar; ao executar, envia a cópia `…_reduzida.jpg` / `…_reduzido.pdf`, reponta todos os lançamentos do arquivo e **apaga o original** (irreversível). Lógica em `js/recompacta-anexos.js` (acesso só pela URL) | Só o desenvolvedor |
| `simula-ferias.html`, `migra-email.html`, `seed-produtividade.html` | Utilitários de manutenção/teste | Só o desenvolvedor |

Desde dez/2026 as páginas fora do menu abrem **só para o usuário
desenvolvedor**: o critério é a conta do mantenedor (`rmpfEhDesenvolvedor`,
`js/utils.js`), não o perfil — nem Administrador nem `master:true` abrem. As que
usam o `guard.js` chamam `requireDev` no lugar de `requireAuth`; `migra-email` e
`seed-produtividade` (login próprio) fazem a mesma checagem. Mesmo critério do
`protectPageDev` do VISA.

## 5. Coleções do Firestore usadas

| Coleção | Conteúdo |
|---|---|
| `usuarios` | cadastro compartilhado com o VISA (perfil, ativo, `rmpf_fcmTokens`, `transicao360`…) |
| `manuais` | **todos** os lançamentos (manuais, importados, 360, ocorrências) |
| `ocorrencias` | afastamentos do fiscal |
| `fechamentos` | um registro por fiscal × competência fechada (PN, observação) |
| `insp360`, `insp360_sequencia` | Lançamento manual do 360 e sua numeração/marca de revisão |
| `app_config` | parâmetros (ver RN, seção 13) |
| `visa_import_locks`, `ferias_sync_locks` | travas das rotinas automáticas |
| `plantao`, `ferias` (leitura) | escalas mantidas no VISA |
| `cnae_complexidade` | **inerte** (substituída pelo `cnae.csv`); não é lida nem apagada |

**Índices compostos** (`firestore.indexes.json`, criados pelo workflow
`deploy-firestore-indexes.yml`, botão em Parametrização):
`manuais` (fiscal_email, mes, ano, status) · (fiscal_email, mes, ano) · (mes, ano) · (fiscal_email, status);
`ocorrencias` (fiscal_email, mes, ano) · (mes, ano);
`fechamentos` (fiscal_email, ano ↓, mes ↓) · (mes, ano).

## 6. Automação (GitHub Actions)

| Workflow | Disparo |
|---|---|
| `mirror.yml` / `pages-corporativo.yml` | todo push em `main` |
| `notify-fiscal.yml`, `notify-fiscal-email.yml` | `repository_dispatch` enviado pelo app a cada evento (recusa, devolução, reabertura, alteração após recusa) |
| `notify-recusas.yml` | manual: repescagem de recusas que ficaram sem aviso (`dry_run` por padrão) |
| `notify-weekly*.yml`, `notify-monthly*.yml` | **manuais** (o agendamento foi retirado na v1.31.0) |
| `notify-teste-push.yml` | teste de push por e-mail (manual ou botão da Parametrização) |
| `deploy-firestore-indexes.yml` | manual / botão |
| `backfill-ocorrencia-pontos.yml`, `backfill-visa-fields.yml` | manuais, com `dry_run` |

## 7. Testes

`npm test` (`node --test tests/*.test.js`):
- `visa-import-snapshot.test.js` — a importação com snapshot produz o mesmo banco e relatório que a versão anterior (homologado alterado, recusado, órfão, fiscal removido, CNAE reclassificado, plantão, mês fechado);
- `insp360-calculo.test.js` — motor de cálculo do 360;
- `ferias-auto-sync.test.js` — sincronização de férias;
- `fechamento.test.js` — fechamento mensal: competência aberta por fiscal, guarda de ordem, lote e competência geral.

## 8. Índice dos documentos de `docs/`

- [RN-RMPF-REGRAS-NEGOCIO-v1.0.md](RN-RMPF-REGRAS-NEGOCIO-v1.0.md) — regras de negócio numeradas (documento central).
- [lancamento-360.md](lancamento-360.md) — Lançamento manual do 360: decisões, cálculo, modelo de dados e regras do Firestore.
- `Manual_do_App_de_Produtividade.pdf` — manual do usuário em PDF (imagens; não foi revisado nesta atualização).
- `brasao2.jpg` — brasão usado no PDF do fechamento (**não remover**: `fechamento.html` o referencia).
- `padrão.pdf` — modelo de documento do WCVS (Termo de Notificação) usado como referência visual.

## 9. Documentos removidos nesta revisão (nov/2026)

Continuam no histórico do git.

| Documento | Motivo |
|---|---|
| `integracao-visa-rmpf.md` | Plano de abr/2026 com partes superadas (id sem CNAE, botões de importação removidos na v1.13.0, teto de 24 pts/dia abolido na v1.14.x); as regras vigentes estão na RN |
| `validacao-escala-plantao.md` | Plano implementado na v1.16.1; regras na RN (seção 4) |
| `firestore-indices.md` | Listava 7 índices e passos manuais; hoje são 9, criados pelo workflow (seção 5 acima) |
| `plano-melhoria-1-importacao-visa.md` | Implementado na v1.41.0 |
| `mirror-sem-pat.md` | Implementado na v1.36.0 (`pages-corporativo.yml`) |
| `relatorio-custos-google-cloud-2026-07.md` | Retrato de jul/2026, anterior às otimizações da importação |
