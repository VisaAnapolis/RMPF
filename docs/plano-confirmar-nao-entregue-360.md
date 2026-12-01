# Plano — confirmar antes de salvar com documento não entregue (Lançamento 360)

> Status: **pendente de implementação** (plano salvo em 01/12/2026).

## Contexto
Depois do PR #379 (documento não entregue: pontuação integral + alerta 📭), o Lançamento 360
só avisa **depois** de salvar, numa linha discreta dentro da mensagem verde. A decisão do
Cláudio é perguntar **antes**: o fiscal confirma se quer mesmo enviar para homologação com o
documento marcado como não entregue.

## Mudança — `lancamento-360.html`, função `salvar()`
- Depois da validação e do recálculo (`ultimoCalc`), e antes dos demais avisos ("Salvar assim
  mesmo"), se `insp.entregue === false && insp360ExigeEntrega(insp.documento, insp.data)` →
  abrir **modal de confirmação** (criado sob demanda, mesmo padrão `.modal-backdrop` / `.modal`
  de `_initDocNaoEntregueModal` em `js/utils.js`):
  - Título: **📭 Documento não entregue**
  - Texto: "Você marcou que o **{documento} nº {número}** **não foi entregue** ao
    estabelecimento. Deseja realmente enviar esta inspeção para homologação assim?"
  - Botões: **Voltar e corrigir** (padrão/foco; fecha e foca `f-entregue`) e
    **Sim, enviar como não entregue** (segue o salvamento).
  - Esc / clique fora = "Voltar e corrigir".
- `confirmarNaoEntregue(insp)` devolve `Promise<boolean>`; em `salvar()`:
  `if (!(await confirmarNaoEntregue(insp))) return;`.
- Não perguntar duas vezes para a mesma inspeção: guardar a assinatura confirmada junto do
  `_cienteAssinatura`.
- Mensagem após salvar: trocar a linha discreta por aviso **amarelo separado**
  (`alerta('warn', …)`): "📭 Inspeção **{nº}** enviada para homologação com o documento marcado
  como **não entregue**. A chefia verá o alerta na Conferência."

## Documentação
- `docs/lancamento-360.md`: linha "Validação ao salvar" ganha a confirmação do não entregue.

## Verificação
1. `npm test` (61 testes hoje).
2. Harness Playwright para a caixa de confirmação: os dois botões, Esc e clique fora.
3. Commit, push e PR novo (o #379 já foi mesclado); o Cláudio testa no site.
   Changelog e versão só depois da confirmação dele.
