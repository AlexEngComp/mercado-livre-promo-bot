// O Melhor Preço — buscar ofertas no Mercado Livre (site MLB)
//
// MODO PADRÃO (sem token): raspagem da página de busca
// https://lista.mercadolivre.com.br/<termo> com um Chrome headless
// (puppeteer-core, o mesmo Chrome que o robô do WhatsApp já usa,
// apontado por PUPPETEER_EXECUTABLE_PATH). Não precisa de aplicativo
// nem de token do Mercado Livre.
//
// LOGIN: o Mercado Livre mostra uma tela de login para um Chrome
// limpo ("Olá! Para continuar, acesse sua conta...") e a busca volta
// vazia. Por isso a raspagem abre com um perfil SÓ do robô
// (src/.chrome-profile-bot), onde o Alex entra na conta dele UMA VEZ
// com "npm run login-ml" (veja src/login-ml.js). A sessão fica salva
// nesse perfil e a raspagem reusa ela. O perfil é local, está no
// .gitignore e nunca vai para o GitHub. Isso substitui a cópia do
// perfil do Chrome normal dele, que falhou várias vezes (o arquivo
// de cookies vinha sempre como FALTA na cópia e o ML continuava
// pedindo login).
//
// MODO OPCIONAL (com token): se ML_ACCESS_TOKEN estiver definido, usa
// a API api.mercadolibre.com/sites/MLB/search com o token. A API sem
// token devolve 403 em vários IPs (inclusive no PC do Alex e neste
// servidor), por isso ela NÃO é mais o caminho padrão.
//
// O desconto na raspagem vem do preço original riscado ("de R$ X por
// R$ Y") OU do selo "25% OFF" do cartão — a lista muitas vezes mostra
// o selo sem o preço riscado, e sem o selo essas ofertas voltariam
// com 0% e seriam descartadas.
//
// Em ambos os modos, cada oferta sai no mesmo formato:
// { id, title, price, originalPrice, discountPct, permalink }
// e o link de afiliado (meli.la por produto, em affiliate-links.json)
// continua funcionando igual — a origem da busca não muda o link.

const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const API_BASE = 'https://api.mercadolibre.com/sites/MLB/search';
const SEARCH_BASE = 'https://lista.mercadolivre.com.br/';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// ---------- afiliado ----------
function loadAffiliateLinks(config) {
  const file = path.join(__dirname, config.affiliateLinksFile || 'affiliate-links.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {}; // arquivo não existe: sem links curtos por produto
  }
}

// Aplica o link de afiliado ao permalink do produto.
// 1) Se houver um meli.la cadastrado para esse anúncio, usa ele.
// 2) Se houver um modelo (affiliateLinkTemplate com {url}), aplica.
// 3) Senão, devolve o permalink normal (sem comissão) e avisa quem chamou.
function applyAffiliateLink(deal, config, affiliateLinks) {
  const links = affiliateLinks || {};
  if (deal.id && links[deal.id]) return { url: links[deal.id], affiliated: true };
  if (config.affiliateLinkTemplate && config.affiliateLinkTemplate.includes('{url}')) {
    return {
      url: config.affiliateLinkTemplate.replace('{url}', encodeURIComponent(deal.permalink)),
      affiliated: true,
    };
  }
  return { url: deal.permalink, affiliated: false };
}

// ---------- util: preço / desconto ----------
function parseBRL(text) {
  if (!text) return null;
  // "28,10" (com centavos) ou "1.999" / "80" (só reais).
  const clean = String(text).replace(/[^\d.,]/g, '');
  if (!clean) return null;
  const n = clean.includes(',')
    ? Number(clean.replace(/\./g, '').replace(',', '.'))
    : Number(clean.replace(/\./g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toDeal({ id, title, price, originalPrice, permalink, badgePct, image }) {
  // Desconto primário: preço original riscado ("de R$ X por R$ Y").
  let discountPct =
    originalPrice && originalPrice > price
      ? Math.round(((originalPrice - price) / originalPrice) * 100)
      : 0;
  // Fallback: selo "25% OFF" da lista. Muitas páginas de busca do
  // Mercado Livre mostram o selo de desconto sem o preço original
  // riscado — sem ele, o desconto seria 0 e a oferta seria descartada.
  // Quando só o selo existe, recalcula o preço original a partir dele.
  if (!discountPct && badgePct && badgePct > 0 && badgePct < 100) {
    discountPct = badgePct;
    if (!originalPrice) {
      originalPrice = Math.round(price / (1 - badgePct / 100));
    }
  }
  return { id, title, price, originalPrice: originalPrice || null, discountPct, permalink, image: image || null };
}

// Extrai o ID do anúncio (MLB + dígitos) do link do produto.
// Ex.: .../MLB-1234567890-... ou .../MLB1234567890-...
function idFromPermalink(permalink) {
  if (!permalink) return null;
  const m = permalink.match(/MLB-?(\d{6,})/i);
  return m ? `MLB${m[1]}` : null;
}

// ---------- busca na API (só com token) ----------
// results: [{ id, title, price, original_price, permalink, thumbnail, category_id }]
function parseResults(json) {
  const results = (json && json.results) || [];
  return results
    .map((r) => toDeal({
      id: r.id,
      title: r.title,
      price: Number(r.price),
      originalPrice: r.original_price ? Number(r.original_price) : null,
      permalink: r.permalink,
    }))
    .filter((d) => d.id && d.title && Number.isFinite(d.price) && d.price > 0 && d.permalink);
}

async function apiGet(url, token) {
  const headers = { Accept: 'application/json', 'User-Agent': 'mercado-livre-promo-bot/1.0' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`API Mercado Livre ${res.status}: ${body.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// Busca pelo CATÁLOGO (/products/search + /products/{id}).
// Aplicativo não certificado (o nosso, aprovado em Produção em
// 17/12/2026) recebe 403 em /sites/MLB/search e /items/{id}, mas
// o catálogo funciona com qualquer aplicativo autenticado.
// Cada produto do catálogo tem buy_box_winner com preço (e às
// vezes preço original) do melhor vendedor; o link vai para a
// página do produto no site (/p/MLB...), onde a pessoa compra.
async function fetchQueryCatalog(query, limit, token) {
  const search = await apiGet(
    `https://api.mercadolibre.com/products/search?site_id=MLB&status=active&q=${encodeURIComponent(query)}&limit=${limit}`,
    token
  );
  const products = (search && search.results) || [];
  if (debugEnabled()) {
    console.log(`[debug] catálogo "${query}": ${products.length} produto(s) na busca`);
    products.slice(0, 3).forEach((p) => console.log(`[debug]   - ${p.id} | ${p.name}`));
  }
  const deals = [];
  // Só os 5 primeiros detalhes: 20 chamadas seguidas tomaram 429
  // (local_rate_limited) em 17/12/2026.
  for (const p of products.slice(0, 5)) {
    try {
      const detail = await apiGet(`https://api.mercadolibre.com/products/${p.id}`, token);
      const winner = detail.buy_box_winner || {};
      const price = Number(winner.price);
      if (debugEnabled()) {
        console.log(`[debug]   detalhe ${p.id}: buy_box_winner=${JSON.stringify(winner).slice(0, 200)}`);
      }
      if (!detail.id || !detail.name || !Number.isFinite(price) || price <= 0) continue;
      deals.push(toDeal({
        id: (winner.item_id || detail.id),
        title: detail.name,
        price,
        originalPrice: winner.original_price ? Number(winner.original_price) : null,
        permalink: detail.permalink || `https://www.mercadolivre.com.br/p/${detail.id}`,
      }));
    } catch (e) {
      console.error(`[ofertas] produto ${p.id} falhou:`, e.message);
    }
  }
  return deals;
}

async function fetchQuery(query, limit, token) {
  try {
    const json = await apiGet(`${API_BASE}?q=${encodeURIComponent(query)}&limit=${limit}`, token);
    return parseResults(json);
  } catch (e) {
    // 403 = aplicativo não certificado para a busca de anúncios.
    // Cai para a busca de catálogo, que funciona autenticada.
    if (e.status === 403 && token) return fetchQueryCatalog(query, limit, token);
    throw new Error(`API Mercado Livre na busca "${query}": ${e.message}`);
  }
}

// ---------- raspagem da página de busca (modo padrão) ----------
// Debug opt-in: com DEBUG_SCRAPER=1, a raspagem registra por busca
// quantos cartões foram encontrados e o detalhe dos 3 primeiros
// (preço, original, selo OFF, desconto calculado). O caminho do
// WhatsApp (src/index.js) não define essa variável, então o robô
// em produção continua silencioso; só o teste (test-deals.js) liga.
let debugTotals = null;
function debugEnabled() {
  return process.env.DEBUG_SCRAPER === '1';
}
// Roda dentro da página: lê os cartões de resultado e devolve
// [{ title, priceText, originalText, badgePct, permalink }] crus.
// O desconto pode vir de três lugares (nesta ordem de preferência):
//  1) preço original riscado (<s> ou segunda linha de preço);
//  2) selo "25% OFF" no cartão (classe .ui-search-price__discount ou
//     qualquer texto "% OFF" dentro do cartão);
//  3) texto "de R$ 1.999" no cartão (quando não há <s>).
// A página de busca muitas vezes mostra o selo OFF sem o preço riscado,
// por isso o selo é essencial: sem ele, ofertas com desconto real
// voltam com 0% e são descartadas pelo filtro.
//
// Layout atual: cartões poly-card (li.poly-card / div.poly-card) com
// .poly-component__title e .poly-price__current; os seletores
// ui-search antigos são mantidos como fallback.
function extractItemsFromPage() {
  const items = [];
  const seenLinks = new Set();
  let cards = document.querySelectorAll(
    'li.ui-search-layout__item, div.ui-search-result, li.ui-search-result,' +
    ' li.poly-card, div.poly-card'
  );
  // Layout dos recomendados do afiliado: cartoes genericos com
  // link de produto. Sobe ate o ancestral com preco.
  if (!cards.length) {
    const found = new Set();
    document.querySelectorAll('a[href*="/p/MLB"], a[href*="produto.mercadolivre"], a[href*="/MLB-"]').forEach((a) => {
      let el = a;
      for (let i = 0; i < 6 && el; i++) {
        if (/R\$/.test(el.textContent || '')) { found.add(el); break; }
        el = el.parentElement;
      }
    });
    cards = Array.from(found);
  }
  cards.forEach((card) => {
    const linkEl = card.querySelector('a.ui-search-link, a.ui-search-item__group__element, a.poly-component__title, a[href*="/p/MLB"], a[href*="produto.mercadolivre"], a[href*="mercadolivre.com.br/"]');
    const permalink = linkEl ? linkEl.href : null;
    if (!permalink) return;
    // Um cartão poly pode estar aninhado dentro de um
    // li.ui-search-layout__item: desduplica pelo permalink.
    if (seenLinks.has(permalink)) return;
    seenLinks.add(permalink);
    const titleEl = card.querySelector(
      '.ui-search-item__title, .poly-component__title, h2 a'
    );
    let title = titleEl ? titleEl.textContent.trim() : linkEl.title || '';
    if (!title) {
      const img = card.querySelector('img');
      title = (img && img.alt) || (card.textContent || '').trim().split('\n')[0] || '';
    }
    // Preço atual: primeiro valor dentro do bloco principal de preço.
    let priceText = null;
    let originalText = null;
    // Preço original (riscado): fica num <s> ou na segunda linha de preço.
    const struck = card.querySelector('s .andes-money-amount__fraction, s');
    if (struck) originalText = struck.textContent;
    const secondLine = card.querySelector('.ui-search-price__second-line .andes-money-amount__fraction');
    if (secondLine && !originalText) originalText = secondLine.textContent;
    // Preço atual: primeira fração que NÃO está dentro de <s> nem da
    // segunda linha (senão pegamos o preço original riscado como atual).
    // Preço atual: no cartão poly, o preço fica em
    // .poly-price__current; nos antigos, é a primeira fração que NÃO
    // está dentro de <s> nem da segunda linha (senão pegamos o preço
    // original riscado como atual). Ignora também parcelas ("12x R$").
    const currentPriceEl = card.querySelector('.poly-price__current .andes-money-amount__fraction');
    if (currentPriceEl) {
      priceText = currentPriceEl.textContent;
      // Centavos: sem eles, R$ 28,10 vira R$ 28 na mensagem.
      const centsEl = card.querySelector('.poly-price__current .andes-money-amount__cents');
      if (centsEl) priceText += ',' + centsEl.textContent.trim().padStart(2, '0');
    }
    if (!priceText) {
      const pm = (card.textContent || '').match(/R\$\s*([\d.]+(?:,\d{2})?)/);
      if (pm) priceText = pm[1];
    }
    const fracs = card.querySelectorAll('.andes-money-amount__fraction');
    for (const f of fracs) {
      if (priceText) break;
      if (f.closest('s')) continue;
      if (f.closest('.ui-search-price__second-line')) continue;
      if (f.closest('.poly-price__installments')) continue;
      priceText = f.textContent;
      break;
    }
    // Selo de desconto "25% OFF": elemento próprio ou qualquer texto
    // "% OFF" dentro do cartão. Cap em 90% para ignorar lixo.
    let badgePct = null;
    const badgeEl = card.querySelector(
      '.ui-search-price__discount, .andes-money-amount__discount, .poly-price__discount'
    );
    const badgeText = badgeEl ? badgeEl.textContent : card.textContent;
    const badgeMatch = badgeText.match(/(\d{1,2})\s*%\s*OFF/i);
    if (badgeMatch) {
      const pct = parseInt(badgeMatch[1], 10);
      if (pct > 0 && pct <= 90) badgePct = pct;
    }
    // Texto "de R$ 1.999" no cartão (fallback para o preço original).
    // Só vale se for maior que o preço atual — senão é o próprio preço
    // atual escrito como "a partir de R$ ..." e estragaria a mensagem.
    if (!originalText && priceText) {
      const deMatch = card.textContent.match(/de\s*R\$\s*([\d.,]+)/i);
      if (deMatch) {
        const deVal = Number(deMatch[1].replace(/[^\d]/g, ''));
        const priceVal = Number(String(priceText).replace(/[^\d]/g, ''));
        if (deVal > priceVal) originalText = deMatch[1];
      }
    }
    // Foto do produto no cartão (para postar com imagem no grupo).
    const imgEl = card.querySelector('img');
    const image = imgEl ? (imgEl.getAttribute('data-src') || imgEl.src || null) : null;
    items.push({ title, priceText, originalText, badgePct, permalink, image });
  });
  return items;
}

// Descobre o Chrome instalado do Google, se existir.
function resolveInstalledChromePath() {
  if (process.platform !== 'win32') return undefined;
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

// PC do Alex travou em 17/12/2026 com os dois robôs + Chrome visível.
// Bloquear imagem/vídeo/fonte deixa cada página bem mais leve sem
// mudar o que a raspagem lê (título, preço e link são texto).
async function lightenPage(page) {
  await page.setRequestInterception(true).catch(() => null);
  page.on('request', (req) => {
    const type = req.resourceType();
    if ((type === 'image' || type === 'media' || type === 'font') && !/captcha|recaptcha|google\.com/.test(req.url())) req.abort().catch(() => null);
    else req.continue().catch(() => null);
  });
}

// Raspa uma busca com o navegador já aberto (reaproveitado entre queries).
async function scrapeQuery(query, limit, browser) {
  const page = await browser.newPage();
  try {
    await lightenPage(page);
    await page.setUserAgent(USER_AGENT);
    await page.setViewport({ width: 1024, height: 768 });
    const url = query.startsWith('http') ? query : `${SEARCH_BASE}${encodeURIComponent(query)}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page
      .waitForSelector('li.ui-search-layout__item, div.ui-search-result, li.poly-card, div.poly-card', { timeout: 20000 })
      .catch(() => null);
    // Rola a página para carregar mais produtos (página de ofertas
    // carrega aos poucos conforme desce).
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => window.scrollBy(0, window.innerHeight * 2)).catch(() => null);
      await new Promise((r) => setTimeout(r, 1200));
    }
    // Deixa a lista terminar de carregar.
    await new Promise((r) => setTimeout(r, 2000));
    // Dispensa o banner de cookies, se aparecer ("Aceitar cookies" /
    // "Entendi"). Só tenta clicar; nunca falha a busca se não existir.
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const banner = btns.find((b) => /aceitar cookies|entendi|aceitar/i.test(b.textContent || ''));
      if (banner) banner.click();
    }).catch(() => null);
    await new Promise((r) => setTimeout(r, 800));
    const raw = await page.evaluate(extractItemsFromPage);
    // Debug: se nenhum cartão foi achado, mostra o título da página e
    // o início do texto visível — distingue página de captcha/bloqueio
    // de uma simples mudança de layout. Não registra o HTML inteiro.
    if (debugEnabled() && raw.length === 0) {
      const pageTitle = await page.title().catch(() => '');
      const bodyStart = await page.evaluate(
        () => (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 200)
      ).catch(() => '');
      console.log(`[debug] 0 cartões — título da página: "${pageTitle}" | início do texto: "${bodyStart}"`);
    }
    const deals = [];
    // Debug opt-in (DEBUG_SCRAPER=1): quantos cartões a página
    // devolveu e o detalhe dos 3 primeiros — diz se os seletores
    // estão errados para o layout atual ou se não há desconto mesmo.
    if (debugEnabled()) {
      console.log(`[debug] busca "${query}": ${raw.length} cartão(ões) encontrado(s)`);
      raw.slice(0, 3).forEach((item, i) => {
        const id = idFromPermalink(item.permalink);
        const price = parseBRL(item.priceText);
        const originalPrice = parseBRL(item.originalText);
        const deal = id && price
          ? toDeal({ id, title: item.title, price, originalPrice, permalink: item.permalink, badgePct: item.badgePct })
          : null;
        const title = (item.title || '(sem título)').slice(0, 60);
        console.log(
          `[debug]   ${i + 1}) ${title} | preço: ${item.priceText || '—'}` +
          ` | original: ${item.originalText || '—'}` +
          ` | selo: ${item.badgePct != null ? item.badgePct + '%' : '—'}` +
          ` | desconto: ${deal ? deal.discountPct + '%' : 'inválido'}`
        );
      });
      if (debugTotals) debugTotals.cards += raw.length;
    }
    for (const item of raw) {
      if (deals.length >= limit) break;
      // Pula anúncio patrocinado: link click1.mercadolivre.com.br
      // gigante de rastreio, não serve para postar no grupo.
      if (/click\d*\.mercadolivre\.com\.br/i.test(item.permalink || '')) continue;
      const id = idFromPermalink(item.permalink);
      const price = parseBRL(item.priceText);
      let originalPrice = parseBRL(item.originalText);
      // Preço original absurdo (ex.: de R$ 9.990 por R$ 48, -100%):
      // é isca do anúncio. Ignora o original e o selo nesses casos.
      let badgePct = item.badgePct;
      if (originalPrice && price && originalPrice > price * 3) {
        originalPrice = null;
        badgePct = null;
      }
      if (!id || !item.title || !price) continue;
      const deal = toDeal({ id, title: item.title, price, originalPrice, permalink: item.permalink.split(/[?#]/)[0], badgePct, image: item.image });
      deals.push(deal);
      if (debugTotals) {
        debugTotals.valid += 1;
        if (deal.discountPct > 0) debugTotals.withDiscount += 1;
      }
    }
    return deals;
  } finally {
    await page.close().catch(() => null);
  }
}

// Perfil SÓ do robô, com o login do Mercado Livre feito uma vez
// com "npm run login-ml" (src/login-ml.js). A sessão fica salva
// aqui e a raspagem reusa ela. É criado na hora, se não existir.
// O perfil é local, está no .gitignore e nunca vai para o GitHub.
const BOT_PROFILE_DIR = path.join(__dirname, '.chrome-profile-bot');

async function launchScraperBrowser() {
  // Chrome: o instalado do Google primeiro, senão o Chrome 159 do
  // cache do Puppeteer.
  const executablePath = resolveInstalledChromePath() || resolveChromeExecutablePath();
  // ML_USE_REAL_PROFILE=1: usa o perfil REAL do Chrome do Alex
  // (onde ele já está logado no Mercado Livre), em vez do perfil
  // do robô. Motivo: o login no perfil do robô cai no limite de
  // tentativas do ML (11/12 e de novo em 17/12/2026), mesmo dias
  // depois — o ML desconfia do perfil novo/automatizado.
  // ATENÇÃO: o Chrome normal precisa estar FECHADO para o robô
  // abrir o perfil (senão dá erro de perfil em uso).
  const useRealProfile = (process.env.ML_USE_REAL_PROFILE || '').trim() === '1' && process.platform === 'win32';
  let userDataDir = BOT_PROFILE_DIR;
  let profileDirArg = null;
  if (useRealProfile) {
    const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
    userDataDir = path.join(localAppData, 'Google', 'Chrome', 'User Data');
    profileDirArg = process.env.ML_CHROME_PROFILE || 'Default';
  } else {
    fs.mkdirSync(BOT_PROFILE_DIR, { recursive: true });
  }
  // Modo com janela visível: SCRAPER_HEADED=1 abre o Chrome na tela
  // em vez de headless. Serve para testar uma vez se o ML deixa o
  // perfil logado passar quando o navegador é visível (o headless
  // pode ser detectado como robô mesmo com o login salvo).
  const headed = process.env.SCRAPER_HEADED === '1';
  // Debug (DEBUG_SCRAPER=1): o que o navegador vai usar de fato —
  // diz se o Chrome certo foi achado e se o perfil do robô tem
  // login salvo (sem Cookies, o ML pede login).
  if (debugEnabled()) {
    const cookiesPath = path.join(userDataDir, 'Default', 'Cookies');
    const networkCookiesPath = path.join(userDataDir, 'Default', 'Network', 'Cookies');
    console.log(
      `[debug] navegador: headed=${headed}` +
      ` | chrome: ${executablePath || '(nenhum encontrado)'}` +
      ` | userDataDir: ${userDataDir}` +
      ` | Default/Cookies: ${fs.existsSync(cookiesPath) ? 'existe' : 'FALTA (rode npm run login-ml)'}` +
      ` | Default/Network/Cookies: ${fs.existsSync(networkCookiesPath) ? 'existe' : 'FALTA (rode npm run login-ml)'}`
    );
  }
  return puppeteer.launch({
    headless: !headed,
    ...(executablePath ? { executablePath } : {}),
    ...(userDataDir ? { userDataDir } : {}),
    args: [
      '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
      '--disable-gpu', '--disable-extensions', '--mute-audio',
      ...(profileDirArg ? [`--profile-directory=${profileDirArg}`] : []),
    ],
  });
}

// Descobre o Chrome a usar, nesta ordem:
// 1) PUPPETEER_EXECUTABLE_PATH (definida pelo start-windows.bat);
// 2) o Chrome 159 que o robô já baixou em
//    %USERPROFILE%\.cache\puppeteer\chrome\win64-159.0.8154.59\chrome-win64\chrome.exe
//    (só usa se o arquivo existir);
// 3) nada — aí o puppeteer-core falha com a mensagem pedindo
//    executablePath, que o teste mostra como dica.
// Sem o passo 2, `npm run test-deals` numa janela comum falhava
// de cara ("An 'executablePath' or 'channel' must be specified"),
// porque a variável só existe dentro do start-windows.bat.
function resolveChromeExecutablePath() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  const home = process.env.USERPROFILE || process.env.HOME || '';
  if (!home) return undefined;
  const fallback = path.join(
    home, '.cache', 'puppeteer', 'chrome',
    'win64-159.0.8154.59', 'chrome-win64', 'chrome.exe'
  );
  return fs.existsSync(fallback) ? fallback : undefined;
}

// Gera o link de afiliado meli.la de um produto usando a barra de
// Afiliados da própria página (botão Compartilhar), no Chrome
// logado do robô. É o mesmo clique que o Alex faz na mão.
// Devolve o link ou null se a barra/modal não aparecer.
async function generateAffiliateLink(browser, deal) {
  const page = await browser.newPage();
  // Reserva: se o modal viver onde o DOM nao alcanca (shadow
  // fechado/iframe de outra origem), a resposta de rede que o
  // clique dispara ainda traz o meli.la no corpo.
  let networkLink = null;
  const onResponse = async (res) => {
    if (networkLink) return;
    try {
      const type = (res.headers()['content-type'] || '');
      if (!/json|text/.test(type)) return;
      const body = await res.text();
      const m = body.match(/https:\\?\/\\?\/meli\.la\/[A-Za-z0-9]+/);
      if (m) networkLink = m[0].replace(/\\\//g, '/');
    } catch {}
  };
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(deal.permalink, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await new Promise((r) => setTimeout(r, 4000));
    // Foto grande do produto (og:image): a do cartao e pequena e
    // fica embacada no canal do WhatsApp. Ja estamos na pagina,
    // entao nao custa tempo extra.
    const bigImage = await page.evaluate(() => {
      const og = document.querySelector('meta[property="og:image"]');
      return og ? og.getAttribute('content') : null;
    }).catch(() => null);
    if (bigImage) {
      // Versao original da foto no servidor do ML (-O), maior
      // que a do og:image.
      deal.image = bigImage.replace(/-[A-Z]\.(jpg|webp|png)/i, '-O.$1');
      deal.imageFallback = bigImage;
    }
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => null);
    await new Promise((r) => setTimeout(r, 1000));

    // SO o Compartilhar azul da barra de Afiliados, no topo da
    // pagina (topo < 80). O do produto (topo ~217) abre a
    // janelinha errada, e clicar nos elementos aninhados do
    // mesmo botao abre e fecha o modal repetidas vezes -- foi
    // o que os prints do terminal mostraram (8 cliques).
    const rect = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button, a, div, span'))
        .filter((b) => (b.textContent || '').trim() === 'Compartilhar')
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.width < 220 && r.top >= 0 && r.top < 80 && r.height > 0)
        .sort((a, b) => a.width - b.width);
      const r = btns[0];
      return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, top: Math.round(r.top) } : null;
    });
    if (!rect) {
      console.log(`[afiliado] ${deal.id}: botao Compartilhar da barra de Afiliados nao achado no topo.`);
      return null;
    }
    page.on('response', onResponse);
    console.log(`[afiliado] clicando 1x no Compartilhar do topo (topo=${rect.top})`);
    await page.mouse.click(rect.x, rect.y).catch(() => null);

    // Procura o meli.la por ate 12s, em todos os quadros, em
    // inputs/textareas (inclusive shadow DOM aberto) e no texto.
    const scanFrame = (frame) => frame.evaluate(() => {
      const found = [];
      const walk = (root) => {
        root.querySelectorAll('input, textarea').forEach((el) => {
          if (el.value) found.push(el.value);
        });
        root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) walk(el.shadowRoot); });
      };
      walk(document);
      if (document.body) found.push(document.body.innerText || '');
      for (const text of found) {
        const m = text.match(/https:\/\/meli\.la\/[A-Za-z0-9]+/);
        if (m) return m[0];
      }
      return null;
    }).catch(() => null);

    let link = null;
    for (let waited = 0; waited < 12000 && !link; waited += 600) {
      await new Promise((r) => setTimeout(r, 600));
      for (const frame of page.frames()) {
        link = await scanFrame(frame);
        if (link) break;
      }
      // Rede so como reserva depois de 6s sem achar no DOM,
      // para nao pegar meli.la de outro produto da pagina.
      if (!link && waited >= 6000 && networkLink) link = networkLink;
    }
    if (!link && networkLink) link = networkLink;

    console.log(`[afiliado] ${deal.id}: link=${link || 'nenhum'}`);
    if (!link) {
      const dbg = await page.evaluate(() => {
        const values = [];
        const walk = (root) => {
          root.querySelectorAll('input, textarea').forEach((el) => values.push((el.value || '').slice(0, 50)));
          root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) walk(el.shadowRoot); });
        };
        walk(document);
        return {
          modal: /Gerar link/.test(document.body ? document.body.innerText || '' : ''),
          campos: values,
        };
      }).catch(() => null);
      console.log(`[afiliado] diagnostico: ${JSON.stringify(dbg)}`);
      console.log(`[afiliado] quadros da pagina: ${page.frames().map((f) => f.url().slice(0, 80)).join(' | ')}`);
    }
    return link;
  } catch (e) {
    console.error(`[afiliado] gerar link de ${deal.id} falhou:`, e.message);
    return null;
  } finally {
    page.off('response', onResponse);
    await page.close().catch(() => null);
  }
}

// Para as melhores ofertas sem link de afiliado, gera o meli.la
// automaticamente e salva no cache (affiliate-links.json), para
// não gerar de novo na próxima hora.
async function ensureAffiliateLinks(browser, config, deals) {
  const file = path.join(__dirname, config.affiliateLinksFile || 'affiliate-links.json');
  const links = loadAffiliateLinks(config);
  let changed = false;
  for (const deal of deals) {
    if (links[deal.id]) continue;
    const link = await generateAffiliateLink(browser, deal);
    if (link) {
      links[deal.id] = link;
      changed = true;
      console.log(`[afiliado] ✅ Link gerado para ${deal.title.slice(0, 50)}: ${link}`);
    } else {
      console.log(`[afiliado] ⚠️ Não consegui gerar link para ${deal.title.slice(0, 50)}; vai com link normal.`);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (changed) fs.writeFileSync(file, JSON.stringify(links, null, 2), 'utf8');
}

// ---------- fetchDeals ----------
// Com token (ML_ACCESS_TOKEN): API. Sem token: raspagem via Chrome.
// Filtra desconto mínimo, ordena por desconto (maior primeiro) e
// devolve no máximo maxPerCheck ofertas.
async function fetchDeals(config, token, excludeIds) {
  const all = [];
  const seen = new Set();
  const seenTitles = new Set();
  // IDs já postados saem ANTES de escolher as melhores: senão as
  // mesmas 5 maiores ofertas ocupam o topo toda hora, o filtro de
  // já postados zera a lista e nada novo entra no grupo.
  const excluded = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
  const keep = (d) => {
    if (seen.has(d.id) || excluded.has(d.id)) return;
    // Mesmo produto de vendedores diferentes (título igual) só
    // entra uma vez, para não repetir no grupo.
    const titleKey = (d.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (seenTitles.has(titleKey) || excluded.has('titulo:' + titleKey)) return;
    seen.add(d.id);
    seenTitles.add(titleKey);
    if (d.discountPct >= config.minDiscountPercent) all.push(d);
  };

  const scrapeAll = async () => {
    let browser = null;
    if (debugEnabled()) debugTotals = { cards: 0, valid: 0, withDiscount: 0 };
    try {
      browser = await launchScraperBrowser();
      // Fonte principal: página de OFERTAS do Mercado Livre, todos
      // os produtos em promoção (pedido do Alex, 17/12/2026), não
      // só as categorias das buscas. Se ela voltar vazia, cai para
      // as buscas por categoria do config.
      if (config.useOffersPage !== false) {
        try {
          const offers = await scrapeQuery('https://www.mercadolivre.com.br/ofertas', 60, browser);
          offers.forEach(keep);
          console.log(`[ofertas] Página de ofertas: ${offers.length} produto(s) em promoção.`);
        } catch (e) {
          console.error('[ofertas] página de ofertas falhou:', e.message);
        }
        // Recomendados do afiliado (pedido do Alex, 18/12/2026):
        // mais vendidos/virais e ganhos extras.
        // Ofertas relampago + mais vendidos girando categoria
        // (ideia aprovada pelo Alex, 18/12/2026).
        try {
          const rel = await scrapeQuery('https://www.mercadolivre.com.br/ofertas?promotion_type=lightning', 40, browser);
          rel.forEach(keep);
          console.log(`[ofertas] Relampago: ${rel.length} produto(s).`);
        } catch (e) { console.error('[ofertas] relampago falhou:', e.message); }
        try {
          const cats = ['eletronicos', 'casa', 'pet shop', 'ferramentas', 'games', 'eletrodomesticos'];
          const cat = cats[new Date().getHours() % cats.length];
          const mv = await scrapeQuery('mais vendidos ' + cat, 20, browser);
          mv.forEach(keep);
          console.log(`[ofertas] Mais vendidos (${cat}): ${mv.length} produto(s).`);
        } catch (e) { console.error('[ofertas] mais vendidos falhou:', e.message); }
        try {
          // Busca sazonal gira sozinha pela data: natal ate 25/12,
          // ano novo de 26 a 31/12 e verao em janeiro. Sem isso o
          // canal seguiria postando produto de Natal depois do
          // feriado (preparado em 23/12/2026).
          const hoje = new Date();
          const mes = hoje.getMonth() + 1;
          const dia = hoje.getDate();
          const sazonal = mes === 12 && dia <= 25 ? 'natal'
            : mes === 12 ? 'ano novo'
            : mes === 1 ? 'verao'
            : null;
          if (sazonal) {
            const itens = await scrapeQuery(sazonal, 20, browser);
            itens.forEach(keep);
            console.log(`[ofertas] Sazonal (${sazonal}): ${itens.length} produto(s).`);
          }
        } catch (e) {
          console.error('[ofertas] sazonal falhou:', e.message);
        }
        try {
          const rec = await scrapeQuery('https://www.mercadolivre.com.br/afiliados/hub?is_affiliate=true', 60, browser);
          rec.forEach(keep);
          console.log(`[ofertas] Recomendados do afiliado: ${rec.length} produto(s).`);
        } catch (e) {
          console.error('[ofertas] recomendados do afiliado falhou:', e.message);
        }
      }
      if (!all.length) {
        for (const q of config.queries) {
          try {
            const deals = await scrapeQuery(q, config.resultsPerQuery, browser);
            deals.forEach(keep);
          } catch (e) {
            console.error(`[ofertas] raspagem "${q}" falhou:`, e.message);
          }
          // Pausa entre buscas para não parecer robô apressado.
          await new Promise((r) => setTimeout(r, config.scrapeDelayMs || 3000));
        }
      }
      // Gera link de afiliado SÓ das ofertas que vão postar
      // (maxPerCheck), não do dobro: cada link abre uma página
      // inteira do produto e o PC do Alex travou em 17/12/2026.
      const top = [...all]
        .sort((a, b) => b.discountPct - a.discountPct || a.price - b.price)
        .slice(0, config.maxPerCheck);
      if (top.length) await ensureAffiliateLinks(browser, config, top);
    } finally {
      if (browser) await browser.close().catch(() => null);
    }
  };

  // ML_USE_REAL_PROFILE=1 também pula a tentativa na API: ela já
  // provou que volta sem preços (e ainda toma 429 de tanto tentar).
  if (token && (process.env.ML_USE_REAL_PROFILE || '').trim() !== '1') {
    for (const q of config.queries) {
      try {
        const deals = await fetchQuery(q, config.resultsPerQuery, token);
        deals.forEach(keep);
      } catch (e) {
        console.error(`[ofertas] busca "${q}" falhou:`, e.message);
      }
    }
    // Aplicativo não certificado: a API devolve o catálogo SEM
    // preço (buy_box_winner vazio, visto em 17/12/2026), então a
    // busca volta 0 ofertas. Nesse caso, cai para a raspagem com
    // o perfil logado do robô (npm run login-ml).
    if (!all.length) {
      console.log('[ofertas] API sem preços para este aplicativo; usando raspagem via Chrome logado.');
      await scrapeAll();
    }
  } else {
    await scrapeAll();
  }
  if (false) {
    // Resumo do debug: total de cartões vistos, ofertas válidas e
    // quantas tinham algum desconto — separa "seletor quebrado" de
    // "não há desconto de verdade".
    if (debugEnabled() && debugTotals) {
      console.log(
        `[debug] total: ${debugTotals.cards} cartão(ões) em ${config.queries.length} busca(s)` +
        ` | ${debugTotals.valid} oferta(s) válida(s)` +
        ` | ${debugTotals.withDiscount} com algum desconto (>0%)` +
        ` | ${all.length} com >= ${config.minDiscountPercent}%`
      );
      debugTotals = null;
    }
  }

  all.sort((a, b) => b.discountPct - a.discountPct || a.price - b.price);
  return all.slice(0, config.maxPerCheck);
}

// ---------- mensagem ----------
function formatBRL(value) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDeal(deal, link, headline) {
  // Formato pedido pelo Alex (17/12/2026), igual aos grupos de
  // promoção: foto do produto com esta legenda.
  // ✅ Nome do produto
  // 🔥 DE R$ X | POR R$ Y (-Z%)
  // 🔗 link
  const priceLine = deal.originalPrice
    ? `🔥 DE ${formatBRL(deal.originalPrice)} | POR *${formatBRL(deal.price)}* (-${deal.discountPct}%)`
    : `🔥 POR *${formatBRL(deal.price)}*`;
  const lines = [
    ...(headline ? [`*${headline}*`, ''] : []),
    `✅ *${deal.title}*`,
    '',
    priceLine,
    '',
    `🔗 ${link.url}`,
  ];
  // Sem #publicidade na mensagem, a pedido do Alex (17/12/2026).
  return lines.join('\n');
}

// Cupons da pagina oficial mercadolivre.com.br/cupons (pedido
// do Alex, 18/12/2026). A maioria dos cupons dessa pagina NAO tem
// codigo digitavel: a pessoa toca em "Aplicar" e o cupom entra na
// conta dela. Por isso o robo posta o desconto + condicoes + link
// da pagina, e so mostra codigo quando a pagina escreve
// "codigo: XXX" de forma explicita. (A primeira versao pegava
// qualquer palavra em caixa alta perto de um desconto e podia
// postar uma palavra comum como se fosse codigo.)
function parseCoupons(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const coupons = [];
  const seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/(\d{1,2}\s*%\s*OFF|R\$\s*[\d.]+(?:,\d{2})?\s*OFF)/i);
    if (!m || lines[i].length > 60) continue;
    const discount = m[1].replace(/\s+/g, ' ').toUpperCase();
    const conditions = [];
    let code = null;
    for (let j = i + 1; j < Math.min(lines.length, i + 7); j++) {
      const line = lines[j];
      if (/^(aplicar|pegar cupom|usar cupom|ver produtos|ativar)$/i.test(line)) break;
      if (/(\d{1,2}\s*%\s*OFF|R\$\s*[\d.]+(?:,\d{2})?\s*OFF)/i.test(line)) break;
      const codeMatch = line.match(/c[oó]digo[:\s]+([A-Z0-9]{5,20})\b/i);
      if (codeMatch) { code = codeMatch[1].toUpperCase(); continue; }
      if (/(compra m[ií]nima|acima de|limite|vence|v[aá]lid|acaba|em compras|desconto m[aá]ximo)/i.test(line)
        && line.length <= 90 && conditions.length < 3) {
        conditions.push(line);
      }
    }
    // Sem cupom de maquininha/Mercado Pago (pedido do Alex).
    const around = lines.slice(Math.max(0, i - 4), i + 7).join(' ');
    if (/(maquininha|mercado pago|point|taxa zero|leitores? de cart)/i.test(around)) continue;
    const key = (discount + '|' + conditions.join('|') + '|' + (code || ''))
      .toLowerCase().replace(/\s+/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    coupons.push({ key, discount, conditions, code });
    if (coupons.length >= 20) break;
  }
  return coupons;
}

async function fetchCoupons() {
  let browser = null;
  try {
    browser = await launchScraperBrowser();
    const page = await browser.newPage();
    await page.setUserAgent(USER_AGENT);
    await page.goto('https://www.mercadolivre.com.br/cupons', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await new Promise((r) => setTimeout(r, 5000));
    for (let i = 0; i < 5; i++) {
      await page.evaluate(() => window.scrollBy(0, 1200)).catch(() => null);
      await new Promise((r) => setTimeout(r, 1200));
    }
    const text = await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
    const coupons = parseCoupons(text);
    console.log(`[cupons] ${coupons.length} cupom(ns) encontrado(s) na pagina de cupons.`);
    return coupons;
  } catch (e) {
    console.error('[cupons] falha:', e.message);
    return [];
  } finally {
    if (browser) await browser.close().catch(() => null);
  }
}

module.exports = {
  parseCoupons,
  fetchCoupons,
  fetchDeals,
  fetchQuery,
  parseResults,
  toDeal,
  scrapeQuery,
  extractItemsFromPage,
  launchScraperBrowser,
  resolveInstalledChromePath,
  resolveChromeExecutablePath,
  BOT_PROFILE_DIR,
  idFromPermalink,
  parseBRL,
  applyAffiliateLink,
  loadAffiliateLinks,
  formatDeal,
  formatBRL,
};
