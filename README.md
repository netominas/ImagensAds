# AK Workspace

## Geração de imagens em lote

No Estúdio de criativos, escolha **Em lote** no modo de geração. Informe um tema, selecione até 10 combinações de prompts e escolha de 1 a 4 imagens em cada combinação (máximo de 40 imagens). Use **Duplicar para variar** para repetir um prompt com detalhes diferentes. IA, formato e logo opcional são compartilhados pelo lote. O total de imagens aparece antes do envio; a cobrança continua sendo por imagem no provedor escolhido.

A fila é persistida no servidor e processa uma imagem por vez. O menu **Lotes de imagens** permite acompanhar, interromper as pendentes e baixar as imagens prontas em um ZIP. A interrupção não cancela a chamada que já foi enviada ao provedor. Falhas não são repetidas automaticamente, e pedidos com o mesmo identificador não geram cobranças duplicadas. Reinícios do servidor encerram o acompanhamento como interrompido, sem reenviar chamadas pagas.

O ZIP pronto contém JPGs nas dimensões escolhidas, com recorte central e as logos salvas nas imagens. O ZIP de originais preserva os arquivos da IA. O arquivo `LEIA-ME.txt` informa a situação das imagens, exclusões e eventuais falhas de exportação. Arquivos ZIP são transmitidos em memória, um arquivo por vez, sem criar cópias temporárias no disco do servidor. Antes de aceitar o lote e antes de cada chamada à IA, o servidor verifica o espaço para salvar as imagens.

## Finanças da casa

Categorias e grupos têm uma paleta compartilhada nos cards de filtro, nas etiquetas da lista de despesas, nas listas de cadastro e nas barras de distribuição. A ordem estável do catálogo mantém as cores ao renomear ou criar novos itens, sem alterar os dados financeiros. Cards ativos também exibem um símbolo de seleção e os nomes permanecem visíveis; a cor é uma identificação adicional.

A navegação lateral separa Despesas fixas, Lançamentos do mês, Nova despesa e Categorias e grupos. Os painéis de acompanhamento exibem resumos, filtros e listas; o cadastro fica em uma tela própria com seleção de tipo. Editar abre o formulário correspondente; salvar ou cancelar edição retorna à lista, preservando os filtros. Os gráficos de distribuição ficam recolhidos após as listas. Em telas menores o menu é expansível pelo botão Menu e fecha ao navegar ou pressionar Escape. A reorganização não altera as tabelas nem os dados existentes.

Cards de categorias e grupos filtram localmente os dados já autorizados em cada visão. É possível combinar um grupo e uma categoria; clicar novamente desmarca e **Mostrar todos** limpa a seleção. Os cards mostram o total de cada classificação no conjunto completo da visão/período; o status e a lista mostram a interseção selecionada. Despesas fixas exibem também subtotal e quantidade selecionados, e os totais pago/pendente dos lançamentos mensais acompanham o filtro. Cada visão mantém sua seleção independente, inclusive após recarregar os dados. Os filtros usam IDs do catálogo para acompanhar renomeações. Nenhum dado é alterado ao filtrar.

Cada categoria ou grupo pode ser renomeado pelo botão **Renomear**. A mudança de categoria atualiza as duas tabelas de despesas em uma transação e incrementa suas revisões para impedir que uma edição antiga sobrescreva a classificação. Grupos preservam o ID e atualizam o nome exibido em todas as telas. Os valores, pagamentos, datas e identificadores das despesas são preservados. A revisão do catálogo detecta alterações concorrentes; nomes duplicados são recusados e nomes padrão renomeados não reaparecem após reinício.

Na aba **Categorias e grupos**, o administrador pode criar nomes para usar nas despesas fixas e nos lançamentos mensais. Os catálogos ficam nas tabelas próprias `finance_categories` e `finance_groups`, com nomes normalizados para impedir duplicidade por caixa ou espaços, limite de 60 caracteres por nome e 100 itens por catálogo. Grupos mantêm IDs estáveis; os originais `home` e `work` são preservados. A migração libera grupos personalizados na tabela de despesas fixas sem alterar seus registros e adiciona o grupo Pessoal e casa aos lançamentos antigos. Totais exibem todos os grupos cadastrados.

A visão inicial **Despesas fixas mensais** mantém um planejamento recorrente separado dos lançamentos realizados, na tabela própria `finance_fixed_expenses`. Ela dispensa datas e situação de pagamento e mostra totais de Pessoal e casa, Trabalho e distribuição por categoria. Não gera lançamentos nem pagamentos automaticamente. Criar, editar e excluir seguem a mesma autenticação administrativa, validação de origem, centavos inteiros e controle de revisão. Os dados pessoais importados ficam apenas no banco, fora do Git.

`/apps/financas/` oferece um dashboard de despesas pessoais domésticas: cadastro, edição e exclusão, categorias, situação pago/pendente e análise mensal em reais. O mês considera a data da despesa; não há integração bancária. O acesso usa a sessão administrativa existente e bloqueia leitores de ROI. A tabela própria `finance_expenses` usa valores inteiros em centavos e revisão para evitar sobrescritas entre abas, no mesmo SQLite e backup da plataforma. Apenas `app.js` e `style.css` são públicos; HTML e APIs exigem autenticação. As alterações exigem origem válida.

Painel de aplicações com autenticação compartilhada. Na VPS, `/` abre o dashboard após o login, `/apps/criativos/` abre o estúdio de imagens e copys e `/apps/google-ads/` abre a análise de campanhas.

`/apps/grupos/` (somente administrador) monitora o crescimento dos grupos de WhatsApp de vários números: membros, entradas e saídas por dia, com o QR Code de vinculação de cada número exibido no próprio painel. É somente leitura. Um coletor separado (`apps/grupos/collector/`, Baileys) grava no mesmo SQLite; instalação e Supervisor em [VPS.md](VPS.md). A criação assistida fica em `/apps/google-ads/criar`. O dashboard de ROI fica em `/apps/roi/`, com os menus Por campanha, Por sites e Conciliação. O endereço antigo `/studio` redireciona para o estúdio.

Os arquivos do estúdio ficam em `apps/criativos/public/` e `apps/criativos/private/`. O servidor entrega apenas os arquivos públicos autorizados; o HTML privado requer sessão. As APIs do estúdio usam `/apps/criativos/api/`, com os endereços antigos preservados por compatibilidade. Autenticação, persistência e configuração do processo continuam compartilhadas. A pasta persistente e a chave de criptografia permanecem fora do código, preservando as chaves de API e o histórico durante atualizações.

O dashboard completo é servido por `server.mjs` na VPS. A configuração Netlify abaixo documenta a implantação anterior e não oferece o novo painel completo.

Estúdio de criativos para Google Ads e Meta: Gemini, OpenAI (ChatGPT) e Grok, biblioteca de prompts editável, 1–4 imagens por lote, galeria local e recorte com download em tamanho exato.

## Executar localmente

Requer Node.js 24 LTS. Instale as dependências antes de iniciar:

```sh
npm ci
node scripts/create-admin.mjs
node server.mjs
```

O script de administrador pede e-mail e senha sem exibir a senha. Ele cria um `.env` ignorado pelo Git contendo apenas o e-mail e o hash scrypt da senha. Abra http://localhost:8888, entre e, em **Configurações**, informe a chave e o modelo da IA desejada. O uso real das APIs é cobrado pelo provedor. O servidor local mantém trabalhos e sessões temporários em memória.

Para usar o Google Ads, configure a persistência e a credencial conforme [VPS.md](VPS.md). Sem `DATA_DIR`, as APIs Google Ads ficam indisponíveis. A documentação Netlify a seguir descreve a versão anterior; a persistência da VPS é SQLite e o cofre de chaves é compartilhado entre as aplicações.

```sh
node --test
node scripts/build.mjs
```

## Publicar na Netlify

1. Envie este projeto para um repositório Git e importe esse repositório na Netlify.
2. A configuração `netlify.toml` define o comando `npm run build`, a pasta pública `dist` e as funções `netlify/functions`. A Netlify instala as dependências automaticamente.
3. Use um plano/conta com **Background Functions** e **Netlify Blobs** habilitados. Não use apenas o upload estático de `dist`: as funções são necessárias para gerar imagens.
4. Em **Project configuration → Environment variables**, importe o `.env` gerado pelo script. As variáveis `ADMIN_EMAIL` e `ADMIN_PASSWORD_HASH` precisam estar disponíveis no escopo **Functions** e no contexto de produção. Ao colar o hash individualmente, não inclua as aspas delimitadoras do arquivo `.env`.
5. Faça um novo deploy após configurar as variáveis. Sem elas, o sistema bloqueia o acesso por padrão. Não existe senha padrão nem cadastro público.
6. Após publicar, faça login, informe as chaves em Configurações e valide uma geração de cada provedor com acesso na sua conta.

Não há chaves de IA embutidas nem chamadas pagas automáticas. As chaves ficam apenas na memória da aba e são enviadas na solicitação POST de geração. Não são salvas no localStorage, no IndexedDB ou nos Blobs pela aplicação. Os nomes dos modelos e os prompts ficam no localStorage. Configurações e galeria não sincronizam entre dispositivos.

## Login e armazenamento

O login é de administrador único, sem registro aberto. O HTML do estúdio fica fora da pasta pública e é servido por uma função que valida a sessão. As funções de geração e consulta também validam a sessão no servidor. JavaScript, CSS e presets de fábrica são arquivos públicos e não contêm credenciais ou dados privados.

| Dado | Onde fica |
| --- | --- |
| E-mail e hash da senha do administrador | Variáveis de ambiente da Netlify, no servidor; `.env` no desenvolvimento |
| Sessão | Cookie HttpOnly, Secure em HTTPS e SameSite=Strict, com expiração de 8 horas; no Netlify Blobs fica apenas o hash do identificador, versão das credenciais e validade |
| Chaves de Gemini, OpenAI e Grok | Memória da aba; enviadas ao backend e ao respectivo provedor durante a geração |
| Prompts personalizados e modelos selecionados | localStorage deste navegador e domínio |
| Imagens e metadados da galeria | IndexedDB deste navegador e domínio |
| Lote em acompanhamento | sessionStorage: identificador, tema, formato, provedor e quantidade; sem chave de IA |
| Imagens em processamento/concluídas no servidor | Netlify Blobs por até 24 horas de acesso; limpeza diária, retenção física aproximada de até 48 horas |
| Controle de tentativas | Slots atômicos temporários no Netlify Blobs: hash do IP e validade; limpeza diária |

Login limita tentativas por IP no servidor e possui uma regra adicional de rate limiting da Netlify. A sessão é revogada ao sair. Trocar e-mail ou hash da senha nas variáveis e fazer novo deploy invalida as sessões anteriores. O navegador redireciona ao login quando detecta sessão expirada. Jobs já iniciados podem terminar após o logout; novas consultas exigem login.

Os dados locais anteriores são preservados. O login protege o acesso remoto ao aplicativo e às APIs; não criptografa o perfil do navegador. Uma pessoa com acesso ao mesmo perfil do computador ainda pode inspecionar localStorage/IndexedDB. Limpar dados do site apaga a biblioteca/galeria local. Não use navegador compartilhado para guardar material privado. A política de retenção dos provedores de IA é independente da aplicação.

Para redefinir o acesso, gere um novo hash com o script em uma pasta local sem `.env` existente (ou preserve/renomeie o arquivo anterior), substitua as variáveis na Netlify e faça novo deploy. Não envie a senha pelo chat, pelo Git ou pelo código-fonte.

## Fluxo

- A função `generate-background` executa um lote sequencial de até quatro chamadas, com timeout de três minutos por imagem. Um identificador aleatório de 256 bits dá acesso ao trabalho. Uma gravação condicional evita executar o mesmo lote duas vezes, inclusive nas repetições da plataforma.
- O navegador consulta `job` e recupera imagens individualmente por respostas em streaming. Sucessos parciais ficam disponíveis quando outra imagem falha. O identificador do lote em andamento fica no sessionStorage para permitir acompanhamento ao recarregar a aba.
- Imagens recebidas ficam no IndexedDB do navegador. Faça download para preservá-las fora desse navegador.
- Os resultados no servidor expiram em 24 horas; a função agendada `cleanup` remove os objetos expirados diariamente (retenção física de até aproximadamente 48 horas). Ela só executa automaticamente no deploy de produção. Não armazena chaves nem prompts.
- A geração usa uma proporção próxima aceita pela IA. O canvas faz o recorte e redimensionamento exato, com zoom e posição ajustáveis. Exportação em JPG, PNG e WebP; controle de qualidade nos formatos com perdas e indicação do peso final.
- As dimensões são presets de trabalho, não uma garantia de aceitação do anúncio: revise o conteúdo e o limite de arquivo no posicionamento escolhido. O estilo “alto CTR” é uma direção criativa, sem promessa de desempenho.

## Limites desta primeira versão

- Workspace privado com um administrador; ainda não há contas de equipe, recuperação por e-mail, sincronização em nuvem dos prompts ou cofre persistente de chaves. Para oferecer contas separadas, implementar identidade e isolamento dos dados por usuário.
- Modelos são editáveis em Configurações: disponibilidade e permissão dependem da conta de API.
- Chamadas reais e deploy precisam ser validados com credenciais do proprietário; os testes automatizados usam respostas simuladas.
- Interrupção definitiva de uma função pode deixar um trabalho incompleto. A aplicação não repete chamadas pagas automaticamente. Confira o consumo no provedor antes de iniciar outro lote.

## Referências das integrações

- [OpenAI: geração de imagens](https://developers.openai.com/api/docs/guides/image-generation)
- [Gemini: Generate Content para imagens](https://ai.google.dev/gemini-api/docs/generate-content/image-generation)
- [Grok: geração de imagens](https://docs.x.ai/developers/model-capabilities/images/generation)
- [Netlify: Background Functions](https://docs.netlify.com/build/functions/background-functions/)
- [Netlify: Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/)

## Central de agentes

Na instalação VPS, a página inicial reúne o gerador de imagens e o gerador de copys. A biblioteca de textos inclui Facebook/Instagram, campanhas de pesquisa Google Ads, push e conteúdo personalizado. Prompts e modelos de texto são independentes dos prompts e modelos de imagem; as chaves de API são compartilhadas.

Textos são gerados em segundo plano e armazenados no SQLite do servidor. O histórico permite abrir, editar, copiar, baixar TXT e excluir resultados. Pedidos interrompidos por reinício do servidor não são cobrados novamente por uma repetição automática. Os limites de tamanho dos anúncios são instruções para a IA e devem ser revisados antes da publicação.
