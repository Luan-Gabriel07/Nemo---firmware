# Auditoria do painel Nemo

**Escopo** — painel web do aquário em tema escuro, com prioridade para leitura, circulação e histórico nas primeiras telas. Foram avaliados os estados de visitante, editor, relé em modo automático e perda de sinal.

## Pontuação

| Área | Antes | Depois | Evidência |
| --- | ---: | ---: | --- |
| Acessibilidade | 2/4 | 3/4 | Atalho por teclado para as leituras, foco visível e mínimos e máximos disponíveis no nome acessível dos gráficos. |
| Desempenho | 3/4 | 3/4 | Sem fotos carregadas no painel. Resolução dos gráficos limitada a 2× por pixel CSS. A biblioteca do Firebase continua necessária para os dados e a autenticação. |
| Tema | 3/4 | 4/4 | Texto, bordas, controles e cores dos gráficos usam as mesmas variáveis. A cor secundária tem contraste de 8,90:1 no fundo dos painéis. |
| Responsividade | 3/4 | 4/4 | Controles de no mínimo 44 px, leituras e relé na mesma linha no desktop e gráficos empilhados no celular. |
| Integridade | 3/4 | 4/4 | Depois de ajustar o espaçamento da tabela, o detector saiu sem ocorrências. |
| **Total** | **14/20** | **18/20** | **Avaliação do escopo e dos estados testados.** |

## Achados e correções

- **P2 · Navegação no celular.** O título alto empurrava as informações para baixo, e os links do cabeçalho tinham menos de 44 px de altura. O cabeçalho ficou compacto e os links ganharam alvos de toque maiores. Verificação por layout responsivo e navegação por teclado.
- **P2 · Leitura dos gráficos.** Os gráficos mostravam valores sem eixo de tempo. Os estados de espera e falta de amostras apareciam dentro do desenho. Agora há referências de data e hora, estados em texto, marcas para amostras isoladas e uma tabela com as últimas leituras.
- **P2 · Estado da circulação.** Um pedido manual antigo podia deixar a chave com o texto “Desligando…” enquanto um ciclo automático estava ativo. Ela passa a mostrar o estado recebido da placa nesse cenário. O teste de interação cobre confirmação, modo automático e perda de sinal.
- **P3 · Espaçamento.** O detector apontou falta de espaço entre a borda e o controle que expande a tabela do histórico. O ajuste foi conferido na segunda execução.

## Validação

O Chrome foi usado com dimensões de celular, tablet e desktop. Os testes de interação simularam leituras, comandos e sessão de editor. A validação em produção conferiu o painel em modo de leitura com o Firebase. A verificação de acessibilidade cobriu pontos de contraste, teclado e nomes acessíveis. Testes com leitores de tela em dispositivos físicos ficaram fora desta rodada.
