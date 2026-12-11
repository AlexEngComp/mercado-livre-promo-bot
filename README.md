# Robô de promoções — O Melhor Preço

Posta promoções do Mercado Livre no grupo de WhatsApp **“o melhor preço”**, de hora em hora.

## O que o robô faz

- Busca ofertas no Mercado Livre em três focos — eletrônicos, produtos para carro e ferramentas (veja `queries` em `src/config.js`). **Modo padrão: raspagem da página de busca com o Chrome** (o mesmo Chrome que o robô do WhatsApp já usa). Não precisa de aplicativo nem de token do Mercado Livre
- Posta **todas as ofertas encontradas** (sem filtro de desconto — `minDiscountPercent: 0` em `src/config.js`), ordenadas pelo maior desconto primeiro. Quando há desconto, ele é lido do preço original riscado ("de R$ X por R$ Y") **ou do selo "25% OFF"** da lista — muitas buscas mostram só o selo, sem o preço riscado. Ofertas sem desconto aparecem só com o preço atual
- Posta no máximo **5 ofertas novas por hora**, para não inundar o grupo
- Não repete a mesma oferta: os anúncios já postados ficam em `src/posted.json`
- Ao ligar, lista os grupos que encontra no terminal e só posta quando acha o grupo **“o melhor preço”** pelo nome exato

Mensagem de cada oferta:

```
🔥 Smartphone X 128GB
💰 De R$ 1.999,00 por R$ 1.499,00
📉 Desconto de 25%
🛒 https://produto.mercadolivre.com.br/...
```

## Como rodar (protótipo com QR Code)

```bash
cd mercado-livre-promo-bot
npm install
npm start
```

> Se o `npm install` falhar com `Failed to set up chrome v146.0.7680.31` / `All providers failed for chrome`: é a pasta quebrada do Chrome 146 no cache. Apague só ela e instale pulando o download do Chrome (o robô já usa o Chrome 159 que você baixou para o robô do Pilates):
> ```bash
> rmdir /s /q C:\Users\alex_\.cache\puppeteer\chrome\win64-146.0.7680.31
> set PUPPETEER_SKIP_DOWNLOAD=1
> npm install
> ```

Ou no Windows: clique duas vezes em `start-windows.bat`.

1. Aparece um QR Code no terminal
2. Abra o seu WhatsApp no celular → Aparelhos conectados → Conectar um aparelho → escaneie
3. O robô lista os grupos no terminal. Se aparecer `Grupo "o melhor preço" NÃO encontrado`, crie o grupo no WhatsApp com esse nome, adicione o número do robô e reinicie o robô
4. Ele faz a primeira verificação na hora e depois a cada 1 hora. Deixe a janela aberta e o PC ligado

> A sessão fica salva em `src/.wwebjs_auth` — não apague, senão precisa escanear de novo. Não compartilhe essa pasta.

## Configurar

Tudo em `src/config.js`:

- `groupName: 'o melhor preço'` — nome exato do grupo
- `checkIntervalMinutes: 60` — verificar a cada 1 hora
- `maxPerCheck: 5` — no máximo 5 ofertas novas por verificação
- `minDiscountPercent: 0` — posta todas as ofertas (0 = sem filtro; suba para 15 para voltar a postar só com desconto)
- `queries` — termos buscados no Mercado Livre (adicione ou tire à vontade)
- `scrapeDelayMs: 3000` — pausa entre uma busca e outra na raspagem

## Como o robô busca as ofertas (sem token)

Por padrão o robô abre a página de busca do Mercado Livre (`lista.mercadolivre.com.br/<termo>`) num Chrome headless, lê os anúncios da página e calcula o desconto a partir do preço original riscado **ou do selo "% OFF"** do anúncio (quando só o selo existe, o preço original é recalculado a partir do desconto). É o mesmo Chrome que o robô do WhatsApp já usa (`PUPPETEER_EXECUTABLE_PATH`, configurado no `start-windows.bat`).

Não precisa criar aplicativo no Mercado Livre nem configurar token — foi por isso que o modo mudou: a API sem token devolvia **403** até no PC do Alex, e a criação do aplicativo no site do Mercado Livre falhava com erro genérico.

**Login do Mercado Livre (fazer uma vez):** o site mostra uma tela de login para um Chrome limpo ("Olá! Para continuar, acesse sua conta..."), e com ela a busca volta vazia. Por isso o robô usa um perfil SÓ dele, `src/.chrome-profile-bot/`, onde você entra na conta do Mercado Livre **uma vez, na mão**:

```bash
npm run login-ml
```

1. Abre uma janela do Chrome com o site do Mercado Livre
2. Clique em **"Já tenho conta"** e entre com seu login do Mercado Livre
3. Quando aparecer seu nome no topo da página, **feche a janela do Chrome** (ou aperte Enter no terminal)
4. Depois rode `npm run test-deals` para confirmar que a busca acha os produtos

O login fica salvo nesse perfil e a raspagem reusa a sessão. O perfil é local, está no `.gitignore` e nunca vai para o GitHub. Pare o robô antes de rodar o `login-ml` — os dois usam o mesmo perfil e não podem abrir juntos. Se a conta sair do login algum dia, é só rodar o `login-ml` de novo.

> Antes o robô copiava o perfil do seu Chrome normal, mas isso falhou várias vezes: o arquivo de cookies vinha sempre como FALTA na cópia e o Mercado Livre continuava pedindo login. Com o perfil próprio do robô, o login é feito direto nele.

Se o site mostrar captcha ou bloquear a raspagem, o robô registra o erro no terminal e tenta de novo na próxima verificação (de hora em hora). Para testar só o buscador, sem WhatsApp:

```bash
npm run test-deals
```

O teste liga o debug da raspagem (`DEBUG_SCRAPER=1`): mostra por busca quantos cartões foram encontrados e o detalhe dos 3 primeiros (preço, original, selo OFF, desconto calculado), além do total — isso diz se os seletores estão errados ou se não há desconto mesmo. O robô no WhatsApp não mostra essas linhas.

**Se o Mercado Livre continuar pedindo login no teste:** primeiro confira se o login foi feito com `npm run login-ml` (veja acima). Se já foi e mesmo assim pedir login, rode uma vez com o Chrome visível, para ver se o perfil logado passa quando o navegador aparece na tela (o modo headless pode ser detectado como robô mesmo com o login salvo). Feche o Chrome normal antes, depois rode:

```bash
set SCRAPER_HEADED=1
npm run test-deals
```

O teste também mostra, no início, qual Chrome está sendo usado, qual pasta de perfil, e se o perfil do robô tem `Default/Cookies` (ou `Default/Network/Cookies`) — se estiver como `FALTA`, o login não foi salvo no perfil: rode `npm run login-ml` de novo.

## API do Mercado Livre e token (opcional)

Se você tiver um token de aplicativo do Mercado Livre (`developers.mercadolivre.com.br`), o robô usa a API `https://api.mercadolibre.com/sites/MLB/search` em vez da raspagem. Basta definir a variável antes de ligar:

```bash
set ML_ACCESS_TOKEN=SEU_TOKEN
npm start
```

Sem o token, o robô raspa a página (modo padrão). Com o token, usa a API.

Os links `meli.la` são links curtos **por produto**, criados no painel de afiliados do Mercado Livre. **Não existe uma forma pública de gerar um `meli.la` automaticamente** sem as credenciais do afiliado, e este robô não inventa link, API nem token de afiliado.

Hoje o robô posta o **permalink do produto** (o link normal do anúncio). Para ganhar a comissão, use uma destas opções:

- **Opção A — modelo de link:** se o painel de afiliados indicar um parâmetro ou modelo de URL, coloque em `affiliateLinkTemplate` no `src/config.js`, com `{url}` no lugar do link do produto.
- **Opção B — link curto por produto:** no produto, use a opção de **compartilhamento** do Mercado Livre para gerar o `meli.la` dele, e cole em `src/affiliate-links.json` no formato `{ "MLB1234567890": "https://meli.la/2ZbvFwa" }` — o código `MLB...` é o ID do anúncio, que está no link do produto. O robô usa o link curto quando existir um para aquele anúncio.

Enquanto nenhum dos dois estiver configurado, o robô posta o link normal (sem comissão) e avisa isso no terminal a cada verificação.

## Avisos importantes

- Este protótipo usa `whatsapp-web.js` (não oficial, via QR). Funciona para testar e volume baixo, mas a Meta pode bloquear o número que posta em grupo com frequência. Para produção, o recomendado é a **API oficial do WhatsApp Business (Meta Cloud API)**.
- O número do robô precisa estar dentro do grupo “o melhor preço” para postar. Use o seu próprio número (como o Alex pediu) ou um número só para o robô.
- Não poste o mesmo link em muitos grupos ao mesmo tempo: o WhatsApp pode marcar como spam.

## Arquivos

- `src/index.js` — robô completo (WhatsApp, grupo, verificação de hora em hora)
- `src/deals.js` — busca de ofertas (raspagem via Chrome por padrão, API com token opcional), link de afiliado, mensagem
- `src/config.js` — grupo, frequência, desconto mínimo, buscas, afiliado
- `src/test-deals.js` — testa o buscador sem WhatsApp (`npm run test-deals`)
- `src/login-ml.js` — entra no Mercado Livre uma vez, na mão, no perfil do robô (`npm run login-ml`)
- `src/posted.json` — anúncios já postados (não apagar, senão reposta tudo)
- `src/.chrome-profile-bot/` — perfil do Chrome só do robô, com o login do Mercado Livre (local, ignorado pelo git)
- `src/affiliate-links.json` — links curtos meli.la por produto (opcional)
- `package.json` — dependências
- `start-windows.bat` — atalho para ligar no Windows
