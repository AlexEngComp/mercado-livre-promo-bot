// Chamadas das ofertas escritas pela Ginga (30/12/2026).
// O Alex pediu que fosse eu a escrever, não o Gemini: entao as
// frases moram aqui, o robo so escolhe a certa para cada produto
// pela categoria e pelo tamanho do desconto. Sem chave, sem custo,
// sem internet. Para mudar o tom, edite as listas abaixo.

const CATEGORIES = [
  {
    emoji: '🎧',
    words: ['fone', 'headphone', 'caixa de som', 'soundbar', 'microfone'],
    lines: [
      'Som top com preço que caiu bonito!',
      'Pra ouvir música sem gastar muito!',
      'Qualidade de som pagando menos!',
    ],
  },
  {
    emoji: '📱',
    words: ['celular', 'smartphone', 'iphone', 'tablet', 'capa', 'carregador', 'smartwatch', 'relogio inteligente'],
    lines: [
      'Tecnologia boa sem pesar no bolso!',
      'Seu próximo upgrade tá aqui!',
      'Preço baixo pra trocar de aparelho!',
    ],
  },
  {
    emoji: '🎮',
    words: ['game', 'jogo', 'controle', 'console', 'playstation', 'xbox', 'nintendo', 'cadeira gamer', 'teclado', 'mouse'],
    lines: [
      'Pra jogar gastando bem menos!',
      'Setup gamer com desconto de verdade!',
      'Corre que gamer não deixa passar!',
    ],
  },
  {
    emoji: '🏠',
    words: ['air fryer', 'fritadeira', 'panela', 'cafeteira', 'aspirador', 'ventilador', 'liquidificador', 'micro-ondas', 'geladeira', 'fogao', 'maquina de lavar', 'colchao', 'sofa', 'luminaria'],
    lines: [
      'Pra deixar a casa completa pagando menos!',
      'Praticidade em casa com preço baixo!',
      'Aquela ajuda em casa que faltava!',
    ],
  },
  {
    emoji: '💄',
    words: ['perfume', 'maquiagem', 'batom', 'base', 'skincare', 'shampoo', 'condicionador', 'protetor solar', 'hidratante', 'serum', 'creme', 'esmalte', 'mascara'],
    lines: [
      'Autocuidado com precinho que a gente ama!',
      'Pra ficar ainda mais bonita gastando menos!',
      'Seu ritual de beleza mais barato hoje!',
    ],
  },
  {
    emoji: '👟',
    words: ['tenis', 'sapato', 'camiseta', 'calca', 'vestido', 'bolsa', 'mochila', 'oculos', 'bone', 'jaqueta'],
    lines: [
      'Estilo novo sem gastar muito!',
      'Pra renovar o visual pagando menos!',
      'Bonito, barato e do seu jeito!',
    ],
  },
  {
    emoji: '🔧',
    words: ['furadeira', 'parafusadeira', 'ferramenta', 'chave', 'serra', 'compressor', 'kit ferramentas'],
    lines: [
      'Ferramenta boa com preço de oportunidade!',
      'Pra resolver em casa sem chamar ninguém!',
      'Quem tem ferramenta não passa aperto!',
    ],
  },
  {
    emoji: '🚗',
    words: ['carro', 'moto', 'pneu', 'capacete', 'aspirador automotivo', 'suporte veicular'],
    lines: [
      'Pro seu carro/moto pagando menos!',
      'Cuidado com o veículo sem pesar no bolso!',
      'Acessório útil com desconto bom!',
    ],
  },
  {
    emoji: '🐶',
    words: ['racao', 'pet', 'cachorro', 'gato', 'coleira', 'aquario'],
    lines: [
      'Seu pet merece, e seu bolso agradece!',
      'Cuidado com o pet gastando menos!',
      'Pro melhor amigo com preço baixo!',
    ],
  },
  {
    emoji: '💪',
    words: ['whey', 'creatina', 'halter', 'bicicleta', 'esteira', 'suplemento', 'garrafa termica'],
    lines: [
      'Pra cuidar da saúde pagando menos!',
      'Treino em dia, bolso também!',
      'Força e economia no mesmo pacote!',
    ],
  },
];

const BIG_DISCOUNT = [
  '🚨 Desconto gigante, corre antes que acabe!',
  '🚨 Preço despencou, aproveita agora!',
  '🚨 Oportunidade rara, não deixa passar!',
];
const GENERIC = [
  '🔥 Oferta boa com preço baixo!',
  '🔥 Achado do dia pra você economizar!',
  '🔥 Preço caiu, vale a pena conferir!',
  '🔥 Economia de verdade nessa oferta!',
];

let lastPick = '';
function pick(list) {
  let item = list[Math.floor(Math.random() * list.length)];
  if (list.length > 1 && item === lastPick) {
    item = list[(list.indexOf(item) + 1) % list.length];
  }
  lastPick = item;
  return item;
}

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

// Uma chamada por oferta, na mesma ordem. Nunca inventa preço nem
// beneficio: so usa categoria do nome e tamanho do desconto.
function headlinesFor(deals) {
  return deals.map((deal) => {
    if ((deal.discountPct || 0) >= 50) return pick(BIG_DISCOUNT);
    const title = normalize(deal.title);
    const cat = CATEGORIES.find((c) => c.words.some((w) => title.includes(w)));
    if (cat) return `${cat.emoji} ${pick(cat.lines)}`;
    return pick(GENERIC);
  });
}

module.exports = { headlinesFor };
