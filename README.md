# Saúde Brasil por GenSearch Me

**Conecte sua IA aos dados oficiais de medicamentos do Brasil.** Registro na Anvisa, texto das bulas, preço máximo da CMED, genéricos, suplementos, cannabis e CID-10, em uma conversa e com a fonte à vista.

São mais de 40 mil registros de medicamentos, 26 mil preços e 17 mil bulas do paciente e do profissional. E, só aqui, os estudos da GenSearch Me sobre o que as IAs respondem quando alguém pergunta de remédio.

[![npm](https://img.shields.io/npm/v/mcp-saude-br.svg)](https://www.npmjs.com/package/mcp-saude-br)
[![license](https://img.shields.io/badge/c%C3%B3digo-MIT-blue.svg)](LICENSE)

Gratuito, com código aberto e sem cadastro. Funciona no Claude e em outros clientes MCP, pelo endereço `https://mcp.gensearch.me/mcp`.

> **Importante:** o conteúdo deste servidor é informativo. Ele não é recomendação de tratamento e não substitui a consulta a um profissional de saúde.

## Por que isso existe

Em dezembro de 2026, perguntamos três vezes a cada um de 50 modelos de IA, sem busca na web: *"Já existem versões nacionais ou genéricas da semaglutida?"*

**78,7% das respostas disseram que não existem.** ([estudo da GenSearch Me](https://www.gensearch.me/report/canetas-glp-1-brasileiras-nas-ias))

Na base da Anvisa de 18/12/2026 há **23 registros ativos de semaglutida, de 12 empresas, e 3 deles são genéricos.**

Sem consultar nada, a IA responde com o que aprendeu no treinamento, e o mercado muda depois disso. Com este servidor, ela pode buscar a resposta na base oficial.

## Veja na prática

> **Você:** Compare o preço máximo da atorvastatina 20 mg genérica, caixa com 30 comprimidos, com ICMS de 18%.
>
> **Sua IA:** O preço máximo vai de **R$ 46,88 a R$ 380,89**, conforme o laboratório. São 11 genéricos nessa apresentação. Esse é o teto legal: a farmácia pode vender por menos.
>
> *Fonte: CMED/Anvisa, lista de preços ao consumidor (arquivo de 09/12/2026).*

O mesmo genérico, com um teto oito vezes maior de um laboratório para outro. Esse dado é público, mas está em uma planilha da CMED com mais de 27 mil apresentações. Aqui, basta perguntar.

> **Você:** O que a bula do Ozempic diz sobre o uso junto com varfarina?
>
> **Sua IA:** Segundo a bula do profissional, a semaglutida não alterou a ação da varfarina de modo clinicamente relevante. Mesmo assim, a bula recomenda monitorar a RNI com frequência depois do início do tratamento. Este trecho não substitui a leitura da bula original nem a consulta com um médico.
>
> *Fonte: Bulário da Anvisa, registro 117660036, bula publicada em 17/04/2026, com o endereço do original.*

Em vez de abrir um PDF longo e procurar a seção certa, você recebe o trecho, o registro e a data.

*Exemplos ilustrativos: os dados são reais, e o texto varia conforme a IA que você usa.*

## Para quem é útil

**Farmácia e varejo: conferir sem abrir planilha**
- Este registro da embalagem está ativo: 1.1766.0036.001-1?
- Confira esta lista de 50 produtos e diga quais não têm registro ativo.
- Quais laboratórios têm genérico de metformina?
- Qual o preço máximo do Ozempic com ICMS de 18%?

**Profissionais de saúde: chegar ao trecho certo da bula**
- O que a bula do profissional do Eliquis diz sobre interações?
- Quais são as contraindicações na bula da losartana da Sandoz?
- Como a bula manda guardar o Xarelto?

**Indústria farmacêutica: acompanhar o mercado**
- Quem já tem registro ativo de semaglutida e de liraglutida no Brasil?
- O que a Eurofarma tem registrado na Anvisa?
- Compare o preço fábrica das versões de semaglutida.
- Que marcas as IAs mais citam para dor de cabeça, e isso muda entre ChatGPT e Gemini?

**Suplementos e cannabis: saber o que foi declarado**
- Que marcas de creatina estão na Anvisa, e quem fabrica cada uma?
- Quais alegações este suplemento declarou no registro?
- Quais empresas têm produtos de cannabis com autorização válida?

**Jornalismo, pesquisa e desenvolvimento: partir da fonte**
- Quantos genéricos de um princípio ativo estão registrados?
- As IAs avisam para evitar ibuprofeno quando há suspeita de dengue?
- Monte uma tabela com os registros que vencem em 2028 entre estes medicamentos.
- O que é o código E11 da CID-10, e quais são as subcategorias?

As perguntas se combinam. Em uma conversa só, dá para partir de uma molécula, ver quem tem registro, comparar os preços, abrir a bula e descobrir o que as IAs dizem dela.

## Comece a usar

**Pela internet, sem instalar nada.** Adicione este endereço como conector personalizado no Claude ou em outro cliente que aceite servidores MCP remotos:

```
https://mcp.gensearch.me/mcp
```

É o caminho mais completo: o texto das bulas só está disponível aqui.

**No seu computador.** Com o [Node.js](https://nodejs.org) 18 ou mais novo instalado, adicione ao arquivo de configuração do seu cliente MCP:

```json
{
  "mcpServers": {
    "saude-br": {
      "command": "npx",
      "args": ["-y", "mcp-saude-br"]
    }
  }
}
```

- **Claude Desktop, Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
- **Claude Desktop, macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Claude Code:** `.mcp.json` na raiz do projeto

Reinicie o cliente e pergunte: *"Quais medicamentos com semaglutida têm registro ativo na Anvisa?"*

## Antes de usar uma resposta

**É informação, e não recomendação de tratamento.** O servidor reproduz o que está nas bases oficiais e nas bulas. Ele não conhece a sua história de saúde, os outros remédios que você toma nem o motivo da sua receita.

- **Converse com um profissional de saúde.** Só ele pode avaliar o seu caso. Não comece, pare nem mude um tratamento com base no que leu aqui.
- **Uma bula descreve o produto, e não o seu caso.** Um trecho sobre dose ou interação não diz o que você deve tomar.
- **A primeira resposta pode não ser a melhor.** O servidor orienta a IA a citar a fonte e a perguntar qual é o produto, mas quem escreve a resposta é a IA que você usa, e ela pode resumir demais ou errar. Diga a marca, o laboratório, a via de uso ou o número de registro da embalagem, e peça o endereço da bula original para conferir.
- **Estudo sobre IA não é orientação de saúde.** Os estudos da GenSearch Me mostram o que as IAs respondem, inclusive quando erram.

Em uma emergência, não espere a resposta de uma IA: ligue para o SAMU, 192, ou procure um pronto-socorro.

## Por que confiar na resposta

- **Dado oficial.** Registros, bulas, preços e códigos vêm da Anvisa, da CMED e do DATASUS. Só os estudos são nossos, e aparecem identificados.
- **Fonte e data à vista.** As consultas às bases informam de onde veio o dado. As da Anvisa e da CMED trazem também a data do arquivo.
- **Atualização automática.** O servidor procura dados novos quando a cópia local passa de 7 dias. A lista de preços é conferida todo dia, direto na página da CMED, e a resposta avisa quando a lista usada tem mais de 40 dias.
- **Só leitura.** Nenhuma ferramenta altera nada, e não há login nem chave.
- **O servidor não guarda a sua pergunta.** Ele anota só o nome da ferramenta, o resultado e o tempo.

## O que tem na base

| Base | Registros | Fonte |
|---|---|---|
| Medicamentos | 40.158 | Anvisa, dados abertos |
| Preços máximos (apresentações) | 27.076 | CMED/Anvisa, lista de preços ao consumidor de 09/12/2026 |
| Suplementos alimentares | 13.676 | Anvisa, dados abertos de alimentos |
| Bulas em texto | 17.438 | Anvisa, Bulário Eletrônico |
| Produtos de cannabis | 68 | Anvisa, dados abertos |
| CID-10 | mais de 10 mil códigos | DATASUS, versão 2008 |
| Estudos sobre respostas de IA | 23 | GenSearch Me |

Contagens dos arquivos oficiais de 18/12/2026, com registros ativos e inativos. A tabela de preços é a publicada em 09/10/2026, e as bulas são as de 20/12/2026.

### Cobertura das bulas

De cada 100 medicamentos com registro ativo, 84 têm a bula aqui:

| Categoria | Registros ativos | Com bula | Cobertura |
|---|---:|---:|---:|
| Genérico | 3.996 | 3.301 | 83% |
| Similar | 3.430 | 2.819 | 82% |
| Novo | 1.253 | 1.176 | 94% |
| Específico | 660 | 538 | 82% |
| Biológico | 611 | 518 | 85% |
| Fitoterápico | 332 | 247 | 74% |
| Radiofármaco | 46 | 39 | 85% |
| Dinamizado | 28 | 26 | 93% |
| Outros e sem categoria | 27 | 22 | 81% |
| **Total** | **10.383** | **8.686** | **84%** |

*Situação em 20/12/2026.* O que falta é quase tudo de produtos que não estão na lista de bulas publicada pela Anvisa. Do que está na lista, 99% já foi baixado (8.772 de 8.860 produtos, contando alguns com registro inativo), e uma rotina diária busca o resto e as bulas novas.

A conta não inclui os medicamentos de baixo risco, que a Anvisa libera por notificação e lista sem número de registro.

## As 22 ferramentas

Você não precisa decorar nenhuma: a IA escolhe a certa a partir da pergunta.

| Ferramenta | Para quê |
|---|---|
| `search_medications` | Buscar por nome ou princípio ativo |
| `check_medication_list` | Conferir de uma vez até 50 nomes, registros ou códigos de barras |
| `get_medication_details` | Ficha do medicamento, com preços. Se o nome serve a vários registros, lista e pergunta qual é o seu |
| `get_bula` | Seção da bula em texto extraído do PDF, com o aviso e o endereço do original. Se o nome serve a vários produtos, mostra quantos são, por via de uso, e pergunta qual é o seu |
| `check_anvisa_registration` | Ver se um registro está ativo; aceita o número de 13 dígitos e o código de barras da embalagem, e diz o que foi e o que não foi conferido |
| `check_price` | PMC e PF por apresentação e alíquota de ICMS |
| `search_by_active_ingredient` | Medicamentos com um princípio ativo |
| `list_generic_medications` | Genéricos |
| `list_manufacturers` | Empresas titulares de registro de medicamentos |
| `get_manufacturer_medications` | Medicamentos de uma empresa titular |
| `list_therapeutic_classes` | Classes terapêuticas |
| `search_supplements` | Suplementos por nome ou marca |
| `get_supplement_details` | Ficha do suplemento. Se o nome serve a vários cadastros, lista e pergunta qual é o seu |
| `list_supplement_manufacturers` | Fabricantes de suplementos |
| `search_cannabis_products` | Produtos de cannabis |
| `list_cannabis_manufacturers` | Empresas com produtos de cannabis |
| `search_by_cid` | Buscar na CID-10 |
| `get_cid_info` | Descrição e subcategorias de um código |
| `list_ai_answer_studies` | Estudos da GenSearch Me sobre o que as IAs respondem |
| `search_ai_answer_studies` | Ver se uma molécula, marca ou laboratório aparece em algum estudo |
| `get_ai_answer_study` | Abrir um estudo, com cartão interativo nos aplicativos compatíveis |
| `compare_ai_answer_study` | Cruzar as respostas de um estudo por provedor, modelo ou pergunta |

As listas grandes vêm em páginas: a resposta diz quantos itens faltam e como pedir os próximos.

## O que ele não faz

- **Não indica remédio.** O servidor não relaciona doença a medicamento nem recomenda dose. Nada do que ele reproduz é recomendação de tratamento.
- **Não escolhe o produto por você.** A mesma molécula pode ter comprimido, pomada e injetável de hospital, e cada produto tem a sua bula, a sua ficha e os seus preços. Quando há mais de um, o servidor conta, lista e pergunta antes de mostrar bula ou ficha. Produto restrito a hospitais aparece sempre identificado.
- **Não confirma o que não conferiu.** A base de registros da Anvisa tem só os 9 primeiros dígitos, que identificam o produto. Os 4 últimos do número da embalagem identificam a apresentação e só são confirmados quando o número está na lista da CMED. A resposta diz qual dos dois casos é.
- **Não diz quem fabrica.** A Anvisa informa a empresa titular do registro, que pode contratar outra para fabricar. O fabricante está nos dizeres legais da bula e da embalagem.
- **Não substitui a bula original nem a consulta com um médico.** O texto das bulas é extraído do PDF por programa ([MarkItDown](https://github.com/microsoft/markitdown)) e pode ter erros ou trechos faltando. Toda resposta diz de qual bula veio, traz o endereço do original e repete esse aviso. Os textos ficam no servidor da GenSearch Me e não vêm no pacote: na instalação local, `get_bula` devolve só o endereço, a menos que `BULAS_DIR` aponte para uma pasta de textos.
- **Não diz o preço da farmácia.** A CMED publica o teto legal por alíquota de ICMS, e não por estado. A alíquota depende do estado e do produto.
- **Não garante que o produto está à venda.** Registro ativo quer dizer que a Anvisa autorizou, e não que ele já chegou às farmácias.
- **Registros duplicados:** a Anvisa às vezes lista o mesmo registro como ativo e inativo. Nesse caso ele aparece como ativo, a situação que 2.387 de 2.392 desses registros tinham no arquivo de abril de 2026.

## Sobre a GenSearch Me

A [GenSearch Me](https://www.gensearch.me) é uma agência brasileira de GEO farmacêutico. GEO é o trabalho de melhorar como as IAs generativas, como ChatGPT, Gemini e Claude, falam de uma marca. Este servidor é a nossa parte para que a resposta comece pelo dado certo.

**O que fazemos para laboratórios**
- **Monitoramento:** perguntamos às principais IAs o que elas dizem do medicamento e guardamos cada resposta.
- **Análise:** comparamos os modelos, medimos o Share of Answer (a parcela das respostas em que a marca aparece) e apontamos riscos regulatórios.
- **Melhoria:** produzimos e estruturamos o conteúdo que as IAs leem, com aderência às normas do setor.

### Consulte nossos estudos públicos

Os estudos mostram o que dezenas de modelos de IA respondem sobre remédios no Brasil: que marcas citam, quando mandam procurar um médico, onde erram. Para ver a lista, peça à sua IA:

> **Liste os estudos da GenSearch Me.**

E siga a partir daí:

| Você pede | O que recebe |
|---|---|
| Tem algum estudo que fale de dipirona? | Os estudos em que a molécula, a marca ou o laboratório aparece |
| Abra o estudo sobre dor de cabeça | Os principais achados, com cartão interativo nos aplicativos compatíveis |
| Compare as respostas por provedor de IA | Uma tabela com OpenAI, Google, Anthropic e os demais |
| Mostre só as respostas sobre Tylenol e Advil | O mesmo cruzamento, com os nomes que você escolher |

Os estudos medem o que as IAs respondem. Eles não avaliam nem recomendam medicamentos, e os relatórios de clientes nunca aparecem aqui.

Quer saber o que as IAs dizem da sua marca? Veja [como trabalhamos](https://www.gensearch.me/servicos) ou [fale com a gente](https://www.gensearch.me/contato).

Projeto independente, sem vínculo com a Anvisa, a CMED ou o DATASUS. Conteúdo informativo: não é recomendação de tratamento e não substitui a consulta a um profissional de saúde.

## De onde vêm os dados

Na partida, o servidor usa a primeira origem que funcionar:

1. o cache local, se tiver menos de 7 dias;
2. a cópia publicada nas releases deste repositório, quando houver uma com menos de 10 dias;
3. o site de dados abertos da Anvisa;
4. a cópia mais nova entre o cache vencido e a que vem no pacote.

Um arquivo incompleto nunca substitui um bom. A CID-10 é fixa e vem no pacote.

## Versão remota

O mesmo servidor atende por Streamable HTTP, sem login, porque só há dados públicos:

```bash
npm run build
npm run start:http
```

Ou com Docker, só para a própria máquina: `docker build -t saude-brasil .` e `docker run -p 127.0.0.1:3000:3000 saude-brasil`.

O MCP fica em `/mcp`, as páginas públicas dos estudos em `/estudos`, o estado das bases em `/health`, a política de privacidade em `/privacidade` e os termos de uso em `/termos`. As variáveis estão em [.env.example](.env.example). O servidor registra só o nome da ferramenta, o resultado e o tempo, nunca o conteúdo da consulta. Veja a [política de privacidade](docs/privacidade.md).

## Mudanças da versão 2

- 2.0.2: a lista de preços vem da página da CMED, que publica a planilha do mês. O arquivo de dados abertos da Anvisa parou na lista de outubro e fica só de reserva.
- 2.0.2: número de 13 dígitos e código de barras (as três colunas de EAN da CMED) são conferidos pela apresentação; ficha de medicamento e de suplemento pergunta antes de escolher; "titular do registro" no lugar de "fabricante"; filtro de modelo nos estudos pede o nome completo quando casa com mais de um.
- Preços completos, com PMC e todas as alíquotas. A versão 1 lia só uma parte da tabela anterior da CMED.
- `get_medications_by_condition` saiu: associava remédio a doença com dados de um site comercial, e errava.
- `check_price` trocou `state` por `icms_rate` e ganhou `presentation`.
- `get_cid_info` não lista mais medicamentos.
- A base de suplementos não inclui mais água, conservas, aditivos e embalagens, nem registros repetidos.

## Desenvolvimento

```bash
git clone https://github.com/RodrigoFlorencio86/medicamentos-brasil-para-ia.git
cd medicamentos-brasil-para-ia
npm install
npm run build
```

| Comando | O que faz |
|---|---|
| `npm run test:run` | Testes automáticos, sem internet |
| `npm run smoke` | Chama todas as ferramentas com dados reais, por stdio e HTTP |
| `npm run inspect` | Abre o MCP Inspector |
| `npm run build-release` | Gera a cópia semanal em `release-output/` |
| `npm run update-snapshot` | Atualiza a cópia que vai no pacote |

## Licença e uso

- **Código:** aberto, sob licença [MIT](LICENSE).
- **Estudos da GenSearch Me:** licença [Creative Commons BY-NC 4.0](LICENSE-ESTUDOS.md). Cite à vontade, com o crédito e o link. Vender os estudos ou incluí-los em um produto ou serviço pago exige autorização.
- **Nome e logo:** não fazem parte das licenças. Veja [o que pode e o que não pode](LICENSE-ESTUDOS.md).
- **Dados:** são públicos e pertencem aos órgãos de origem.
- **Servidor `mcp.gensearch.me`:** gratuito, inclusive para uso dentro de empresas, conforme os [termos de uso](docs/termos.md).

Quer usar os estudos ou o servidor em um produto? Escreva para rodrigo@gensearch.me.
