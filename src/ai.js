// IA (Gemini) para escrever a chamada das ofertas do canal.
// Pedido do Alex em 30/12/2026.
//
// Como ligar: crie a chave gratis em https://aistudio.google.com/apikey
// e salve SO a chave, em uma linha, no arquivo src/.gemini-key.txt
// (esse arquivo esta no .gitignore: nunca vai para o GitHub).
// Tambem aceita a variavel de ambiente GEMINI_API_KEY.
//
// Sem chave, ou se a IA falhar/bater no limite gratis, devolve
// null e o robo posta do jeito normal. Nunca trava a postagem.
//
// Economia: 1 chamada por rodada para todas as ofertas da rodada,
// nao uma chamada por produto.

const fs = require('fs');
const path = require('path');

const KEY_PATH = path.join(__dirname, '.gemini-key.txt');
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

function loadKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  try {
    return fs.readFileSync(KEY_PATH, 'utf8').trim();
  } catch {
    return '';
  }
}

// deals: [{title, price, originalPrice, discountPct}]
// Retorna array de chamadas (string) na mesma ordem, ou null.
async function aiHeadlines(deals, tone) {
  const key = loadKey();
  if (!key || !deals.length) return null;

  const list = deals
    .map((d, i) => `${i + 1}. ${d.title} | R$ ${d.price} | -${d.discountPct || 0}%`)
    .join('\n');
  const prompt =
    ('Voce escreve chamadas curtas para um canal de promocoes no WhatsApp' + (tone ? ` de ${tone}, com tom leve e de autocuidado` : ' chamado "O Melhor Preco"') + '.\n') +
    'Para cada produto abaixo, escreva UMA chamada chamativa em portugues, com no maximo 60 caracteres, ' +
    'comecando com um emoji que combine. Nao invente preco, desconto, marca nem beneficio que nao esteja no nome. ' +
    'Nao use link. Nao prometa estoque.\n' +
    'Responda SOMENTE um JSON: uma lista de textos, na mesma ordem dos produtos.\n\n' +
    list;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.8, maxOutputTokens: 500 },
        }),
        signal: AbortSignal.timeout(20000),
      }
    );
    if (!res.ok) {
      console.error(`[ia] Gemini respondeu ${res.status}; postando sem chamada da IA.`);
      return null;
    }
    const json = await res.json();
    const text =
      json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return null;
    const arr = JSON.parse(match[0]);
    if (!Array.isArray(arr)) return null;
    const headlines = deals.map((_, i) =>
      typeof arr[i] === 'string' && arr[i].trim() ? arr[i].trim().slice(0, 90) : null
    );
    console.log(`[ia] ${headlines.filter(Boolean).length} chamada(s) escrita(s) pela IA.`);
    return headlines;
  } catch (e) {
    console.error('[ia] falhou, postando sem chamada da IA:', e.message);
    return null;
  }
}

module.exports = { aiHeadlines };

// Escolhe as melhores ofertas de uma lista maior (pedido do Alex,
// 30/12/2026). Retorna indices na ordem de preferencia, ou null.
async function aiPick(deals, count, tone) {
  const key = loadKey();
  if (!key || deals.length <= count) return null;
  const list = deals
    .map((d, i) => `${i}. ${d.title} | R$ ${d.price} | -${d.discountPct || 0}%`)
    .join('\n');
  const prompt =
    `Voce escolhe as ${count} melhores ofertas para um canal de promocoes no WhatsApp` +
    (tone ? ` de ${tone}` : '') +
    '. Priorize produto conhecido, util, preco acessivel e desconto grande. Evite item estranho, peca solta ou preco absurdo. Varie as categorias.\n' +
    `Responda SOMENTE um JSON: lista com ${count} numeros (os indices), do melhor para o pior.\n\n` +
    list;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 200 },
        }),
        signal: AbortSignal.timeout(20000),
      }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const match = text.match(/\[[\s\S]*?\]/);
    if (!match) return null;
    const arr = JSON.parse(match[0]).filter(
      (n) => Number.isInteger(n) && n >= 0 && n < deals.length
    );
    const unique = [...new Set(arr)].slice(0, count);
    if (unique.length < Math.min(count, deals.length)) return null;
    console.log(`[ia] escolheu as ${unique.length} melhores de ${deals.length} ofertas.`);
    return unique;
  } catch {
    return null;
  }
}

module.exports.aiPick = aiPick;
