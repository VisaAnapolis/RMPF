# Plano de padronização do layout do RMPF

Mesmo trabalho feito no VISA (ver `VISA/docs/plano-padronizacao-layout.md`):
o RMPF deve parecer **um só aplicativo**, no celular, no tablet e no
computador, e ter a mesma "pegada" do VISA (medidas de campo, botão, cartão e
margem), mantendo a identidade própria (verde + cabeçalho marinho).

## Diagnóstico (18/12/2026)

Medição das 10 páginas do menu (Painel, Lançar atividade, Lançamento 360,
Meus lançamentos, Ocorrências, Conferência, Fechamento, Administração,
Parametrização, Histórico de versões) em 390, 820 e 1366 px, com login
simulado.

| Item | Encontrado | Padrão (VISA) |
|---|---|---|
| Largura no celular | página com **469 px num aparelho de 390 px** (a grade crescia até caber o cabeçalho): "Sair" fora da tela, conteúdo cortado à direita | página = largura da tela |
| Cabeçalho no celular | subtítulo e nome quebrando em 2 linhas e vazando da faixa; botão de notificações em 2 linhas | uma linha: ☰ · marca · ações |
| Cabeçalho / menu | rolavam com a página (menu sumia em página longa) | sempre à vista |
| ☰ no computador | aparecia como botão sem estilo e sem função | só no celular |
| Margem da página | 24 px (14 no celular) | 28 / 20 / 14 px |
| Campos | 34–36 px de altura, fonte 13 px (o iPhone dá zoom ao focar campo < 16 px) | 44 px, fonte 16 px |
| Botões | 24–33 px de altura, fonte 11,7–12,75 px | 44 px (36 px na ação de linha) |
| Cartões | canto 8 px, respiro 18×20 px | canto 16 px, respiro 20 px (14 no celular) |
| Cabeçalho de tabela | fonte **9,3 px** no computador | legível (≥ 12 px), fundo suave do tema |
| Fonte base | 15 px (IBM Plex Sans) | 16 px |

Ponto positivo: o RMPF já tem **uma folha só** (`css/rmpf.css`), então as
páginas são coerentes entre si — o problema é a casca no celular e as medidas
pequenas, não a divergência entre páginas.

## Etapas

1. **Casca** (cabeçalho, menu, largura e margem) — **feita** (este PR).
2. **Campos e botões** — **feita**: `.form-control` 44 px / 16 px; `.btn`
   44 px, `.btn-sm` 36 px (ação de linha), `.btn-lg` 48 px; filtros em pílula
   36 px. Exceção consciente: `.form-control.campo-compacto` (36 px / 14 px)
   para campo dentro de linha de tabela. Gaveta do menu no celular só com a
   largura do maior item.
3. **Cartões e tabelas** — **feita**: `--card-raio` 16 px e `--card-pad`
   20 px (14 no celular) em `.card`/`.metric-card`; tabela com cabeçalho de
   12 px e corpo de 13,5 px. Exceções conscientes: a tabela de lançamentos
   (`.rmpf-table--lancamentos`, 14 colunas fixas) fica com a letra reduzida
   original (9,3/11,7 px) e botões de linha compactos no computador; `.rmpf-table--auto` para tabela de poucas colunas com
   conteúdo desigual (Usuários).
4. **Revisão página a página** no celular — **feita** (com dados fictícios):
   seletor de competência com mês e ano lado a lado e botão na largura toda;
   botão de rótulo comprido quebra a linha em vez de vazar; título de cartão
   com ações quebra em duas linhas; **um nível de cartão** (o `.card` que
   contém tabela-lista perde a moldura no celular, `:has(.rmpf-table)`).
5. Registro das regras no README/docs e versão + changelog (após validação).

## Etapa 1 — o que mudou

- `css/rmpf.css`: grade com `minmax(0, 1fr)` (fim da página mais larga que a
  tela); cabeçalho `sticky` em todas as telas; menu `sticky` no computador
  (não rola com a página); `--margem-pagina` 28/20/14 px; ☰ só no celular.
- Cabeçalho do celular numa linha: ☰ · RMPF · tema · sino · Sair. O subtítulo
  sai; o **nome do usuário vai para o topo da gaveta** do menu
  (`.sidebar-usuario`, criado em `js/utils.js` a partir do `#header-nome`).
- Botão de notificações com ícone e rótulo separados
  (`js/firebase-config.js › _fcmRotular`): no celular só o ícone, com o texto
  em `title`/`aria-label`.
