// Teste do buscador de ofertas — sem WhatsApp.
// Uso: node src/test-deals.js
// Sem ML_ACCESS_TOKEN: testa a raspagem da página de busca ao vivo
// (Chrome headless, igual ao robô). Com ML_ACCESS_TOKEN: testa a API.
// Se a busca ao vivo falhar (ex.: captcha neste servidor), testa o
// filtro e a formatação com uma resposta de exemplo, para provar que
// a lógica de desconto/ordenação funciona.
const config = require('./config');
const { fetchDeals, parseResults, toDeal, formatDeal, applyAffiliateLink } = require('./deals');
const { getAccessToken } = require('./ml-auth');

const SAMPLE_API_RESPONSE = {
  results: [
    { id: 'MLB111', title: 'Smartphone X 128GB', price: 1499, original_price: 1999, permalink: 'https://produto.mercadolivre.com.br/MLB111', thumbnail: '', category_id: 'MLB1051' },
    { id: 'MLB222', title: 'Fone de Ouvido Y', price: 89, original_price: 199, permalink: 'https://produto.mercadolivre.com.br/MLB222', thumbnail: '', category_id: 'MLB1051' },
    { id: 'MLB333', title: 'Notebook Z', price: 2999, original_price: 3199, permalink: 'https://produto.mercadolivre.com.br/MLB333', thumbnail: '', category_id: 'MLB1652' },
    { id: 'MLB444', title: 'TV 50 polegadas', price: 1800, original_price: null, permalink: 'https://produto.mercadolivre.com.br/MLB444', thumbnail: '', category_id: 'MLB1002' },
  ],
};

(async () => {
  const token = await getAccessToken();
  // Debug da raspagem ligado no teste (DEBUG_SCRAPER=1): por busca,
  // quantos cartões foram achados e o detalhe dos 3 primeiros.
  // O robô no WhatsApp não define essa variável e fica silencioso.
  process.env.DEBUG_SCRAPER = '1';
  console.log(`--- 1) Busca ao vivo (${token ? 'API com token' : 'raspagem via Chrome, sem token'}) ---`);
  try {
    const deals = await fetchDeals({ ...config, queries: ['smartphone', 'fone de ouvido'], maxPerCheck: 5 }, token);
    console.log(`OK — ${deals.length} oferta(s) com >= ${config.minDiscountPercent}% de desconto:`);
    deals.forEach((d) => console.log(`  - ${d.title} | de R$ ${d.originalPrice} por R$ ${d.price} (-${d.discountPct}%) | ${d.permalink}`));
    if (!deals.length) console.log('  (nenhuma oferta com desconto mínimo nessas buscas — o filtro funcionou, só não havia oferta)');
  } catch (e) {
    console.log('FALHOU (ao vivo):', e.message);
    if (/executablePath/i.test(e.message)) {
      console.log('Dica: o Chrome não foi encontrado. Rode com PUPPETEER_EXECUTABLE_PATH apontando para o chrome.exe, ou use o start-windows.bat.');
    }
  }

  console.log('\n--- 2) Lógica de filtro/formatação (resposta de exemplo) ---');
  const parsed = parseResults(SAMPLE_API_RESPONSE);
  // Caso do selo OFF: sem preço original riscado, só "25% OFF" no cartão.
  const badgeOnly = toDeal({ id: 'MLB555', title: 'Parafusadeira 12V', price: 299, originalPrice: null, permalink: 'https://produto.mercadolivre.com.br/MLB555', badgePct: 40 });
  parsed.push(badgeOnly);
  const filtered = parsed
    .filter((d) => d.discountPct >= config.minDiscountPercent)
    .sort((a, b) => b.discountPct - a.discountPct);
  console.log(`De ${parsed.length} anúncios, ${filtered.length} com >= ${config.minDiscountPercent}% de desconto (inclui 1 só com selo OFF, sem preço riscado):`);
  filtered.forEach((d) => {
    console.log(`  - ${d.title} (-${d.discountPct}%)`);
    console.log(formatDeal(d, applyAffiliateLink(d, config, {})));
    console.log('---');
  });
})();
