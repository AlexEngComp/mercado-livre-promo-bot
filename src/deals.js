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
// vazia. Por isso o navegador da raspagem abre com uma CÓPIA do
// perfil Default do Google Chrome do Alex (onde ele já está logado
// no ML) — veja prepareChromeProfileCopy() abaixo. A cópia é local,
// refeita a cada abertura, e está no .gitignore.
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
  const digits = String(text).replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toDeal({ id, title, price, originalPrice, permalink, badgePct }) {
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
  return { id, title, price, originalPrice: originalPrice || null, discountPct, permalink };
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

async function fetchQuery(query, limit, token) {
  const url = `${API_BASE}?q=${encodeURIComponent(query)}&limit=${limit}`;
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'mercado-livre-promo-bot/1.0',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`API Mercado Livre ${res.status} na busca "${query}": ${body.slice(0, 200)}`);
  }
  return parseResults(await res.json());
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
  const cards = document.querySelectorAll(
    'li.ui-search-layout__item, div.ui-search-result, li.ui-search-result,' +
    ' li.poly-card, div.poly-card'
  );
  cards.forEach((card) => {
    const linkEl = card.querySelector('a.ui-search-link, a.ui-search-item__group__element, a.poly-component__title');
    const permalink = linkEl ? linkEl.href : null;
    if (!permalink) return;
    // Um cartão poly pode estar aninhado dentro de um
    // li.ui-search-layout__item: desduplica pelo permalink.
    if (seenLinks.has(permalink)) return;
    seenLinks.add(permalink);
    const titleEl = card.querySelector(
      '.ui-search-item__title, .poly-component__title, h2 a'
    );
    const title = titleEl ? titleEl.textContent.trim() : linkEl.title || '';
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
    if (currentPriceEl) priceText = currentPriceEl.textContent;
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
    items.push({ title, priceText, originalText, badgePct, permalink });
  });
  return items;
}

// ---------- perfil do Chrome com login do Mercado Livre ----------
// O Mercado Livre mostra uma tela de login ("Olá! Para continuar,
// acesse sua conta...") para um Chrome limpo/headless, e com ela
// nenhum cartão de resultado aparece (0 cartões). A API também
// devolve 403 sem token e a criação do app no site do ML falhava,
// então a raspagem precisa rodar LOGADA.
//
// Solução: copiar o perfil Default do Google Chrome do Alex
// (onde ele já está logado no Mercado Livre) para uma pasta local
// do robô (src/.chrome-profile-copy) e abrir o Chrome da raspagem
// com essa cópia como userDataDir.
//
// A cópia reproduz a estrutura de uma pasta "User Data" do Chrome:
//   src/.chrome-profile-copy/Default/      <- perfil copiado
//   src/.chrome-profile-copy/Local State   <- arquivo com a chave
//                                             que descriptografa os cookies
// Isso importa por dois motivos:
//  1) userDataDir tem que ser a pasta "User Data", não o perfil em
//     si: passar a pasta do perfil direto faz o Chrome criar um
//     perfil Default novo e vazio dentro dela (ou seja, deslogado).
//  2) desde o Chrome 127 os cookies são criptografados com uma
//     chave guardada no arquivo "Local State" (app-bound encryption).
//     Sem copiar esse arquivo, os cookies copiados não podem ser
//     descriptografados e o Chrome abre deslogado — foi exatamente
//     o que aconteceu na primeira versão da cópia (só Default/,
//     sem "Local State": tela de login do ML continuou aparecendo).
//
// É uma CÓPIA, não o perfil ao vivo: usar o perfil ao vivo direto
// quebraria por causa do travamento (lock) do Chrome enquanto o
// Chrome normal dele está aberto. A cópia é refeita a cada abertura
// do navegador da raspagem, então o login fica sempre atualizado.
// Pastas de cache enormes (Cache, Code Cache, GPUCache) e arquivos
// de trava (SingletonLock etc.) são pulados para a cópia ser rápida.
// A cópia fica só no PC dele e está no .gitignore — nunca vai para
// o GitHub. Os cookies do Chrome são criptografados para o usuário/
// máquina dele, por isso a cópia só funciona no PC dele.
//
// Se a pasta do perfil (ou o "Local State") não existir, ou a cópia
// falhar, o navegador abre sem perfil e registra um aviso — o ML
// pode pedir login.
const CHROME_PROFILE_COPY_DIR = path.join(__dirname, '.chrome-profile-copy');
const PROFILE_SKIP_DIRS = new Set(['Cache', 'Code Cache', 'GPUCache']);
const PROFILE_SKIP_FILES = new Set(['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lock']);

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    try {
      if (entry.isDirectory()) {
        if (PROFILE_SKIP_DIRS.has(entry.name)) continue;
        copyDirSync(srcPath, destPath);
      } else if (entry.isFile()) {
        if (PROFILE_SKIP_FILES.has(entry.name)) continue;
        fs.copyFileSync(srcPath, destPath);
      }
    } catch {
      // Arquivo travado pelo Chrome aberto (ex.: Cookies em uso):
      // pula só esse arquivo e continua a cópia.
    }
  }
}

// Copia o perfil Default do Chrome + o arquivo "Local State" para
// a pasta local do robô, reproduzindo a estrutura de uma pasta
// "User Data" (cópia/Default + cópia/Local State), e devolve o
// caminho da cópia (a ser usado como userDataDir), ou null se não
// foi possível. Sem o "Local State", os cookies copiados não podem
// ser descriptografados e o Chrome abre deslogado.
function prepareChromeProfileCopy() {
  if (process.platform !== 'win32') return null;
  const home = process.env.USERPROFILE || '';
  if (!home) return null;
  const userData = path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data');
  const source = path.join(userData, 'Default');
  const localState = path.join(userData, 'Local State');
  if (!fs.existsSync(source)) {
    console.warn(
      '[ofertas] Perfil do Chrome não encontrado em ' + source +
      ' — o Mercado Livre pode pedir login e a busca voltar vazia.' +
      ' Entre no Mercado Livre no seu Chrome normal primeiro.'
    );
    return null;
  }
  if (!fs.existsSync(localState)) {
    console.warn(
      '[ofertas] Arquivo "Local State" do Chrome não encontrado em ' + localState +
      ' — sem ele os cookies copiados não podem ser descriptografados' +
      ' e o Mercado Livre pode pedir login.'
    );
    return null;
  }
  try {
    fs.rmSync(CHROME_PROFILE_COPY_DIR, { recursive: true, force: true });
    copyDirSync(source, path.join(CHROME_PROFILE_COPY_DIR, 'Default'));
    fs.copyFileSync(localState, path.join(CHROME_PROFILE_COPY_DIR, 'Local State'));
    return CHROME_PROFILE_COPY_DIR;
  } catch (e) {
    console.warn('[ofertas] Não consegui copiar o perfil do Chrome:', e.message,
      '— a busca vai sem login e o Mercado Livre pode pedir login.');
    return null;
  }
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

// Raspa uma busca com o navegador já aberto (reaproveitado entre queries).
async function scrapeQuery(query, limit, browser) {
  const page = await browser.newPage();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setViewport({ width: 1280, height: 900 });
    const url = `${SEARCH_BASE}${encodeURIComponent(query)}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page
      .waitForSelector('li.ui-search-layout__item, div.ui-search-result, li.poly-card, div.poly-card', { timeout: 20000 })
      .catch(() => null);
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
      const id = idFromPermalink(item.permalink);
      const price = parseBRL(item.priceText);
      const originalPrice = parseBRL(item.originalText);
      if (!id || !item.title || !price) continue;
      const deal = toDeal({ id, title: item.title, price, originalPrice, permalink: item.permalink, badgePct: item.badgePct });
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

async function launchScraperBrowser() {
  // Chrome: o instalado do Google primeiro (combina com o perfil
  // copiado), senão o Chrome 159 do cache do Puppeteer.
  const executablePath = resolveInstalledChromePath() || resolveChromeExecutablePath();
  // Perfil com o login do Mercado Livre (cópia local, refeita a cada
  // abertura). Sem ele, o ML mostra a tela de login e volta 0 cartões.
  const userDataDir = prepareChromeProfileCopy();
  // Modo com janela visível: SCRAPER_HEADED=1 abre o Chrome na tela
  // em vez de headless. Serve para testar uma vez se o ML deixa o
  // perfil logado passar quando o navegador é visível (o headless
  // pode ser detectado como robô mesmo com os cookies copiados).
  const headed = process.env.SCRAPER_HEADED === '1';
  // Debug (DEBUG_SCRAPER=1): o que o navegador vai usar de fato —
  // diz se o Chrome certo foi achado e se a cópia do perfil está
  // completa (sem Cookies / Local State, o login não funciona).
  if (debugEnabled()) {
    const cookiesPath = userDataDir ? path.join(userDataDir, 'Default', 'Cookies') : null;
    const networkCookiesPath = userDataDir ? path.join(userDataDir, 'Default', 'Network', 'Cookies') : null;
    const localStatePath = userDataDir ? path.join(userDataDir, 'Local State') : null;
    console.log(
      `[debug] navegador: headed=${headed}` +
      ` | chrome: ${executablePath || '(nenhum encontrado)'}` +
      ` | userDataDir: ${userDataDir || '(sem perfil)'}` +
      ` | Default/Cookies: ${cookiesPath ? (fs.existsSync(cookiesPath) ? 'existe' : 'FALTA') : '—'}` +
      ` | Default/Network/Cookies: ${networkCookiesPath ? (fs.existsSync(networkCookiesPath) ? 'existe' : 'FALTA') : '—'}` +
      ` | Local State: ${localStatePath ? (fs.existsSync(localStatePath) ? 'existe' : 'FALTA') : '—'}`
    );
  }
  return puppeteer.launch({
    headless: !headed,
    ...(executablePath ? { executablePath } : {}),
    ...(userDataDir ? { userDataDir } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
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

// ---------- fetchDeals ----------
// Com token (ML_ACCESS_TOKEN): API. Sem token: raspagem via Chrome.
// Filtra desconto mínimo, ordena por desconto (maior primeiro) e
// devolve no máximo maxPerCheck ofertas.
async function fetchDeals(config, token) {
  const all = [];
  const seen = new Set();
  const keep = (d) => {
    if (seen.has(d.id)) return;
    seen.add(d.id);
    if (d.discountPct >= config.minDiscountPercent) all.push(d);
  };

  if (token) {
    for (const q of config.queries) {
      try {
        const deals = await fetchQuery(q, config.resultsPerQuery, token);
        deals.forEach(keep);
      } catch (e) {
        console.error(`[ofertas] busca "${q}" falhou:`, e.message);
      }
    }
  } else {
    let browser = null;
    if (debugEnabled()) debugTotals = { cards: 0, valid: 0, withDiscount: 0 };
    try {
      browser = await launchScraperBrowser();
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
    } finally {
      if (browser) await browser.close().catch(() => null);
    }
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

function formatDeal(deal, link) {
  // Com desconto: mostra "De X por Y" e o %. Sem desconto (o robô
  // agora posta todas as ofertas), mostra só o preço atual.
  const priceLines = deal.originalPrice
    ? [
        `💰 De ${formatBRL(deal.originalPrice)} por *${formatBRL(deal.price)}*`,
        `📉 Desconto de *${deal.discountPct}%*`,
      ]
    : [`💰 *${formatBRL(deal.price)}*`];
  const lines = [
    `🔥 *${deal.title}*`,
    '',
    ...priceLines,
    '',
    `🛒 ${link.url}`,
  ];
  if (!link.affiliated) {
    lines.push('', '⚠️ Link sem afiliado: configure o link de afiliado no src/config.js (veja o README).');
  }
  return lines.join('\n');
}

module.exports = {
  fetchDeals,
  fetchQuery,
  parseResults,
  toDeal,
  scrapeQuery,
  extractItemsFromPage,
  launchScraperBrowser,
  prepareChromeProfileCopy,
  resolveInstalledChromePath,
  copyDirSync,
  idFromPermalink,
  parseBRL,
  applyAffiliateLink,
  loadAffiliateLinks,
  formatDeal,
  formatBRL,
};
