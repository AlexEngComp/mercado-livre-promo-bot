// O Melhor Preço — Robô de promoções do Mercado Livre para WhatsApp
// Protótipo com whatsapp-web.js (QR Code), mesmo estilo do robô Lunares.
// Rode: npm install && npm start, escaneie o QR com o seu WhatsApp.
// O robô lista os grupos que encontra, procura o grupo configurado
// em src/config.js e posta no máximo 5 ofertas novas por hora.
// NÃO posta nada até encontrar o grupo pelo nome exato.
// Para produção / negócio, o caminho recomendado é migrar para a
// API oficial do WhatsApp Business (Meta Cloud API) — mesmo fluxo,
// só muda a camada de envio/recebimento. Veja o README.

const fs = require('fs');
const path = require('path');
const qrcode = require('qrcode-terminal');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const config = require('./config');
const { fetchDeals, fetchCoupons, applyAffiliateLink, formatDeal, loadAffiliateLinks } = require('./deals');
const { getAccessToken } = require('./ml-auth');
const { headlinesFor } = require('./headlines');
const { aiHeadlines, aiPick } = require('./ai');

const POSTED_PATH = path.join(__dirname, 'posted.json');

// ---------- já postados (não repetir a mesma oferta) ----------
// Formato: { "MLB1234567890": "2026-12-10T14:00:00.000Z", ... }
function loadPosted() {
  try {
    return JSON.parse(fs.readFileSync(POSTED_PATH, 'utf8'));
  } catch {
    return {};
  }
}
function savePosted(posted) {
  fs.writeFileSync(POSTED_PATH, JSON.stringify(posted, null, 2));
}

// Chamada da oferta: se o Alex salvou a chave do Gemini em
// src/.gemini-key.txt, a IA escreve; senao, ou se ela falhar,
// usa as frases da Ginga em src/headlines.js.
async function getHeadlines(deals, tone) {
  const ai = await aiHeadlines(deals, tone);
  const mine = headlinesFor(deals);
  return deals.map((_, i) => (ai && ai[i]) || mine[i]);
}

// IA escolhe as melhores de uma lista maior; se ela parar/falhar,
// o robo assume e posta as primeiras (maior desconto) como antes.
async function pickBest(deals, count, tone) {
  const idx = await aiPick(deals, count, tone);
  if (!idx) return deals.slice(0, count);
  return idx.map((i) => deals[i]);
}

// Oferta do dia: uma vez por dia, a melhor da rodada ganha selo.
const OFERTA_DIA_PATH = path.join(__dirname, 'oferta-do-dia.json');
function markOfertaDoDia(deals, headlines) {
  try {
    const today = new Date().toLocaleDateString('pt-BR');
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(OFERTA_DIA_PATH, 'utf8')); } catch {}
    if (saved.day === today || !deals.length) return headlines;
    let best = 0;
    deals.forEach((d, i) => { if ((d.discountPct || 0) > (deals[best].discountPct || 0)) best = i; });
    headlines[best] = `🏆 OFERTA DO DIA 🏆 ${headlines[best]}`;
    fs.writeFileSync(OFERTA_DIA_PATH, JSON.stringify({ day: today, title: deals[best].title }));
    console.log('[ia] oferta do dia marcada:', deals[best].title);
  } catch {}
  return headlines;
}

// ---------- WhatsApp ----------
const client = new Client({
  authStrategy: new LocalAuth({ dataPath: path.join(__dirname, '.wwebjs_auth') }),
  puppeteer: {
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--mute-audio'],
    // Se o Chrome baixado for outra versão, aponte para ele:
    // set PUPPETEER_EXECUTABLE_PATH=C:\Users\alex_\.cache\puppeteer\chrome\win64-159.0.8154.59\chrome-win64\chrome.exe
    ...(process.env.PUPPETEER_EXECUTABLE_PATH
      ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH }
      : {}),
  },
});

client.on('qr', (qr) => {
  console.log('Escaneie o QR Code com o seu WhatsApp:');
  qrcode.generate(qr, { small: true });
});
client.on('auth_failure', (m) => console.error('Falha de autenticação:', m));

let groupChat = null;
let channelChat = null;
let cosmeticsChannelChat = null;

async function findGroup() {
  const chats = await client.getChats();
  const groups = chats.filter((c) => c.isGroup);
  console.log(`[grupo] ${groups.length} grupo(s) encontrado(s):`);
  groups.forEach((g) => console.log(`  - ${g.name}`));
  const wanted = config.groupName.trim().toLowerCase();
  groupChat = groups.find((g) => (g.name || '').trim().toLowerCase() === wanted) || null;
  if (!groupChat) {
    console.error(
      `[grupo] ❌ Grupo "${config.groupName}" NÃO encontrado. ` +
      'Crie o grupo no WhatsApp, adicione o número do robô e reinicie. ' +
      'Nenhuma oferta será postada até o grupo existir.'
    );
  } else {
    console.log(`[grupo] ✅ Grupo encontrado: "${groupChat.name}"`);
  }
  // Canal do WhatsApp (criado pelo Alex em 17/12/2026): posta as
  // mesmas ofertas lá também, se encontrar pelo nome.
  let channels = chats.filter((c) => c.isChannel || (c.id && c.id.server === 'newsletter'));
  if (!channels.length && typeof client.getChannels === 'function') {
    try { channels = await client.getChannels(); } catch (e) { console.error('[canal] getChannels falhou:', e.message); }
  }
  console.log(`[canal] ${channels.length} canal(is) encontrado(s):`);
  channels.forEach((c) => console.log(`  - ${c.name}`));
  channelChat = channels.find((c) => (c.name || '').trim().toLowerCase() === wanted) || null;
  if (channelChat) console.log(`[canal] ✅ Canal encontrado: "${channelChat.name}"`);
  else console.log('[canal] Canal não encontrado; postando só no grupo.');
  const wantedCosmetics = (config.cosmeticsChannelName || '').trim().toLowerCase();
  cosmeticsChannelChat = wantedCosmetics
    ? channels.find((c) => (c.name || '').trim().toLowerCase() === wantedCosmetics) || null
    : null;
  if (cosmeticsChannelChat) console.log(`[canal] ✅ Canal de cosméticos encontrado: "${cosmeticsChannelChat.name}"`);
  return groupChat;
}

let checking = false;
async function checkAndPost() {
  // Nunca duas verificações ao mesmo tempo: se uma demorar, a
  // próxima hora pula em vez de abrir outro Chrome por cima.
  if (checking) { console.log('[ofertas] Verificação anterior ainda rodando; pulando esta.'); return; }
  checking = true;
  try { await checkAndPostInner(); } finally { checking = false; }
}
async function checkAndPostInner() {
  if (!groupChat) {
    console.log('[ofertas] Grupo não encontrado; verificando só cosméticos.');
    await checkCosmetics(await getAccessToken());
    return;
  }
  console.log(`[ofertas] Verificando promoções (${new Date().toLocaleString('pt-BR')})...`);
  // Token da API (auth-ml feito uma vez, renovado sozinho) ou
  // ML_ACCESS_TOKEN manual. Sem token, fetchDeals raspa via Chrome.
  const token = await getAccessToken();
  const posted = loadPosted();
  let deals;
  try {
    // Já postados fora da busca: as 5 vagas vão para ofertas novas,
    // e o link de afiliado só é gerado para quem vai postar.
    deals = await fetchDeals({ ...config, maxPerCheck: config.candidatePool || 10 }, token, new Set(Object.keys(posted)));
  } catch (e) {
    console.error('[ofertas] Falha ao buscar ofertas:', e.message);
    await checkCosmetics(token);
    return;
  }
  const fresh = await pickBest(deals.filter((d) => !posted[d.id]), config.maxPerCheck);
  if (!fresh.length) {
    console.log('[ofertas] Nenhuma oferta nova com desconto nesta verificação.');
    await checkCosmetics(token);
    return;
  }
  const affiliateLinks = loadAffiliateLinks(config);
  let affiliatedCount = 0;
  const headlines = markOfertaDoDia(fresh, await getHeadlines(fresh));
  for (let i = 0; i < fresh.length; i++) {
    const deal = fresh[i];
    const link = applyAffiliateLink(deal, config, affiliateLinks);
    if (link.affiliated) affiliatedCount += 1;
    try {
      const text = formatDeal(deal, link, headlines && headlines[i]);
      // Posta com a foto do produto e a oferta na legenda.
      // Se a foto falhar, posta só o texto.
      let sent = false;
      const targets = [channelChat].filter(Boolean); // só canais, a pedido do Alex (17/12/2026)
      for (const target of targets) {
        let ok = false;
        if (deal.image && /^https?:\/\//.test(deal.image)) {
          try {
            let media;
            try { media = await MessageMedia.fromUrl(deal.image, { unsafeMime: true }); }
            catch { media = await MessageMedia.fromUrl(deal.imageFallback || deal.image, { unsafeMime: true }); }
            await target.sendMessage(media, { caption: text });
            ok = true;
          } catch (e) {
            console.error(`[ofertas] foto de ${deal.id} falhou em ${target.name}, postando só texto:`, e.message);
          }
        }
        if (!ok) await target.sendMessage(text, { linkPreview: false });
        sent = true;
      }
      posted[deal.id] = new Date().toISOString();
      posted['titulo:' + (deal.title || '').toLowerCase().replace(/\s+/g, ' ').trim()] = new Date().toISOString();
      console.log(`[ofertas] ✅ Postado: ${deal.title} (-${deal.discountPct}%)`);
    } catch (e) {
      console.error(`[ofertas] Falha ao postar ${deal.id}:`, e.message);
    }
  }
  savePosted(posted);
  if (!affiliatedCount) {
    console.log('[ofertas] ⚠️ Nenhum link de afiliado configurado: as ofertas foram postadas com o link normal do produto (sem comissão). Veja o README.');
  }
  console.log(`[ofertas] ${fresh.length} oferta(s) nova(s) nesta verificação.`);
  await checkCosmetics(token);
  await checkChannelCoupons();
  await checkCoupons();
}


// Cupons do canal oficial "Afiliados e Criadores Mercado Livre"
// (pedido do Alex, 19/12/2026): le mensagens novas com cupom e
// reposta no canal principal, sem repetir.
const POSTED_CHANNEL_COUPONS_PATH = path.join(__dirname, 'posted-canal-cupons.json');
async function checkChannelCoupons() {
  if (!channelChat) return;
  try {
    const chats = await client.getChats();
    let channels = chats.filter((c) => c.isChannel || (c.id && c.id.server === 'newsletter'));
    if (!channels.length && typeof client.getChannels === 'function') channels = await client.getChannels();
    const source = channels.find((c) => (c.name || '').toLowerCase().includes('afiliados e criadores'));
    if (!source) { console.log('[cupons-canal] canal oficial nao encontrado.'); return; }
    let posted = null;
    try { posted = JSON.parse(fs.readFileSync(POSTED_CHANNEL_COUPONS_PATH, 'utf8')); } catch {}
    const msgs = await source.fetchMessages({ limit: 20 });
    // Primeira rodada: so registra o que ja existe no canal, sem
    // repostar. Cupom antigo pode ja ter vencido (o do print do
    // Alex era das 15:03 do dia anterior). Daqui em diante, so
    // mensagem nova entra.
    if (!posted) {
      posted = {};
      for (const msg of msgs) {
        const id = msg.id && msg.id._serialized ? msg.id._serialized : (msg.body || '').slice(0, 80);
        if (id) posted[id] = new Date().toISOString();
      }
      fs.writeFileSync(POSTED_CHANNEL_COUPONS_PATH, JSON.stringify(posted, null, 2));
      console.log('[cupons-canal] primeira rodada: cupons antigos registrados sem repostar; os proximos novos serao repostados.');
      return;
    }
    let count = 0;
    for (const msg of msgs) {
      const text = msg.body || '';
      if (!/cupom|OFF/i.test(text)) continue;
      const id = msg.id && msg.id._serialized ? msg.id._serialized : text.slice(0, 80);
      if (posted[id]) continue;
      // Reposta com a imagem original quando tiver; se falhar, so o texto.
      let sent = false;
      if (msg.hasMedia) {
        try {
          const media = await msg.downloadMedia();
          if (media) { await channelChat.sendMessage(media, { caption: text }); sent = true; }
        } catch (e) { console.error('[cupons-canal] imagem falhou, postando so texto:', e.message); }
      }
      if (!sent) await channelChat.sendMessage(text);
      posted[id] = new Date().toISOString();
      count++;
      if (count >= 3) break;
    }
    fs.writeFileSync(POSTED_CHANNEL_COUPONS_PATH, JSON.stringify(posted, null, 2));
    console.log(`[cupons-canal] ${count} cupom(ns) novo(s) repostado(s).`);
  } catch (e) { console.error('[cupons-canal] falhou:', e.message); }
}

const COUPON_LINES = [
  '🚨 *NOVO CUPOM MERCADO LIVRE* 🚨',
  '🎟️ *CUPOM NOVO PRA ECONOMIZAR* 🎟️',
  '💸 *DESCONTO EXTRA COM CUPOM* 💸',
];
function pickCouponLine() {
  return COUPON_LINES[Math.floor(Math.random() * COUPON_LINES.length)];
}

// Cupons do Mercado Livre (pedido do Alex, 18/12/2026): posta
// cupons novos no canal principal, sem repetir. A pagina tem
// milhares de cupons, entao confere no maximo a cada 12 horas
// (ate 3 por vez) para nao lotar o canal. A maioria nao tem
// codigo: a pessoa toca em "Aplicar" na pagina e o cupom entra
// na conta dela.
const POSTED_COUPONS_PATH = path.join(__dirname, 'posted-cupons.json');
const COUPONS_INTERVAL_MS = 12 * 60 * 60 * 1000;
async function checkCoupons() {
  if (!channelChat) return;
  let posted = {};
  try { posted = JSON.parse(fs.readFileSync(POSTED_COUPONS_PATH, 'utf8')); } catch {}
  const last = Date.parse(posted._ultimaVerificacao || '');
  if (Number.isFinite(last) && Date.now() - last < COUPONS_INTERVAL_MS) { console.log('[cupons] aguardando 12h desde a ultima verificacao.'); return; }
  const coupons = await fetchCoupons();
  if (!coupons.length) { console.log('[cupons] nenhum cupom encontrado nesta rodada.'); return; }
  posted._ultimaVerificacao = new Date().toISOString();
  const fresh = coupons.filter((c) => !posted[c.key]).slice(0, 3);
  for (const c of fresh) {
    const lines = [pickCouponLine(), 'Toque na imagem para ativar o cupom', 'https://www.mercadolivre.com.br/cupons', ''];
    if (c.code) lines.push(`🎟️ *${c.code}*`);
    lines.push(`🔥 *${c.discount}*`);
    for (const condition of c.conditions) lines.push(condition);
    lines.push('Pode esgotar!');
    try {
      const media = MessageMedia.fromFilePath(path.join(__dirname, '..', 'cupom.png'));
      await channelChat.sendMessage(media, { caption: lines.join('\n') });
      posted[c.key] = new Date().toISOString();
      console.log(`[cupons] ✅ Postado cupom ${c.discount}`);
    } catch (e) { console.error('[cupons] falha ao postar:', e.message); }
  }
  fs.writeFileSync(POSTED_COUPONS_PATH, JSON.stringify(posted, null, 2));
}

// Canal separado só de cosméticos (pedido do Alex, 17/12/2026).
const POSTED_COSMETICS_PATH = path.join(__dirname, 'posted-cosmeticos.json');
async function checkCosmetics(token) {
  if (!cosmeticsChannelChat) return;
  let posted = {};
  try { posted = JSON.parse(fs.readFileSync(POSTED_COSMETICS_PATH, 'utf8')); } catch {}
  const cosmeticsConfig = {
    ...config,
    useOffersPage: false,
    queries: config.cosmeticsQueries || ['cosméticos', 'perfume', 'maquiagem', 'skincare', 'shampoo', 'protetor solar'],
  };
  let deals;
  try {
    deals = await fetchDeals({ ...cosmeticsConfig, maxPerCheck: config.candidatePool || 10 }, token, new Set(Object.keys(posted)));
  } catch (e) {
    console.error('[cosméticos] Falha ao buscar:', e.message);
    return;
  }
  const affiliateLinks = loadAffiliateLinks(config);
  const freshCosmetics = await pickBest(deals.filter((d) => !posted[d.id]), config.maxPerCheck, 'cosmeticos e beleza');
  const headlines = await getHeadlines(freshCosmetics, 'cosmeticos e beleza');
  for (let i = 0; i < freshCosmetics.length; i++) {
    const deal = freshCosmetics[i];
    const link = applyAffiliateLink(deal, config, affiliateLinks);
    const text = formatDeal(deal, link, headlines && headlines[i]);
    try {
      let ok = false;
      if (deal.image && /^https?:\/\//.test(deal.image)) {
        try {
          let media;
          try { media = await MessageMedia.fromUrl(deal.image, { unsafeMime: true }); }
          catch { media = await MessageMedia.fromUrl(deal.imageFallback || deal.image, { unsafeMime: true }); }
          await cosmeticsChannelChat.sendMessage(media, { caption: text });
          ok = true;
        } catch {}
      }
      if (!ok) await cosmeticsChannelChat.sendMessage(text, { linkPreview: false });
      posted[deal.id] = new Date().toISOString();
      console.log(`[cosméticos] ✅ Postado: ${deal.title} (-${deal.discountPct}%)`);
    } catch (e) {
      console.error(`[cosméticos] Falha ao postar ${deal.id}:`, e.message);
    }
  }
  fs.writeFileSync(POSTED_COSMETICS_PATH, JSON.stringify(posted, null, 2));
}

client.on('ready', async () => {
  console.log('✅ O Melhor Preço — robô pronto e conectado.');
  await findGroup();
  await checkAndPost();
  const ms = config.checkIntervalMinutes * 60 * 1000;
  setInterval(checkAndPost, ms);
  console.log(`[ofertas] Próxima verificação em ${config.checkIntervalMinutes} minuto(s).`);
});

client.initialize();
