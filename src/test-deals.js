// Teste do buscador de ofertas — sem WhatsApp.
// Uso: node src/test-deals.js
// 1) Tenta a API pública do Mercado Livre de verdade.
// 2) Se a API falhar (ex.: 403 neste servidor), testa o filtro e a
//    formatação com uma resposta de exemplo da API, para provar que
//    a lógica de desconto/ordenação funciona.
const config = require('./config');
const { fetchDeals, parseResults, formatDeal, applyAffiliateLink } = require('./deals');

const SAMPLE_API_RESPONSE = {
  results: [
    { id: 'MLB111', title: 'Smartphone X 128GB', price: 1499, original_price: 1999, permalink: 'https://produto.mercadolivre.com.br/MLB111', thumbnail: '', category_id: 'MLB1051' },
    { id: 'MLB222', title: 'Fone de Ouvido Y', price: 89, original_price: 199, permalink: 'https://produto.mercadolivre.com.br/MLB222', thumbnail: '', category_id: 'MLB1051' },
    { id: 'MLB333', title: 'Notebook Z', price: 2999, original_price: 3199, permalink: 'https://produto.mercadolivre.com.br/MLB333', thumbnail: '', category_id: 'MLB1652' },
    { id: 'MLB444', title: 'TV 50 polegadas', price: 1800, original_price: null, permalink: 'https://produto.mercadolivre.com.br/MLB444', thumbnail: '', category_id: 'MLB1002' },
  ],
};

(async () => {
  console.log('--- 1) API pública do Mercado Livre (ao vivo) ---');
  try {
    const deals = await fetchDeals({ ...config, queries: ['smartphone', 'fone de ouvido'], maxPerCheck: 5 }, process.env.ML_ACCESS_TOKEN || null);
    console.log(`OK — ${deals.length} oferta(s) com >= ${config.minDiscountPercent}% de desconto:`);
    deals.forEach((d) => console.log(`  - ${d.title} | de R$ ${d.originalPrice} por R$ ${d.price} (-${d.discountPct}%) | ${d.permalink}`));
  } catch (e) {
    console.log('FALHOU (ao vivo):', e.message);
  }

  console.log('\n--- 2) Lógica de filtro/formatação (resposta de exemplo) ---');
  const parsed = parseResults(SAMPLE_API_RESPONSE);
  const filtered = parsed
    .filter((d) => d.discountPct >= config.minDiscountPercent)
    .sort((a, b) => b.discountPct - a.discountPct);
  console.log(`De ${parsed.length} anúncios, ${filtered.length} com >= ${config.minDiscountPercent}% de desconto:`);
  filtered.forEach((d) => {
    console.log(`  - ${d.title} (-${d.discountPct}%)`);
    console.log(formatDeal(d, applyAffiliateLink(d, config, {})));
    console.log('---');
  });
})();
