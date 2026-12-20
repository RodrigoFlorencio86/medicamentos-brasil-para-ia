# Política de privacidade do Saúde Brasil por GenSearch Me

Última atualização: dezembro de 2026.

Esta política vale para o conector "Saúde Brasil por GenSearch Me", usado por assistentes de IA: a versão remota, em `mcp.gensearch.me`, e a versão 2 do pacote instalado no computador (`mcp-saude-br`).

**Em resumo:** você não precisa de cadastro nem de login. Nós não gravamos o que você pesquisa, não vendemos dados e não usamos as buscas para publicidade nem para treinar IA.

## O que o conector recebe

Quando você faz uma pergunta, o seu assistente de IA envia ao conector o nome da ferramenta e os termos da busca, como o nome de um medicamento, um número de registro ou um código da CID-10. O conector não pede nome, e-mail nem dados de saúde, e o funcionamento dele não exige o restante da conversa.

Não escreva nos termos da busca dados que identifiquem você ou outra pessoa.

## Versão remota

| Dado | Para que serve | Por quanto tempo |
|---|---|---|
| Termos da busca | Montar a resposta | Só durante a consulta. Não são gravados |
| Nome da ferramenta, data e hora, resultado (deu certo ou não) e duração | Manter o serviço funcionando e corrigir falhas | Em um arquivo de tamanho limitado, em que os registros novos substituem os antigos. Não inclui o endereço IP |
| Mensagem técnica do erro, quando há falha interna | Corrigir a falha | No mesmo arquivo |
| Endereço IP, para o limite de consultas | Evitar excessos | Só na memória. A contagem recomeça a cada minuto de uso, e o IP não é gravado por nós |
| Endereço IP, país, data e hora, endereço acessado e programa usado, registrados pela Cloudflare | Segurança e estatística de acesso | Até 31 dias no painel da Cloudflare, que nós podemos consultar |

Em geral, o endereço IP que chega ao conector é o do serviço de IA, não o do seu aparelho. Se o seu programa se conecta direto, é o da sua rede.

Quando esses dados técnicos puderem identificar alguém, nós os tratamos com base no legítimo interesse de manter o serviço seguro e disponível.

## Quem participa do serviço

- **GenSearch Me:** mantém o servidor, que fica em equipamento próprio, no Brasil.
- **Cloudflare:** transporta as conexões entre a internet e o servidor e protege contra abusos. É uma empresa dos Estados Unidos, com rede em vários países, então os dados técnicos podem ser tratados fora do Brasil. Veja a [política da Cloudflare](https://www.cloudflare.com/privacypolicy/).
- **O seu assistente de IA:** recebe a resposta do conector e trata a conversa conforme a política de privacidade dele, não esta.

Nós não enviamos as buscas a mais ninguém, salvo se a lei obrigar.

## Versão instalada no computador

As buscas acontecem no seu computador e não são enviadas à GenSearch Me. O programa acessa a internet só para baixar os arquivos públicos, do GitHub e do site de dados abertos da Anvisa. Esses sites recebem os dados comuns de uma conexão, como o endereço IP.

## Sobre o conteúdo

As bases são públicas e vêm da Anvisa, da CMED e do DATASUS. O texto das bulas é extraído por programa dos PDFs da Anvisa e não substitui a bula original nem a consulta com um médico. A GenSearch Me não tem vínculo com esses órgãos. Algumas ferramentas mostram estudos feitos pela própria GenSearch Me, identificados como tais. O conector não dá orientação médica.

## Seus direitos e contato

A Lei Geral de Proteção de Dados (LGPD) garante, entre outros direitos, confirmar se tratamos dados seus, acessar, corrigir e pedir a eliminação deles, além de se opor ao tratamento. Como não há cadastro, talvez precisemos de informações suas, como o endereço IP e o horário de uso, para localizar algum registro. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).

- **Responsável pelo tratamento:** GenSearch Me, operada por Meraki IA Consultoria em Tecnologia da Informação Ltda., CNPJ 54.664.000/0001-15
- **Contato:** rodrigo@gensearch.me ou https://www.gensearch.me/contato

## Mudanças nesta política

Se algo mudar, atualizamos este texto e a data no início. A versão publicada nesta página é a que vale.
