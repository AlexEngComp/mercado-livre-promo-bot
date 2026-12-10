# Robô de promoções — O Melhor Preço

Posta promoções do Mercado Livre no grupo de WhatsApp **“o melhor preço”**, de hora em hora.

## O que o robô faz

- Busca ofertas na API pública do Mercado Livre (site MLB) em três focos — eletrônicos, produtos para carro e ferramentas (veja `queries` em `src/config.js`)
- Só posta oferta com desconto de verdade: **>= 15%** (preço atual menor que o preço original), ordenada pelo maior desconto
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
- `minDiscountPercent: 15` — desconto mínimo em %
- `queries` — termos buscados no Mercado Livre (adicione ou tire à vontade)

## Link de afiliado — leia com atenção

Os links `meli.la` são links curtos **por produto**, criados no painel de afiliados do Mercado Livre. **Não existe uma forma pública de gerar um `meli.la` automaticamente** sem as credenciais do afiliado, e este robô não inventa link, API nem token de afiliado.

Hoje o robô posta o **permalink do produto** (o link normal do anúncio). Para ganhar a comissão, use uma destas opções:

- **Opção A — modelo de link:** se o painel de afiliados indicar um parâmetro ou modelo de URL, coloque em `affiliateLinkTemplate` no `src/config.js`, com `{url}` no lugar do link do produto.
- **Opção B — link curto por produto:** no produto, use a opção de **compartilhamento** do Mercado Livre para gerar o `meli.la` dele, e cole em `src/affiliate-links.json` no formato `{ "MLB1234567890": "https://meli.la/2ZbvFwa" }` — o código `MLB...` é o ID do anúncio, que está no link do produto. O robô usa o link curto quando existir um para aquele anúncio.

Enquanto nenhum dos dois estiver configurado, o robô posta o link normal (sem comissão) e avisa isso no terminal a cada verificação.

## API do Mercado Livre e token (opcional)

A busca usa a API pública `https://api.mercadolibre.com/sites/MLB/search` (site MLB), sem autenticação. Em alguns servidores/IPs o Mercado Livre devolve **403** nessa rota — foi o que aconteceu no servidor onde este protótipo foi testado (a busca ao vivo falhou com 403, e a página do site caiu no captcha). Nesse caso, crie um aplicativo gratuito em developers.mercadolivre.com.br e passe o token:

```bash
set ML_ACCESS_TOKEN=SEU_TOKEN
npm start
```

Ou rode o robô no PC de casa, com IP residencial. Para testar só o buscador, sem WhatsApp:

```bash
npm run test-deals
```

## Avisos importantes

- Este protótipo usa `whatsapp-web.js` (não oficial, via QR). Funciona para testar e volume baixo, mas a Meta pode bloquear o número que posta em grupo com frequência. Para produção, o recomendado é a **API oficial do WhatsApp Business (Meta Cloud API)**.
- O número do robô precisa estar dentro do grupo “o melhor preço” para postar. Use o seu próprio número (como o Alex pediu) ou um número só para o robô.
- Não poste o mesmo link em muitos grupos ao mesmo tempo: o WhatsApp pode marcar como spam.

## Arquivos

- `src/index.js` — robô completo (WhatsApp, grupo, verificação de hora em hora)
- `src/deals.js` — busca na API do Mercado Livre, filtro de desconto, link de afiliado, mensagem
- `src/config.js` — grupo, frequência, desconto mínimo, buscas, afiliado
- `src/test-deals.js` — testa o buscador sem WhatsApp (`npm run test-deals`)
- `src/posted.json` — anúncios já postados (não apagar, senão reposta tudo)
- `src/affiliate-links.json` — links curtos meli.la por produto (opcional)
- `package.json` — dependências
- `start-windows.bat` — atalho para ligar no Windows
