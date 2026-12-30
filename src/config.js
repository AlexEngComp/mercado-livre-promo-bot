// O Melhor Preço — configuração do robô de promoções
// Edite aqui: nome do grupo, frequência, desconto mínimo e buscas.

module.exports = {
  // Nome exato do grupo do WhatsApp onde as promoções vão ser postadas.
  // O robô lista os grupos que encontra ao ligar; se o nome não bater,
  // ele NÃO posta nada e avisa no terminal.
  groupName: 'o melhor preço',

  // Canal separado só de cosméticos (Alex, 17/12/2026). O nome
  // tem que bater com o canal criado no WhatsApp.
  cosmeticsChannelName: 'O Melhor Preço de Cosméticos',
  cosmeticsQueries: ['cosméticos', 'perfume', 'maquiagem', 'skincare', 'shampoo', 'protetor solar', 'hidratante corporal', 'batom'],

  // Verificar promoções a cada 15 minutos (pedido do Alex, 18/12/2026).
  checkIntervalMinutes: 15,

  // Máximo de ofertas novas por verificação (para não inundar o grupo).
  // Com verificação a cada 20 min, 2 por rodada = até 6/hora por canal
  // (5 por rodada daria até 15/hora). Ajuste do Alex pendente, 17/12/2026.
  maxPerCheck: 5,

  // Candidatas por rodada: a IA escolhe as 5 melhores dessas.
  // Maior = rodada mais lenta (gera link de afiliado de todas).
  candidatePool: 10,

  // Desconto mínimo em % para uma oferta entrar no grupo.
  // 0 = postar TODAS as ofertas encontradas (pedido do Alex, 2026-12-10).
  // Para voltar a filtrar só com desconto, suba de novo (ex.: 15).
  minDiscountPercent: 0,

  // Buscas no Mercado Livre (site MLB). Foco do Alex, 2026-12-10:
  // eletrônicos, produtos para carro e ferramentas.
  queries: [
    // Eletrônicos
    'smartphone',
    'notebook',
    'fone de ouvido',
    'televisão',
    'smartwatch',
    'videogame',
    'tablet',
    'caixa de som bluetooth',
    // Produtos para carro
    'multimídia automotiva',
    'som automotivo',
    'pneu',
    'capa de banco carro',
    'aspirador automotivo',
    // Ferramentas
    'furadeira',
    'parafusadeira',
    'serra circular',
    'esmerilhadeira',
    'kit ferramentas',
  ],

  // Quantos resultados pedir por busca (API) ou ler por página (raspagem).
  resultsPerQuery: 20,

  // Pausa entre uma busca e outra na raspagem, em milissegundos.
  // Evita muitas requisições seguidas ao site.
  scrapeDelayMs: 3000,

  // ---- Link de afiliado ----
  // IMPORTANTE: os links meli.la são links curtos POR PRODUTO, criados
  // no painel de afiliados do Mercado Livre. Não existe uma forma
  // pública de gerar um meli.la automaticamente sem as credenciais
  // do afiliado, e este robô NÃO inventa link nem token.
  //
  // Como funciona hoje: o robô posta o permalink do produto
  // (o link normal do anúncio). Para aplicar o seu link de afiliado:
  //
  // Opção A (recomendada, quando o Mercado Livre der um parâmetro
  // de afiliado): coloque o modelo aqui, com {url} no lugar do link.
  // Exemplo: affiliateLinkTemplate: 'https://www.mercadolivre.com.br/sec/XYZ?url={url}'
  //   — troque XYZ pelo que o painel de afiliados indicar.
  //
  // Opção B (link curto por produto): gere o meli.la no painel para
  // cada produto e cole no arquivo src/affiliate-links.json no formato
  // { "MLB1234567890": "https://meli.la/2ZbvFwa" } — o robô usa o
  // link curto quando existir um para aquele anúncio.
  //
  // Enquanto nenhum dos dois estiver configurado, o robô posta o link
  // normal do produto (sem comissão) e avisa isso no terminal.
  affiliateLinkTemplate: null, // ex.: 'https://...?url={url}'
  affiliateLinksFile: 'affiliate-links.json',

  // Fuso horário dos registros.
  timezone: 'America/Sao_Paulo',
};
