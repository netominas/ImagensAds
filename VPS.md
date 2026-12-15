# Instalação na VPS

## Finanças da casa

`/apps/financas/` compartilha a sessão administrativa e o SQLite existente. A tabela `finance_expenses` é criada de forma aditiva ao iniciar o servidor e entra no backup SQLite habitual. Não é necessário alterar `runtime.env`, `STORAGE_SECRET`, Supervisor, porta ou proxy. O aplicativo não acessa serviços bancários nem altera as tabelas de criativos, usuários, Google Ads ou ROI. Leitores de ROI não têm acesso às despesas pessoais.

Após backup e atualização, valide login, cartão Finanças, retorno por Todas as aplicações, lançamento/edição/exclusão de uma despesa de teste e persistência ao recarregar. Confira também o estúdio. Sem sessão, a página deve redirecionar a `/login` e `/apps/financas/api/expenses?month=2026-11` deve responder 401. `/apps/financas/private/index.html` e arquivos de configuração não devem ser servidos. A suíte `node --test` usa bancos temporários e não precisa de credenciais reais.

O processo Node deve rodar como usuário da aplicação, escutando somente em 127.0.0.1. O OpenLiteSpeed encaminha o domínio por HTTPS. Nunca exponha o repositório inteiro como arquivos estáticos: o servidor Node mantém uma lista explícita de arquivos públicos.

Use Node 24 LTS e `npm ci`. Execute `node server.mjs` com o diretório de trabalho na raiz do projeto. Supervisor mantém o processo em execução.

Variáveis privadas em `.env` (permissão 600):

- `APP_ORIGIN=https://app.arkaconteudo.com`
- `PORT=18888`
- `DATA_DIR`: pasta persistente fora de public_html e do repositório.
- `STORAGE_SECRET`: 32 bytes aleatórios em hexadecimal, necessários para decifrar chaves de API. Faça backup desta variável separado do código.
- `SETUP_TOKEN`: 32 bytes aleatórios em hexadecimal para a primeira ativação.

Abra `/activate.html#TOKEN` para definir o administrador. A ativação só funciona enquanto não existe um administrador. O token vai no fragmento da URL, não no log HTTP. Senhas são armazenadas como hash scrypt; sessões usam cookie HttpOnly, Secure e SameSite=Strict. A conta inicial é única; não há cadastro público.

SQLite guarda prompts, modelos, sessões, chaves criptografadas AES-256-GCM, imagens binárias e metadados. A galeria funciona entre dispositivos. Exclusão remove imagem e metadados do banco ativo; backups mantêm cópias até sua retenção expirar. As chaves nunca são devolvidas pelo endpoint de configurações.

Pedidos de geração são processados em segundo plano, no máximo dois lotes simultâneos. Imagens são persistidas no servidor assim que recebidas, mesmo que a aba seja fechada. Após reinício, pedidos interrompidos são marcados como concluídos com aviso; não são reenviados automaticamente para evitar cobrança duplicada. O histórico de imagens não expira. Consultas temporárias do lote expiram em 24 horas.

Use backup consistente de SQLite (API de backup, não cópia do arquivo aberto sem WAL) e proteja as cópias. Um backup no mesmo disco protege contra exclusões, mas não contra perda da VPS. Dados do navegador antigo não são migrados automaticamente; imagens podem ser importadas e prompts copiados pela biblioteca.

Após atualizar pelo Git, execute `npm ci`, testes e `supervisorctl restart adstudio`. Não apagar DATA_DIR nem trocar STORAGE_SECRET. A configuração de proxy deve permanecer no include personalizado do domínio para evitar sobrescrita pelo painel.

Verificação: `node --test`. Os testes usam imagens e provedores simulados, sem chamadas pagas.

## Aplicação Google Ads

Rotas privadas: `/apps/google-ads/` (análise) e `/apps/google-ads/criar` (criação assistida). Ambas reutilizam a sessão do workspace. As APIs `/apps/google-ads/api/*` exigem sessão e os POSTs exigem a origem da aplicação. Apenas cinco arquivos JS/CSS da nova aplicação são públicos; HTML privado, módulos do servidor e credenciais não são servidos.

Adicione a `runtime.env` existente, preservando todas as variáveis:

```sh
GOOGLE_ADS_CREDENTIALS_FILE=/home/YSS5v8CvMVTud6Ve/apparkaconteudocom/google-ads-service-account.json
GOOGLE_ADS_API_VERSION=v25
```

Transfira o JSON da conta de serviço por SSH/SFTP para esse caminho, fora de `public_html`, com proprietário do usuário da aplicação e permissão 600. Nunca o envie ao Git. A conta de serviço precisa ter acesso às contas/MCCs no Google Ads. Não troque `STORAGE_SECRET`; as chaves de IA existentes são reutilizadas pelo cofre criptografado.

A aplicação cria apenas as tabelas `google_ads_drafts`, `google_ads_assets`, `google_ads_jobs` e `google_ads_settings` no SQLite existente. Rascunhos, revisões, imagens e resultados persistem; relatórios são consultados via API com cache em memória de cinco minutos e contas de dez minutos. O botão Atualizar ignora o cache do relatório. Não existe coleta histórica automática.

A análise apresenta campanha, orçamento, custo, taxa de conversão, custo por conversão e CPC. O criador suporta Pesquisa com anúncios responsivos e Display com dois formatos de imagem. Performance Max, Demand Gen e criação por chat ainda não estão implementados. O fluxo salva, gera opcionalmente por IA, permite edição, valida sem criar recursos e cria a campanha **pausada** após a ação explícita do usuário. Uma resposta incerta durante o envio bloqueia repetição automática; confira o Google Ads antes de criar outro rascunho. A revisão de políticas ocorre no Google após a criação.

Gerações utilizam os provedores e as chaves já configurados no estúdio. Briefing e conteúdo público da URL, quando a leitura estiver selecionada, são enviados ao provedor escolhido. A leitura valida DNS e cada redirecionamento para bloquear endereços privados. Dados de desempenho e a credencial Google não são enviados à IA.

## Atualizar a instalação existente

1. Confira `git status --short`, `git rev-parse HEAD` e a versão do Node na VPS; preserve alterações locais e não force a atualização.
2. Execute `/usr/local/sbin/adstudio-backup` antes de alterar banco, configuração ou código instalado.
3. Confira trabalhos em execução no escopo `jobs` da tabela `entries`, na tabela `copies` e, após a instalação, em `google_ads_jobs`; aguarde sua conclusão antes de reiniciar. O endpoint autenticado `/apps/google-ads/api/health` informa gerações ativas desta aplicação.
4. Após commit e push para `main`, no diretório do projeto execute `runuser -u YSS5v8CvMVTud6Ve -- git pull --ff-only origin main`.
5. Execute `npm ci` como usuário da aplicação, com `/opt/adstudio-node/bin` no PATH, pois o recorte de imagens usa `sharp`.
6. Execute `supervisorctl restart adstudio` e `supervisorctl status adstudio`.
7. Confira login, dashboard, Google Ads e estúdio; sem sessão, páginas privadas redirecionam ao login e APIs retornam 401. Confirme que histórico, prompts e chaves existentes continuam disponíveis.

Não altere o proxy, a porta 18888, outros programas do Supervisor nem outros sites da VPS.

## Dashboard de ROI

Páginas privadas: `/apps/roi/`, `/apps/roi/sites` e `/apps/roi/vinculos`. As APIs `/apps/roi/api/*` usam a sessão existente; POST e DELETE exigem a origem correta. Os arquivos públicos são autorizados explicitamente no servidor: `app.js`, `style.css`, `campaign-report.js`, `gam-metrics.js`, `ads-metrics.js` e `brand.svg`.

A credencial usa `GOOGLE_AD_MANAGER_CREDENTIALS_FILE` quando configurada ou reutiliza `GOOGLE_ADS_CREDENTIALS_FILE`. Autorize o e-mail como usuário de **conta de serviço** em cada rede do Ad Manager, habilitando acesso à API e relatórios. A API SOAP usa `v202608` por padrão, configurável por `AD_MANAGER_API_VERSION`. Não é necessário alterar `STORAGE_SECRET` nem as chaves do estúdio.

A sincronização consulta contas e redes selecionadas, até 93 dias por execução. O Ad Manager gera relatório de receita **Ad Exchange** por data, domínio e `utm_campaign`; outras receitas não estão incluídas. Somente linhas da chave `utm_campaign` são somadas, evitando contar novamente os valores das demais chaves do mesmo relatório. Valores monetários do CSV_DUMP e Google Ads são convertidos de micros uma única vez.

O custo autoritativo por campanha e dia é conciliado com anúncios e grupos de recursos PMax. Os detalhes não são somados novamente ao total da campanha. Destinos múltiplos ou detalhamentos divergentes ficam sem site atribuído. O vínculo da receita usa domínio registrável e o ID ou a UTM resolvida nas URLs, com precedência anúncio → grupo → campanha → conta. Mudanças históricas nas URLs podem exigir vínculo manual. Subdomínios são agrupados no mesmo site.

A coluna **URL final** preserva as URLs configuradas em `ad_group_ad.ad.final_urls` e `asset_group.final_urls` (Performance Max), coletadas na sincronização. URLs são deduplicadas por campanha e site, sem multiplicar custos ou receitas. Apenas endereços HTTP/HTTPS sem credenciais são exibidos como links. Campanhas com vários endereços permitem expandir a lista, e o CSV inclui todas as URLs. Relatórios anteriores à funcionalidade exigem nova sincronização para obter os endereços; os snapshots existentes não são reescritos. Na PMax, a expansão de URL pode direcionar para outra página: esta coluna representa a configuração coletada, não o relatório das páginas efetivamente visitadas.

Uma UTM compartilhada por campanhas diferentes não é rateada: exige conciliação manual. As regras são exclusivas por rede, domínio e UTM e ficam registradas na configuração de cada relatório salvo. Receita sem custo correspondente e custo sem receita vinculada não geram lucro ou ROI artificial. Falhas de coleta, falta de câmbio e fusos incompatíveis impedem o cálculo correspondente. Os indicadores abrangem somente vínculos confirmados; pendências aparecem separadamente.

Lucro de mídia = receita estimada Ad Exchange − custo Google Ads. ROI = lucro de mídia / custo; quando custo é zero, ROI é indefinido. Impostos, taxas de parceiros e outros custos operacionais não estão incluídos. USD é convertido para BRL por dia de cada registro usando PTAX de venda do Banco Central; finais de semana e feriados usam a última cotação publicada. A data e a taxa utilizadas ficam no relatório. Falha no BCB deixa os valores em USD pendentes, sem cotação inventada.

As tabelas próprias `roi_runs`, `roi_links` e `roi_settings` preservam resultados, escopo, regras, cotações e histórico no SQLite existente. Os relatórios atuais consultam as tabelas diárias locais; os snapshots antigos permanecem disponíveis na seleção de visualização. A coleta automática é habilitada por `ROI_AUTO_SYNC=true`, sem cron nem chamadas de IA. Após recarregar a página, o usuário pode acompanhar uma coleta em andamento. Reinícios preservam os dados válidos e registram a interrupção para nova tentativa automática. Verifique também `roi_runs.status = 'running'` antes de reiniciar o serviço nas futuras publicações.

Validação: `node --test`. Os testes de ROI cobrem conversão, duplicidade entre redes, ambiguidade, conciliação de custos PMax, isolamento das tabelas existentes e autenticação/CSRF. Consultas reais adicionais devem usar credenciais externas ao repositório.

O ROI permite abrir o nome de uma campanha em um relatório individual por conta + ID, preservando o site e o snapshot na URL. A tabela diária usa os registros originais do relatório salvo e o câmbio de cada dia; filtros de conciliação e lucro/prejuízo afetam cartões, gráfico, totais e CSV. Datas diferentes consultam o banco; períodos ainda ausentes são importados em segundo plano. As fontes completas são preservadas para não eliminar possíveis ambiguidades de UTM ao consultar apenas uma conta. Sem conciliação ou coleta completa, lucro e ROI continuam indisponíveis.

Os relatórios ROI (campanhas, sites e diário individual) incluem eCPM/CPC Ad Exchange e PMR por UTM; a coluna Conciliação foi removida, mas a validação e os filtros permanecem. CPC e eCPM nativos são ponderados por cliques/impressões e convertidos pela moeda/data de cada fato; PMR usa PROGRAMMATIC_RESPONSES_SERVED / TOTAL_PROGRAMMATIC_ELIGIBLE_AD_REQUESTS, não o match rate exclusivo do AdX. As bases e métricas são guardadas em gam_original no snapshot. Sem base, clique ou cotação, a respectiva métrica fica indisponível. Histórico anterior não é reescrito; sincronizar novamente.

Campanhas ROI e relatórios diários incluem Taxa de conversão e Custo por conversão do Google Ads. As consultas de campaign/ad_group_ad/asset_group solicitam conversões, interações, conversions_from_interactions_rate e cost_per_conversion; dias com interações/conversões e custo zero são preservados. ads_original guarda as bases por data/moeda. Taxas nativas são ponderadas por interações ou conversões fracionadas, com conversão monetária por dia. Se a soma das bases do detalhamento não reconciliar com a campanha, preserva-se o custo e deixa-se a métrica de conversão indisponível, sem rateio. Histórico anterior exige nova sincronização.

O dashboard ROI usa tema administrativo azul inspirado na referência: sidebar escura, superfícies brancas, fundo cinza, toolbar de filtros e tabelas com linhas alternadas. O CSS fica concentrado em apps/roi/public/style.css, com adaptação responsiva. O bloco superior mostra apenas quantidades reais do catálogo, sem simular estado de conexão ou ações do servidor. Menus, filtros, snapshots, ordem das colunas, CSV e Fontes de dados no final permanecem funcionais.

O ID da campanha na tabela ROI abre /apps/roi/api/google-ads-link?account=...&campaign=... em outra aba. A rota exige sessão, valida IDs e acesso à conta no catálogo e consulta metrics.optimization_score_url para extrair o OCID da URL oficial Google Ads. CID e OCID são identificadores diferentes. O mapeamento é guardado em roi_google_ads_accounts (TTL 30 dias), com deduplicação de consultas simultâneas. O redirecionamento vai exclusivamente para https://ads.google.com/aw/campaigns com campaignId e ocid; parâmetros de usuário e URLs arbitrárias não são repassados. Se o Google não fornecer OCID, o painel informa a indisponibilidade em vez de inventar um identificador. O nome da campanha continua abrindo o relatório interno e o ícone ao lado continua sendo o destino final do anúncio. Snapshots financeiros não são alterados.

## Armazenamento diário e atualização automática do ROI

Habilite `ROI_AUTO_SYNC=true` em runtime.env para a instalação VPS. O agendador roda no processo Node existente, inclusive sem navegador aberto, e inicia cinco segundos após o servidor estar disponível. Há apenas uma coleta simultânea. A cada hora coleta os dados de hoje. Uma vez por dia, no primeiro ciclo a partir das 03h de São Paulo, revisa os últimos sete dias incluindo hoje para incorporar ajustes. Falhas usam nova tentativa após cinco minutos e preservam os últimos valores válidos. A atualização depende também da disponibilidade e do atraso de publicação dos provedores.

As tabelas próprias roi_daily_facts (fatos brutos por fonte/data), roi_source_days (cobertura, tentativas e falhas), roi_fx_days (PTAX por data) e roi_metadata (catálogo, revisão e estado do agendador) são criadas automaticamente no SQLite existente. Cada lote bem-sucedido substitui atomicamente sua fonte/período, inclusive dias confirmados sem atividade; falhas não apagam fatos nem inventam zeros. Não se somam snapshots entre si. A conciliação é recalculada sobre os fatos do período e mantém conversões fracionadas e métricas ponderadas. O câmbio usa os registros diários armazenados, sem aplicar a cotação atual a todo o histórico.

GET /report e /catalog leem o banco após a inicialização do catálogo. Alterar datas dentro da cobertura não faz consultas Google. POST /ensure importa somente dias ausentes, com intervalo de segurança nas novas tentativas. O botão Atualizar agora força uma coleta opcional e salva uma versão histórica; as coletas automáticas guardam apenas um resumo de execução em roi_runs. O seletor Dados atuais (banco de dados) é a visualização padrão. Relatórios legados são preservados sem conversão aproximada em fatos; os dados diários são importados das fontes oficiais. Períodos de até 93 dias podem ser solicitados; fora dos 30 dias iniciais, a primeira consulta importa os dias faltantes.

Antes de publicar: backup, aguardar gerações e roi_runs em execução, git pull como usuário da aplicação, testes e reinício do programa adstudio. Não é necessário novo banco, serviço, domínio ou dependência. Verifique o estado autenticado em /apps/roi/api/status e a cobertura em /apps/roi/api/report. Os testes cobrem idempotência, falhas preservando dados, ausência de zeros fictícios, consultas sem chamadas externas e agendamento sem sobreposição.

## Histórico manual por campanha

O relatório individual de campanha inclui Histórico de alterações após os resultados diários. Tipo, descrição (até 4.000 caracteres) e data do evento ficam em roi_campaign_changes, isolados pela conta Google Ads e ID da campanha. O histórico abrange todas as datas, independentemente do período financeiro e do site selecionado; registros podem ser editados. Trata-se de documentação manual dos ajustes realizados nas plataformas, sem operações de alteração no Google Ads ou Ad Manager. As APIs autenticadas GET/POST /apps/roi/api/campaign-changes validam escopo e conta no catálogo; POST exige mesma origem. IDs enviados pelo formulário tornam a repetição do mesmo envio idempotente. O módulo servidor não é público; campaign-changes.js é autorizado explicitamente como arquivo público. A tabela preserva created/updated e oferece remoção lógica via API, sem apagar o registro original do banco. Não se modificam snapshots, métricas, regras ou o agendador.

## Edição de orçamento no ROI

Os botões Orçamento na lista de campanhas e Alterar orçamento no relatório individual abrem orçamento atual consultado diretamente no Google Ads. Valor absoluto ou aumento percentual (arredondado a centavos) é validado no servidor, na moeda original da conta. DAILY altera somente amount_micros; CUSTOM_PERIOD altera somente total_amount_micros. Nenhuma mudança de lance, CPA, anúncio, status ou URL é enviada. A revisão usa validateOnly=true; o envio real exige uma segunda ação explícita na interface. Os valores atuais e todas as campanhas não removidas vinculadas ao mesmo recurso são consultados novamente antes de enviar. Mudanças desde a revisão ou confirmação expirada (10 minutos) exigem nova revisão. Orçamento compartilhado exige confirmação de todas as campanhas listadas e gera um registro automático no histórico de cada campanha afetada.

roi_budget_operations guarda revisão, valor anterior/novo em micros, moeda, modo, campanhas afetadas, estado e timestamps. Um índice exclusivo impede envios simultâneos para o mesmo orçamento; a confirmação é idempotente por operação. Antes da chamada real o estado SENDING é persistido. Resposta incerta, timeout ou reinício durante envio preserva UNKNOWN e bloqueia novos envios naquele orçamento, sem repetição automática. Conferir o histórico e orçamento no Google Ads antes de resolver administrativamente uma operação UNKNOWN. Erros definitivos ficam FAILED. O sucesso confirmado e os registros de auditoria são gravados na mesma transação local. roi_campaign_changes recebe source=google_ads e budget_operation; esses registros não podem ser editados ou removidos pelo formulário/API manual. Valores e câmbio dos relatórios financeiros permanecem históricos.

Rotas autenticadas: GET /budget, GET /budget-operation, POST /budget-preview e POST /budget-apply sob /apps/roi/api. Escritas exigem mesma origem. Recursos, moeda, valores e campanhas afetadas são determinados pelo servidor, sem aceitar resourceName do navegador. budget-editor.js é público na allowlist; budgets.mjs permanece privado. Antes de reiniciar, também verificar roi_budget_operations.status IN (CHECKING,SENDING), além dos trabalhos anteriores. Testes usam Google simulado para aplicar; conferência real de produção deve se limitar à leitura e validação enquanto nenhum valor real foi autorizado pelo usuário.

## Card de alterações recentes

Na lista geral de campanhas ROI, o ícone i ao lado do nome abre por mouse, foco de teclado ou toque um card com registros dos últimos sete dias de calendário, incluindo hoje em America/Sao_Paulo. O recorte usa a data da alteração, independente do filtro financeiro atual. A consulta autenticada GET /apps/roi/api/campaign-changes?account=...&campaign=...&recent=7 lê somente SQLite, respeita conta/campanha, exclui registros removidos e futuros e não chama APIs Google. Conteúdo é inserido como texto, preservando proteção contra HTML em descrições. O card usa a camada superior do navegador para não ser cortado pela tabela, fecha por Escape ou clique externo e permite passar o cursor para ler seu conteúdo. Cache em memória de 30 segundos por campanha é invalidado ao registrar ou aplicar alterações no painel. Registros manuais e source=google_ads são exibidos; o card não importa alterações feitas externamente ao painel. recent-changes.js foi adicionado à allowlist pública.

## Valor do orçamento na lista ROI

O botão de orçamento na linha da campanha mostra o valor na moeda da conta e o período (/dia ou total). GET /apps/roi/api/campaign-budgets?accounts=... consulta campanhas em lote por conta, com até três contas em paralelo, e guarda os valores em roi_campaign_budgets. roi_budget_catalog controla validade de 30 minutos, deduplicação de consultas simultâneas e nova tentativa após um minuto em caso de falha. A primeira leitura carrega sem bloquear a tabela financeira. Falhas preservam valores anteriores, identificados no título do botão; sem dado válido, aparece um traço, sem inventar orçamento zero. A consulta modal e a alteração confirmada atualizam o cache das campanhas afetadas; a resposta confirmada também atualiza imediatamente os botões visíveis, incluindo orçamento compartilhado. Uma consulta em lote iniciada antes de uma atualização não sobrescreve valores mais recentes. Os valores operacionais são atuais em relação à última consulta, independentes do período financeiro ou snapshot; a confirmação sempre consulta o Google novamente.

## Menu Redes GAM

A página privada /apps/roi/redes mostra as redes identificadas para a conta de serviço: nome, código, moeda, fuso, acesso identificado e seleção nas coletas de ROI. O menu aparece no topo da sidebar com a quantidade de redes disponíveis. A página consulta o catálogo local; Atualizar conexões executa POST autenticado /apps/roi/api/networks/refresh, com mesma origem, e atualiza somente a lista GAM. Não consulta o Google Ads nem altera roi_settings. A descoberta preserva redes selecionadas que desapareceram da API, marcando acesso a revisar; falha total preserva o catálogo anterior. Uma rede recém-descoberta não é incluída automaticamente no ROI. Configurar fontes do relatório leva à seleção já existente, e a inclusão explícita pelo usuário aciona a importação dos períodos ausentes. A página de conexões não inicia importação financeira ao abrir.

## Contas e pagamentos

Página privada /apps/roi/pagamentos, no menu Contas e pagamentos. GET /apps/roi/api/payments lê o catálogo e o cache SQLite sem consultar Google. Atualizar perfis usa POST /payments/refresh, exige sessão e mesma origem e inicia consulta em segundo plano com três fontes simultâneas e execução única por processo. Google Ads lê somente billing_setup com o MCC do catálogo, guardando perfil, conta de pagamentos, status e vigências sem escolher arbitrariamente um perfil atual. GAM usa relatório REST oculto com PAYMENT_PROFILE_ID e PAYMENT_PROFILE_NAME nos últimos 30 dias; essas dimensões podem não estar autorizadas e não comprovam o cadastro de recebimento da rede. O relatório oculto é reutilizado por rede. Falhas preservam dados válidos e mostram a indisponibilidade, sem afirmar ausência de perfil. Tabelas próprias roi_payment_profiles e roi_payment_reports; não altera faturamento, campanhas, fontes do ROI ou agendamento. A página oferece busca, plataforma, resultado e progresso; não inicia consulta financeira ao abrir. payments.js é o único novo arquivo público autorizado; payments.mjs permanece privado.

O relatório de contas inclui Estado da conta, com filtro próprio: Ativa (ENABLED), Suspensa (SUSPENDED), Cancelada (CANCELED), Encerrada (CLOSED) e Não confirmado. roi_account_status armazena estado, data da última confirmação, tentativa e falha separadamente dos perfis de pagamento. Atualizar contas consulta customer_client em lotes por MCC (incluindo estados cancelados/encerrados) e customer nos acessos diretos. Uma falha no faturamento não altera o estado confirmado; uma falha de estado preserva o último valor com aviso. Não se infere suspensão por falta de acesso. O estado é atual na data indicada, independente do período financeiro. GAM mostra Não se aplica, pois a classificação consultada é exclusiva do Google Ads.

Períodos padrão: a abertura da lista geral de campanhas ou por site usa Hoje; o clique no nome de uma campanha abre Últimos 7 dias incluindo hoje. Os links de detalhe em dados atuais não herdam o período da lista. Datas explícitas na URL continuam respeitadas, com identificação dos presets Hoje/7 dias quando correspondem às datas atuais. Navegação interna e voltar/avançar restauram o período da URL e recarregam o relatório do banco quando muda o escopo. O padrão usa calendário America/Sao_Paulo. Snapshots históricos mantêm seu período.

No cabeçalho da campanha específica, o ID abre o Google Ads pelo mesmo resolvedor autenticado de OCID da lista; o domínio na linha de metadados abre a URL final da campanha. Os botões separados foram removidos; o ajuste de orçamento é aberto por um ícone de lápis após os links na mesma linha de metadados. O ícone preserva a validação, confirmação e histórico existentes e continua oculto para leitores. URLs finais são deduplicadas sobre as linhas da campanha selecionada, validadas como HTTP/HTTPS sem credenciais e abertas em outra aba com noopener/noreferrer. Quando há múltiplos destinos, cada um ganha um link numerado. Sem URL final disponível não se inventa destino pelo domínio do site.

Cabeçalhos dos relatórios gerais e individuais permanecem visíveis durante a rolagem da página. sticky-report.js acompanha o cabeçalho original e projeta uma cópia visual fixa, alinhada às larguras das colunas e à rolagem horizontal existente; não cria uma rolagem vertical interna. A cópia aparece apenas enquanto a tabela está na tela, sai no final dela e replica os cliques de ordenação no cabeçalho original. Alterações de colunas, ordenação, largura, sidebar e navegação atualizam ou ocultam a cópia; aria-hidden evita repetir o cabeçalho para leitores de tela.

## CPC Google Ads no ROI

A coleta de custos inclui metrics.clicks e metrics.average_cpc para campanha, anúncio e grupo de recursos PMax. ads_metrics guarda cliques e CPC nativo convertido de micros, com reconciliação do detalhamento por cliques além de conversões/interações. ads_cpc é agregado por soma(CPC nativo × cliques × câmbio diário) / soma(cliques), separado de cpc (GAM). Sem cliques, câmbio ou base histórica disponível, mostra traço; não usa interações como substituto de cliques. Ordem dos relatórios de campanha e diários: Custo, Receita, Lucro, ROI, eCPM, PMR, CPC GAM, Taxa de conversão, Custo / conversão, CPC Google Ads. Rodapés e CSV seguem as mesmas métricas/ordem. Snapshots antigos permanecem imutáveis; a coleta automática atualiza o banco diário.

## Briefing opcional e configuração por prompt

Todos os campos do briefing podem ficar vazios ao salvar ou gerar. O prompt é destacado e a IA retorna configuração e materiais para revisão. validate(payload,false) aceita rascunhos parciais; validate(payload,true) exige a configuração necessária ao Google antes de validar/publicar. A IA não ganha permissão para publicar: continuam validateOnly, revisão e criação pausada, com idempotência e estado UNKNOWN preservados. Orçamento e conta ausentes não são inventados; podem ser definidos pelo prompt ou na revisão. Contas inferidas do prompt são resolvidas localmente contra os acessos habilitados, por ID ou nome exato sem ambiguidade. A conta de um rascunho já vinculado continua imutável. Conteúdo de página é tratado como dado não confiável e não pode escolher conta, orçamento ou estratégia. A leitura da página só ocorre com URL válida disponível e falhas viram pendência de revisão.

Lances: legado com CPC informado mantém CPC manual; sem CPC, a configuração final pode usar Maximizar cliques (targetSpend) sem teto. MAXIMIZE_CONVERSIONS usa maximizeConversions, com target_cpa opcional em micros; não envia CPC ao grupo. MANUAL_CPC requer lance somente na validação final. Teto opcional de Maximizar cliques vai em targetSpend.cpcBidCeilingMicros. Propostas ficam visíveis nos campos e resumo antes da criação. Formatos suportados continuam Pesquisa/Display; não se converte PMax/Demand Gen silenciosamente. Chaves, histórico e imagens existentes permanecem no armazenamento compartilhado. Testes usam IA e Google simulados e não criam campanhas reais.

## Tipo de campanha no ROI

A etiqueta ao lado do ID usa campaign.advertising_channel_type do Google Ads (Pesquisa, PMax, Display, Geração de demanda e demais formatos). campaign_type acompanha os fatos diários e as linhas conciliadas. Para registros antigos, a consulta autenticada de orçamentos já existente também atualiza o tipo em roi_campaign_budgets, sem sincronizar novamente as métricas. O cache antigo sem esse campo é atualizado uma vez, preservando a janela de 30 minutos e o recuo de um minuto em falhas. Não se deduz formato pelo nome da campanha; sem informação aparece Não informado. Nenhuma campanha ou orçamento é alterado por essa consulta.

## Usuários e permissões de leitura

/usuarios é exclusivo do administrador e aparece no dashboard e no menu ROI. Não há cadastro público nem envio de convite por e-mail. O administrador define nome, e-mail, senha inicial (mínimo de 14 caracteres), estado e permissões. Uma permissão libera uma conta inteira, incluindo campanhas futuras, ou IDs específicos daquela conta. O usuário reader abre diretamente /apps/roi/ após login. Não recebe acesso a criativos, criação, pagamentos, redes, conciliação, fontes ou administração. Bloquear, alterar a senha ou salvar permissões incrementa a revisão e invalida as sessões anteriores imediatamente; é necessário entrar novamente. Senhas são armazenadas apenas como hash scrypt, nunca devolvidas pela API. workspace_users e workspace_user_audit são tabelas próprias no SQLite, incluídas nos backups existentes; o administrador e as sessões administrativas atuais são preservados. Não criar usuários reais de teste em produção.

O servidor consulta a identidade e revisão a cada requisição. A API de leitura usa uma lista explícita de endpoints, bloqueia todas as alterações e snapshots e filtra catálogo, orçamentos e histórico por conta + campanha. Relatórios são conciliados globalmente antes de filtrar as linhas autorizadas, mantendo ambiguidades de UTM e critérios de comparabilidade. Totais, sites e cobertura são recalculados apenas sobre essas linhas; pendências globais, candidatos, regras, avisos internos, fontes não autorizadas e snapshots não são enviados ao leitor. CSV e gráficos usam exclusivamente a resposta filtrada. O relatório usa as fontes configuradas pelo administrador e dados armazenados; o leitor pode recarregar e filtrar datas, mas não iniciar importação nem alterar fontes. Sem permissões ou sem dados importados, nenhum dado alheio é usado como substituto.

Validação: node --test, incluindo testes de acesso direto e APIs de outras aplicações, IDs de campanhas de outra conta, UTM ambígua, totais/site, orçamento compartilhado, usuário sem permissões, alteração de senha, bloqueio, sessão revogada, persistência, controle de origem, conflitos de revisão e ausência de mutações Google Ads.

## Alterações por dia no relatório individual

A tabela diária exibe um ícone i ao lado da data somente quando o histórico autorizado da conta + campanha contém registros naquela data. O popover existente aceita data exata e mostra todos os tipos/descrições do dia, inclusive registros automáticos de orçamento e períodos anteriores aos últimos sete dias. A lista geral de campanhas mantém a janela de sete dias. O histórico já carregado alimenta os ícones e o cache do popover; salvar ou editar um registro, ou concluir um ajuste de orçamento, atualiza a tabela. Não altera métricas, CSV, escopo ou permissões. Descrições continuam renderizadas por textContent. O mesmo botão aceita mouse, foco de teclado e toque/clique; Escape e o botão de fechar encerram o card.

O preset Último mês nos relatórios ROI e Google Ads usa o mês civil anterior completo no fuso America/Sao_Paulo, incluindo virada de ano e fevereiro bissexto. No ROI, URLs com esse período preservam o nome do filtro ao recarregar. Não equivale à janela móvel de 30 dias.

A lupa no cabeçalho Nome da campanha abre a barra de pesquisa acima da tabela no ROI geral e por site. O campo filtra os dados já autorizados/carregados, preservando período e site; a ordenação do nome segue independente. Limpar restaura as linhas e mantém o campo aberto. Fechar ou Escape limpa o termo e devolve o foco à lupa. O cabeçalho fixo encaminha a ação à mesma pesquisa. O rodapé e o CSV usam as linhas filtradas.

## Análise diária de campanhas por IA

O bloco da campanha específica salva uma análise de ontem por conta + campanha + dia nas tabelas próprias roi_campaign_analyses e roi_analysis_settings. Usa o provedor/modelo de texto configurado no criador Google Ads e o cofre de chaves compartilhado. Envia apenas métricas da campanha inteira (todos os sites), oito dias de dados conciliados e até 100 registros do histórico do painel, sem credencial Google nem dados de outras campanhas. O relatório é independente dos filtros visuais e preserva a entrada/modelo/data para auditoria. Texto é renderizado por textContent. Nenhuma mutação Google Ads é feita.

A geração diária é opt-in por campanha pelo administrador, inicia a partir das 8h de Brasília e aguarda dados completos e coletados no dia atual para ontem. Executa uma análise de cada vez; concluídas não são cobradas novamente no mesmo dia. Falhas/interrupções não são repetidas automaticamente; o administrador pode tentar novamente explicitamente. Sem chave ou fontes completas, aguarda configuração/coleta. O serviço não faz retroativo automático. Dados podem ser revisados posteriormente pelas fontes, sem reescrever a análise salva. Leitores veem apenas análises prontas ou o estado das campanhas autorizadas e não geram nem alteram a automação.

Antes de reiniciar, confira também roi_campaign_analyses.status='running' e aguarde a conclusão. Uma interrupção é registrada como erro, preservando histórico e sem novo envio automático. Testes usam provedor simulado, sem créditos reais.

## Identificação de site com divergência de custos

Quando o total da campanha difere dos anúncios/grupos de recursos, o coletor consulta as URLs de todas as unidades configuradas, incluindo as sem tráfego. Se todos os destinos configurados e observados tiverem um único domínio registrável, mantém esse site e grava o total e as métricas autoritativas da campanha uma única vez. Preserva URLs e UTMs resolvidas, custo do detalhamento e diferença para auditoria. Não rateia a diferença nem soma total e detalhes. A consulta é agrupada por conta e só ocorre quando necessária; falha, URL ausente/inválida ou múltiplos domínios mantém o custo sem site. Variações de página/UTM no mesmo domínio não são sites diferentes. A identificação usa a configuração disponível na coleta, sem inferir domínio pelo nome da campanha. Dados diários são corrigidos por nova coleta normal; snapshots antigos permanecem preservados.

## ROI por placement em campanhas Display

O bloco na página da campanha Display usa o período exibido, soma todos os sites de destino e não é somado aos indicadores de campanha. Consulta group_placement_view por conta + campanha + data e cruza com utm_content no formato ID_da_campanha_placement, enviado como chave-valor ao GAM. Não altera tags nem URLs das campanhas. Placements de sites são agrupados pelo domínio registrável (com sufixos privados preservados): subdomínios, caminhos e parâmetros da mesma origem somam custo e receita em uma única linha. Os fatos brutos continuam preservados, e a leitura recalcula as chaves dos caches antigos, sem nova coleta. Essa regra não altera a separação por subdomínio dos sites de destino das campanhas. A primeira versão concilia automaticamente placements de sites; outros formatos permanecem separados sem ROI inferido.

Tabelas próprias: roi_placement_days (dados diários de Ads e GAM), roi_placement_jobs e roi_placement_subscriptions. O cache GAM é compartilhado por rede e dia para evitar relatórios repetidos, mas cada resposta contém somente a campanha autorizada. GET é local; POST /placements/ensure importa/renova o cache e /placements/refresh solicita atualização explícita. POST exige administrador, sessão e origem; leitores só consultam campanhas autorizadas e não disparam coletas. Metadados globais de rede e fatos de outras campanhas não são devolvidos aos leitores. Registros Ads confirmam a propriedade da campanha antes de liberar sua receita cacheada.

A primeira abertura pelo administrador registra a campanha para revisão automática dos últimos sete dias a cada 30 minutos quando ROI_AUTO_SYNC está habilitado. Períodos históricos usam cache diário com validade maior; imports são feitos em lotes de até sete dias para limitar o volume dos relatórios. Apenas uma coleta de placements é executada por vez. Falhas preservam os dados válidos e impedem lucro/ROI até a recuperação; sem câmbio, fuso compatível ou correspondência, métricas monetárias permanecem pendentes. Diferença de custo entre campanha e placements aparece na cobertura, sem rateio. Receita de utm_content que exceder significativamente o utm_campaign dispara aviso e bloqueia ROI para revisão de possível sobreposição. Não há dados fabricados para canais Other, origens vazias ou valores truncados.

Antes de reiniciar, aguarde também roi_placement_jobs.status='running'. Testes de placements usam dados simulados e cobrem extração da chave, granularidade, câmbio, duplicidade, pendências, cache, falhas, origem e permissões por campanha.

## Grade de ROI diário por site

O ícone de grade ao lado da lupa no cabeçalho Nome da campanha abre um diálogo com campanhas nas linhas e dez datas nas colunas, incluindo a data final do relatório da página. Usa o banco atual e a fórmula de ROI de mídia, com Revenue Share e imposto opcionais definidos em Redes GAM. Outras despesas operacionais não estão incluídas. Percentuais positivos/negativos recebem cores distintas, 0% é preservado e pendências não viram zero. O cabeçalho e a primeira coluna ficam fixos na rolagem da grade. Pesquisa, ordenação por nome/data, links para a campanha em cada dia e exportação CSV usam apenas as linhas autorizadas.

GET /apps/roi/api/roi-grid reconcilia globalmente cada dia separado antes de filtrar por site e permissões de conta/campanha. Assim, um dia sem coleta não apaga os dias completos, e permissões restritas não tornam UTMs ambíguas artificialmente únicas. Sem atividade, sem vínculo, falha de fonte, câmbio, fuso e custo zero ficam identificados. POST /roi-grid/ensure importa somente dias ausentes usando a fila de coleta existente, sem alterar a seleção de fontes; exige administrador, sessão e origem correta. Leitores consultam exclusivamente o banco e não iniciam importação. Não cria tabelas nem altera campanhas Google Ads.

A grade diária reutiliza os atalhos do relatório padrão: ícone de alterações dos últimos sete dias ao lado do nome e URLs finais seguras ao lado do ID Google Ads. As URLs são agregadas apenas após o filtro de site/permissões. O card compartilhado de alterações é colocado dentro do diálogo enquanto a grade está aberta para manter foco e interação no desktop e no celular, e retorna à página ao fechar. Não cria nova API nem amplia permissões.

## Revenue Share e imposto nos relatórios de ROI

Em `/apps/roi/redes`, o administrador define Revenue Share (0–100%) por rede, percentual geral de imposto, base (lucro diário positivo após share/custo Ads ou receita após share), e habilita cada desconto e a chave geral. O padrão inicial é desativado, sem percentuais presumidos. Salvar exige sessão de administrador, JSON e origem correta; a revisão evita sobrescrever alterações feitas em outra sessão. `roi_deduction_settings` guarda a configuração e `roi_deduction_audit` o autor, data e histórico. Não altera `roi_settings`, campanhas, fontes, credenciais ou fatos brutos.

O cálculo é uma projeção na leitura, inclusive sobre snapshots, sem regravar os valores originais. Receita exibida = receita GAM bruta − Revenue Share − imposto. Lucro = receita exibida − custo Ads; ROI = lucro/custo. O imposto na base de lucro é calculado por campanha/site/dia, somente sobre lucro positivo; prejuízo de outro dia não é compensado. Os períodos somam os valores diários. Desativar restaura os valores originais imediatamente, sem coleta externa. Só cadastrar percentuais ainda não descontados no GAM.

Abrange campanhas, sites, dias, cartões, gráficos, CSV, grade de dez dias, leitores e placements. Nos placements, o imposto sobre lucro é alocado pela receita usando a taxa efetiva da campanha/site/dia, preservando o total da campanha em vez de tributar isoladamente cada placement lucrativo. A validação de sobreposição continua comparando receitas brutas. Sem base diária segura, imposto/lucro/ROI ficam pendentes. eCPM e CPC GAM são métricas nativas brutas; a receita líquida e os descontos aparecem na dica da célula de receita. Configuração resumida acompanha os resultados dos leitores, sem divulgar o mapa global de redes/percentuais. Novas análises IA registram as regras usadas e recebem valores já descontados; textos já salvos permanecem preservados.

Testes em `tests/roi-deductions.test.mjs` cobrem redes distintas, BRL/USD, dias positivos/negativos, aditividade, 100% share, custo zero, reversibilidade, fatos imutáveis, snapshots, grade, placements, revisão/auditoria, validação e acesso restrito.

## Período independente de placements

O bloco recolhível ROI por placement contém Hoje, Ontem, Últimos 7 dias (incluindo hoje) e Personalizado, com datas De/Até e Aplicar período. Os atalhos aplicam imediatamente; datas manuais aguardam aplicação. O calendário usa America/Sao_Paulo e rejeita futuro, inversão e mais de 93 dias. Inicialmente acompanha o relatório principal; após uma escolha local, mudanças/coletas do relatório principal não sobrescrevem o período dos placements. Trocar de campanha ou recarregar a página restaura o período inicial. Tabela, totais, cobertura, coleta e CSV usam o mesmo escopo de placements.

Não altera as APIs nem amplia permissões: leitores apenas consultam o cache autorizado. Administradores podem importar dias ausentes pelas rotas existentes. Respostas antigas são descartadas ao trocar datas; se uma coleta de outro período estiver ativa, o bloco aguarda e solicita o novo intervalo quando ela terminar. Falhas de fontes preservam as regras de cobertura e indisponibilidade de ROI. Testes de calendário cobrem meia-noite de Brasília, virada de ano, limites e datas inválidas.

## Placements em Geração de Demanda

O bloco e o coletor aceitam `DISPLAY` e `DEMAND_GEN`. A verificação de tipo ocorre nos metadados da API, na seleção da fila e na validação de propriedade do cache; a conciliação mantém campanha + placement + utm_content. A coleta continua usando `group_placement_view` e os totais da campanha separados, sem ratear custo entre sites/YouTube/aplicativos. Uma campanha Demand Gen sem linhas detalhadas pode apresentar receita sem custo ou nenhum placement; lucro e ROI não são inventados. Pesquisa, PMax e demais tipos continuam fora deste módulo. Datas independentes, descontos e permissões de leitores permanecem iguais. O teste de Demand Gen cobre coleta, cache, receita GAM, lucro e bloqueio de tipos não suportados.

## Blocos recolhíveis de histórico e IA

Histórico de alterações e Análise diária por IA usam `details/summary`, com seta, teclado e o mesmo estilo do ROI por placement. Começam fechados ao abrir/trocar de campanha; atualizações na mesma campanha preservam a escolha de expansão. Os formulários, dados e permissões permanecem dentro dos blocos, e recolher não inicia nem interrompe gerações de IA ou coletas.

## Grade diária de placements

O ícone de grade junto à pesquisa do bloco ROI por placement abre um diálogo, sem nova página, com canais nas linhas e dez dias até a data final do filtro local nas colunas. Exibe ROI (%) ou lucro (BRL), pesquisa, ordenação por nome/data, cabeçalho/primeira coluna fixos, detalhes de custo/receita/lucro/ROI ao passar o mouse ou tocar e exportação CSV com todas as métricas diárias. Usa a campanha inteira, incluindo todos os sites, como o bloco de origem. Datas e exportação do relatório principal não mudam.

GET `/apps/roi/api/placement-grid?account=...&campaign=...&end=...` compõe dez leituras diárias do cache de placements, reaproveitando a conciliação e os descontos por campanha/site/dia. Não consulta provedores nem soma médias de ROI. Une canais pela chave canônica e inclui placements ativos em qualquer dia. Custo zero preserva lucro e deixa ROI indefinido; ausência de utm_content, falhas, incompatibilidades e dias sem atividade permanecem identificados, sem rateio ou zeros fabricados.

POST `/apps/roi/api/placement-grid/ensure` valida o escopo de dez dias e usa a fila existente de placements para importar o que estiver ausente/desatualizado. Exige administrador, sessão e origem válida. Leitores podem consultar somente campanhas autorizadas e não iniciam coletas. O diálogo aguarda uma coleta em andamento antes de solicitar os dias restantes; fechar invalida respostas pendentes. Não cria tabelas, altera campanhas ou expõe arquivos privados. O novo módulo público `placement-grid.js` está na lista explícita de arquivos servidos. Testes em `tests/roi-placement-grid.test.mjs` cobrem datas, sinais, ausências, descontos, cache sem chamadas externas e isolamento de permissões.

## Grupos de WhatsApp (monitor de crescimento)

Rotas privadas (somente administrador), com menu lateral Grupos / Agrupamentos / Números conectados: `/apps/grupos/numeros` (cadastro e QR Code dos números), `/apps/grupos/agrupamentos` e `/apps/grupos/agrupamento?id=<n>` (nichos que reúnem grupos; ver "Agrupamentos" abaixo; API em `/apps/grupos/api/clusters`) e `/apps/grupos/` (lista, com filtros Grupos [todos / sou administrador / não sou administrador], Número, Agrupamento [todos / sem agrupamento / um deles, `cluster=all|none|<id>` na API] e Dia [hoje, ontem ou data escolhida, até 365 dias atrás], Período, pesquisa por nome sem acento/maiúsculas e ordenação por coluna, feitas no navegador), `/apps/grupos/grupo?account=<id>&id=<grupo>&days=<n>` (página própria de análise do grupo) e `/apps/grupos/api/*` (summary [`days`, `account`, `admin=all|yes|no`, `date=today|yesterday|AAAA-MM-DD` (entradas/saídas/saldos terminam nesse dia; membros = tamanho ao fim dele, a partir de `wpp_daily_size`)], group, accounts, accounts/:id/command, accounts/:id/rename; POST e DELETE de accounts). Reutiliza a sessão do workspace; POSTs exigem a origem da aplicação; leitores de ROI/Finanças recebem 403. Apenas `app.js` e `style.css` são públicos. HTML privado, `api.mjs`, `schema.mjs`, `tracker.mjs` e a pasta `collector/` nunca são servidos.

A aplicação é **somente leitura**: não envia mensagens. Registra entradas e saídas dos grupos e o tamanho diário (calendário America/Sao_Paulo), **por número de WhatsApp**, nas tabelas próprias `wpp_accounts`, `wpp_groups`, `wpp_members`, `wpp_events`, `wpp_daily_size` e `wpp_collector` (heartbeat do processo), criadas de forma aditiva no SQLite existente (entram no backup habitual). Telefones são mascarados na API.

### Dois processos

1. **Servidor web (`adstudio`)**: já existente; apenas lê as tabelas. Nenhuma variável nova.
2. **Coletor (`adstudio-grupos`)**: processo Node separado (Baileys 7), para que uma falha do WhatsApp nunca derrube o estúdio. Mantém uma conexão por número cadastrado (até 10), grava no mesmo SQLite (WAL, `busy_timeout`) e publica no banco o QR Code e o estado de cada número, além de um heartbeat de 15 s. A cada 5 s verifica números novos, removidos e comandos do painel. O painel mostra "Coletor desligado" quando o heartbeat tem mais de 90 s. Reconexões usam espera crescente (4 s até 60 s).

O coletor tem dependências próprias (`apps/grupos/collector/package.json`), sem alterar o `package.json` principal:

```sh
cd /home/YSS5v8CvMVTud6Ve/apparkaconteudocom/public_html/apps/grupos/collector
runuser -u YSS5v8CvMVTud6Ve -- env PATH=/opt/adstudio-node/bin:$PATH npm ci
```

Supervisor (arquivo novo `/etc/supervisor/conf.d/adstudio-grupos.conf`; não altera o programa `adstudio`). Confira o `adstudio.conf` existente e mantenha o mesmo usuário e diretório:

```ini
[program:adstudio-grupos]
command=/opt/adstudio-node/bin/node --disable-warning=ExperimentalWarning apps/grupos/collector/collector.mjs
directory=/home/YSS5v8CvMVTud6Ve/apparkaconteudocom/public_html
user=YSS5v8CvMVTud6Ve
environment=DATA_DIR="/home/YSS5v8CvMVTud6Ve/apparkaconteudocom/data"
autostart=true
autorestart=true
startretries=10
stopsignal=TERM
stopwaitsecs=10
stdout_logfile=/var/log/adstudio-grupos.log
stderr_logfile=/var/log/adstudio-grupos.err.log
```

Depois: `supervisorctl reread && supervisorctl update && supervisorctl status adstudio-grupos`. O coletor não lê `runtime.env` nem `STORAGE_SECRET`; precisa apenas de `DATA_DIR`.

### Vários números

Em `/apps/grupos/numeros` (menu "Números conectados"), **+ Adicionar número** cadastra um número (nome livre, até 40 caracteres, sem repetir) e o QR Code dele aparece no cartão correspondente (WhatsApp → Aparelhos conectados → Conectar um aparelho). Na tela Grupos (`/apps/grupos/`), a tabela sempre mostra a coluna Número (a que número cada grupo pertence) e o seletor **Número** filtra a tabela e os totais; o link "Ver os grupos deste número" da tela de números abre a lista já filtrada (`?account=<id>`). Um grupo em que dois números estejam aparece uma vez para cada número, marcado "em mais de um número", e os totais gerais contam esse grupo uma só vez (vale a cópia de maior tamanho). Cada número tem **Sincronizar agora**, **Desvincular**, **Renomear** e **Remover**.

As sessões ficam em `DATA_DIR/grupos-auth/<id do número>/` (permissão do usuário da aplicação; **dão acesso total às contas de WhatsApp**: nunca no Git e fora do backup oficial, que cobre só o SQLite e o `runtime.env`). **Remover** arquiva o número: o coletor desconecta o aparelho, apaga a sessão e o número some das listas e dos totais; o histórico permanece no banco. Se o WhatsApp encerrar uma sessão, o coletor apaga a pasta daquele número e gera um novo QR.

### Agrupamentos

Um agrupamento é um nicho (ex.: "Off-grid solar") que reúne vários grupos de WhatsApp, de qualquer número. Tabelas `wpp_clusters` (ID autoincremental, nome único sem diferenciar maiúsculas, até 40 caracteres, máximo 200) e `wpp_cluster_groups` (um grupo pertence a **no máximo um** agrupamento; a chave é o ID do grupo do WhatsApp, então o mesmo grupo em dois números conta uma vez). Em `/apps/grupos/agrupamentos` cria-se o agrupamento (já abre a página dele) e veem-se, por agrupamento, grupos, membros, entradas/saídas do dia, saldo de 7 dias e do período (mesmos seletores Dia hoje/ontem e Período). Na página do agrupamento pesquisa-se por nome, marca-se "selecionar todos os resultados" e adiciona-se em lote (até 500 por vez); grupos de outro agrupamento são movidos depois de confirmação. Excluir um agrupamento só solta os grupos. O ID é a chave do vínculo com as campanhas do Meta (veja "Campanhas"). Totais não repetem um grupo presente em mais de um número. A criação das tabelas é aditiva (`ensureSchema`); não exige parar o coletor.

### Campanhas (Meta, somente leitura)

`/apps/grupos/campanhas` lista as campanhas da conta de anúncios (status, gasto e leads do dia e do período, custo por lead) e permite ligar cada uma a **um** agrupamento (ou deixar sem). Várias campanhas podem apontar para o mesmo agrupamento; excluir o agrupamento solta as campanhas. Tabela `wpp_campaign_links` (campanha → agrupamento; criada de forma aditiva). O nome da campanha abre `/apps/grupos/campanha?id=<id>`: gasto, leads (evento Lead do pixel) e custo por lead da campanha e, se houver agrupamento, as entradas e saídas reais dos grupos dele dia a dia, saldo, custo por entrada, custo por membro que ficou e entradas ÷ leads (quando o agrupamento recebe várias campanhas, custos e razão usam o gasto e os leads somados delas). A página do agrupamento lista as campanhas ligadas.

Configuração em `runtime.env` (o servidor só **lê** da Meta; o app nunca cria, pausa nem altera campanhas): `META_ACCESS_TOKEN` (token do usuário do sistema; é um segredo, mantenha o arquivo com as mesmas permissões restritas de hoje), `META_AD_ACCOUNT` (ex.: `act_1541281364387819`) e, opcionalmente, `META_API_VERSION` (padrão `v24.0`). Sem elas a tela avisa que a Meta não está conectada e o resto do app não é afetado. Depois de editar o arquivo: `supervisorctl restart adstudio` (o coletor não usa essas variáveis). As consultas ficam em cache por 5 minutos (o botão "Atualizar da Meta" busca de novo, no máximo uma vez por minuto) e erros da Meta aparecem como aviso, sem expor o token. Os dias da Meta seguem o fuso da conta de anúncios; os do WhatsApp, o de São Paulo. Uma conta de anúncios por servidor.

**Migração da versão 1 (um número):** ao iniciar, o servidor e o coletor convertem os dados antigos para o número "Número 1" (`ensureSchema`, transacional e idempotente) e o coletor move a sessão de `grupos-auth/` para `grupos-auth/1/`, sem novo QR. Na publicação, **pare `adstudio-grupos` antes do `git pull`** e inicie-o depois de reiniciar o `adstudio`, para que a migração seja feita só pelo código novo.

Os números começam no dia da vinculação: o WhatsApp não informa o histórico anterior. Entradas e saídas ao vivo têm hora exata; as percebidas na conferência (a cada 30 min, `GRUPOS_SYNC_MINUTES`) aparecem como "detectado". Use de preferência números dedicados e poucos por VPS (cada conexão usa cerca de 50 a 100 MB): o uso de clientes não oficiais pode levar ao bloqueio da conta.

### Publicar

Mesmo fluxo da seção "Atualizar a instalação existente": backup, `git pull --ff-only`, `npm ci` do projeto principal, `npm ci` do coletor (somente na primeira vez ou quando `collector/package-lock.json` mudar), `supervisorctl restart adstudio` e `supervisorctl restart adstudio-grupos`. Reiniciar o coletor só interrompe a coleta por alguns segundos; a reconexão é automática e a sessão é preservada. Verifique login, cartão no dashboard, `/apps/grupos/`, retorno por "Todas as aplicações" e o estúdio; sem sessão, a página redireciona a `/login` e as APIs respondem 401.

Testes: `node --test tests/grupos.test.mjs` (autenticação, permissões, arquivos privados, vários números, totais sem duplicar grupos, migração da versão 1, comandos por número, remoção, máscara de telefones e persistência após reinício). Não usam o WhatsApp.

## Saúde das campanhas (manual)

O menu /apps/roi/saude é exclusivo de administradores. A prévia consulta apenas o banco ROI e avalia sete dias completos, com comparação aos sete anteriores e até 30 dias para sequência de prejuízo. Configurações e exceções por conta/site ficam em roi_health_config; execuções e snapshots imutáveis ficam em roi_health_runs. Não há scheduler para este módulo. Os provedores OpenAI Responses e Anthropic Messages recebem JSON com evidências já calculadas; as chaves específicas roi-health-openai / roi-health-claude usam o armazenamento AES-GCM existente (OpenAI pode reutilizar a chave global). Saídas estruturadas são validadas; geração por lotes de até dez campanhas/sites, sem retentativa nem troca de provedor automáticas. Falhas preservam lotes concluídos, reinícios não repetem cobranças, e a mesma impressão de dados/regras/provedor reutiliza o resultado concluído. Recomendações não alteram campanhas. Amostras insuficientes, fontes com falha, moeda sem cotação, UTMs ambíguas e dias pendentes continuam explícitos. O botão Gerar é a única ação que envia dados ao provedor e consome créditos.

Placements horários: a opção `placements_hourly` inicia desativada e é independente da janela diária das 05h. Coleta somente hoje para Display/Demand Gen com gasto nas contas selecionadas, após o ciclo principal (ou por hora quando a coleta principal estiver desligada). A fila é sequencial; tentativas por campanha e rede são persistidas por ciclo, sem retentativa automática no mesmo ciclo. GAM é compartilhado por rede. Inclui custo total por grupo com uma consulta adicional `FROM ad_group` por campanha/período coletado, reutilizando moeda/fuso, placements e GAM da mesma coleta. O relatório por grupo seleciona o detalhamento mais recente por dia entre os registros dedicados e compartilhados. Falhas preservam o custo anterior e deixam o ROI do grupo pendente; não há retentativa extra no ciclo. Desativar impede novos trabalhos; uma coleta já em execução pode terminar.


## Importação manual por fonte e período

`/apps/roi/importacoes` e `/apps/roi/api/imports*` são exclusivos do administrador. A seleção de contas, redes e relatórios é independente de `roi_settings` e das automações. A página usa catálogo local, períodos de 30/60 dias incluindo hoje ou personalizado até 93 dias e prévia sem consultar provedores. O início é explícito. Campanhas/sites, placements/grupos Display e Demand Gen, Push e WhatsApp podem ser escolhidos separadamente. Custos vêm apenas das contas escolhidas; receitas apenas das redes escolhidas. Câmbio diário é atualizado ao final. Não importa CSV nem dispara IA, histórico de alterações ou operações em campanhas.

A tabela aditiva `roi_manual_imports` mantém ator, seleção, tarefas, datas, resultados e vínculo das repetições. Lotes de até sete dias são executados sequencialmente, sem retentativas automáticas. Placements e grupos consultam a conta inteira em cada lote, sem laço de consultas por campanha, gravando os caches diários existentes. GAM `utm_content` é compartilhado por rede; `utm_campaign`, Push e WhatsApp alimentam seus respectivos depósitos. A revisão pode retornar resultados parciais por ausência de chaves ou falhas de API, preservando dados bons. Parar cancela os lotes seguintes depois do lote em curso. Repetir somente falhas cria nova importação, sem consultar novamente os lotes bem-sucedidos. Reinício marca pendências como interrompidas e nunca as reenvia sozinho. Coletas automáticas aguardam a importação; novos comandos manuais concorrentes são recusados. A rotina não muda horários, fontes nem o relatório independente de Script.

## Datas das campanhas no ROI

O painel salva a criação confirmada por eventos `CREATE` de `CAMPAIGN` em `roi_campaign_dates`, independentemente das métricas e do período visualizado. O início vem de `campaign.start_date_time` na consulta de custos existente. A rotina consulta o histórico de criação uma vez por dia por conta durante a coleta principal de Ads ou uma importação manual de ROI. Falhas de metadados não invalidam os dados financeiros nem geram retentativas por hora. `roi_campaign_date_checks` registra a tentativa e eventuais falhas. Contas com mais de 10.000 eventos de criação na janela têm a consulta dividida em intervalos menores.

As datas confirmadas são preservadas após a janela de 30 dias do Google Ads; campanhas antigas sem evento utilizam o início, identificado como tal. Consultas aos relatórios não acionam chamadas adicionais ao Google Ads. A coluna Criação / início ordena pela criação confirmada e usa o início quando a criação não está disponível; registros sem ambas ficam no fim. O CSV exporta criação e início em campos separados no fuso da conta.

## Evolução por atualização das campanhas

`roi_campaign_updates` preserva observações do acumulado diário por conta, campanha e site, além da campanha inteira. A gravação acontece ao final do ciclo principal de ROI (agendado ou Atualizar agora), usando exclusivamente o banco local e os descontos vigentes. Não há coleta, agendamento ou chamada adicional aos provedores. Reimportações apenas históricas, importações separadas por fonte, consultas à tela e ciclos sem ambas as fontes não criam observações retroativas.

As fontes precisam ter sucesso dentro do mesmo ciclo; campanhas com UTMs compartilhadas exigem todos os candidatos Ads atualizados. Fontes incompletas não fabricam valores zero. O primeiro registro de cada dia é referência, sem variação. As comparações reiniciam quando mudam o escopo das fontes, atribuição, descontos ou câmbio efetivo. Revisões negativas são preservadas como diferenças assinadas, sem ROI da variação. Horários exibidos são de Brasília. As observações não são recalculadas após mudanças nas configurações.

O endpoint GET `/apps/roi/api/campaign-updates` consulta somente o banco, com as mesmas permissões de campanha do ROI. O bloco na campanha inicia recolhido e permite escolher o dia e recarregar o histórico local. Os dados começam a acumular na próxima coleta completa após a implantação; o painel anterior não guardava observações horárias para retroagir esse relatório. Os registros entram no backup SQLite habitual.

### ROI e chaves promovidas a dimensão personalizada no GAM

A coleta principal de `utm_campaign` usa `CUSTOM_CRITERIA` (Chaves-valor), inclusive quando o GAM informa `CUSTOM_DIMENSION`. Ao ativar uma dimensão personalizada no meio do dia, a consulta por essa dimensão não possui o histórico anterior à ativação. O relatório por Chaves-valor permanece disponível e mantém a associação anterior dos valores. O painel não altera a configuração de chaves do GAM: relatórios personalizados por hora continuam disponíveis no GAM. A correção vale para a coleta agendada e a importação manual de ROI; não troca os relatórios multidimensionais independentes de Push/WhatsApp.

Os fatos de receita principal guardam `report_mode`. A evolução por atualização considera essa origem em sua referência, evitando tratar receita histórica recuperada numa reimportação como desempenho de uma hora. Para corrigir o dia da alteração da chave, reimporte apenas ROI da rede afetada nesse dia. Datas em que o painel já havia coletado corretamente não precisam ser reimportadas.

A evolução por atualização também salva Custo/Conversão (Google Ads) e eCPM bruto (GAM) acumulados, em BRL. A agregação da campanha inteira usa os mesmos cálculos ponderados do relatório principal: conversões para Custo/Conversão, impressões para eCPM. A captura reutiliza os fatos já importados; não acrescenta consultas às APIs. Observações anteriores sem essas métricas retornam valores nulos e exibem travessão; não são preenchidas retroativamente com o dado atual do dia.


### Revisão histórica de placements e grupos

Com `placements_hourly` e `history` habilitados, após a revisão principal diária os placements e grupos revisam os mesmos últimos sete dias uma vez por campanha/dia, incluindo campanhas com gasto somente no histórico. A receita por utm_content é compartilhada por rede no lote. Tentativas persistem no SQLite e não se repetem no mesmo dia após reinício; falhas preservam os dados e avisos existentes. Os demais ciclos continuam coletando somente hoje. Períodos anteriores a essa janela continuam usando o histórico armazenado e podem ser corrigidos em Importações manuais.

O bloco de placements mostra o custo total do relatório principal, o custo incluído no ROI parcial e o custo fora do cálculo, sem ratear custos ou assumir receita zero para canais sem correspondência.


### Regra de preço da campanha

A tela de campanha registra manualmente preço mínimo, moeda (BRL/USD/EUR) e PMR desejado opcional, separados por Content, Interstitial e Reward, acima do histórico de alterações. Um preço em branco deixa o bloco não informado; zero é válido. Os registros persistem em `roi_campaign_pricing`, por conta/campanha, com revisão para detectar edições concorrentes. Cada mudança salva e seu evento de histórico são gravados na mesma transação. Eventos automáticos de regra de preço preservam antes/depois e não são editáveis pelo formulário genérico. Leitores autorizados somente consultam. Não altera GAM, consultas agendadas, receita ou cálculos de ROI. A tabela é criada de forma aditiva e segue o backup SQLite existente.


### Período da evolução por atualização

A leitura de `campaign-updates` aceita `start` e `end` (até 93 dias), preservando compatibilidade com `day`. Os filtros Hoje, Ontem, 7/14/30 dias incluindo hoje e personalizado consultam exclusivamente snapshots salvos. Cada linha traz seu dia; diferenças reiniciam diariamente e não cruzam dias sem registros. O histórico não é recriado a partir dos totais diários nem aciona APIs de provedores.
