# Sorteios RC — implementação
- Cada cidade cadastrada tem campanha independente de R$ 500. Somente vendas criadas depois de ativar a respectiva cidade, enquanto aberta, recebem número. Não importa o valor.
- O número de seis dígitos é emitido no Firebase na mesma transação que confirma a venda e o estoque; o contador é independente por cidade, e o identificador da venda preserva a idempotência. Vendas anteriores e edições não geram número.
- Recibos (visualização, PDF e imagem) mostram o número, cidade e prêmio após sincronização. Vendas offline precisam sincronizar antes de emitir o número.
- A tela permite conferir números, encerrar a campanha e salvar um único resultado. Antes de encerrar, sincronize todos os dispositivos. A campanha de uma cidade não pode ser reaberta nem o resultado sobrescrito. A exclusão de participante é permitida só antes do encerramento e se as regras existentes a permitirem.
- A seleção usa Web Crypto no aparelho, não constitui uma auditoria independente; não substitui o mecanismo exigido por regulamento autorizado.
- Antes de publicar: executar lint/build, testes de unidade e regras com Firebase Emulator, testes de venda/recibo e concorrência; revisar a autorização/regulamento; aplicar as regras Firestore revisadas e definir VITE_RC_RAFFLE_ENABLED=true; garantir que todos os aparelhos estejam atualizados. A flag é desligada por padrão. Não aplicar regras nem ativar a flag na produção antes da validação.
- Uma campanha por cidade nesta primeira versão. Nenhum dado real foi modificado durante a implementação.
