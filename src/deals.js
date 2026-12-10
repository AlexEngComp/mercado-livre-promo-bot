// O Melhor Preço — buscar ofertas no Mercado Livre (site MLB)
// Fonte: API pública api.mercadolibre.com/sites/MLB/search
// Sem credencial ela pode devolver 403 em alguns IPs/servidores
// (foi o que aconteceu neste servidor de testes); com um token de
// aplicativo do Mercado Livre (developers.mercadolivre.com.br,
// gratuito) ou rodando no PC de casa, a busca funciona.
// Passe o token em ML_ACCESS_TOKEN (variável de ambiente ou .env).
// Sem token, a busca é feita sem autenticação, como a API pública
// documenta.

const fs = require('fs');
const path = require('path');

const API_BASE = 'https://api.mercadolibre.com/sites/MLB/search';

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

// ---------- busca na API ----------
// results: [{ id, title, price, original_price, permalink, thumbnail, category_id }]
function parseResults(json) {
  const results = (json && json.results) || [];
  return results
    .map((r) => {
      const price = Number(r.price);
      const original = r.original_price ? Number(r.original_price) : null;
      const discountPct = original && original > price
        ? Math.round(((original - price) / original) * 100)
        : 0;
      return {
        id: r.id,
        title: r.title,
        price,
        originalPrice: original,
        discountPct,
        permalink: r.permalink,
        thumbnail: r.thumbnail,
        categoryId: r.category_id,
      };
    })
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

// Busca em todas as queries, filtra desconto mínimo, ordena por
// desconto (maior primeiro) e devolve no máximo maxPerCheck ofertas.
async function fetchDeals(config, token) {
  const all = [];
  const seen = new Set();
  for (const q of config.queries) {
    try {
      const deals = await fetchQuery(q, config.resultsPerQuery, token);
      for (const d of deals) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        if (d.discountPct >= config.minDiscountPercent) all.push(d);
      }
    } catch (e) {
      console.error(`[ofertas] busca "${q}" falhou:`, e.message);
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
  const lines = [
    `🔥 *${deal.title}*`,
    '',
    `💰 De ${formatBRL(deal.originalPrice)} por *${formatBRL(deal.price)}*`,
    `📉 Desconto de *${deal.discountPct}%*`,
    '',
    `🛒 ${link.url}`,
  ];
  if (!link.affiliated) {
    lines.push('', '⚠️ Link sem afiliado: configure o link de afiliado no src/config.js (veja o README).');
  }
  return lines.join('\n');
}

module.exports = { fetchDeals, fetchQuery, parseResults, applyAffiliateLink, loadAffiliateLinks, formatDeal, formatBRL };
