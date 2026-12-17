// O Melhor Preço — token da API do Mercado Livre.
//
// O aplicativo "O Melhor Preço" foi aprovado no DevCenter em
// 17/12/2026 (aba Produção). O acesso é feito uma vez com
// "npm run auth-ml" (src/auth-ml.js), que salva Client ID, chave
// secreta, access token e refresh token em src/.ml-tokens.json.
// Esse arquivo é LOCAL, está no .gitignore e NUNCA vai para o
// GitHub nem é compartilhado — igual à chave do Google Agenda do
// robô Lunares.
//
// O access token dura ~6 horas; o refresh token dura ~6 meses.
// getAccessToken() devolve um token válido, renovando sozinho com
// o refresh token quando o atual venceu, e regrava o arquivo.
// Se não houver arquivo (auth-ml nunca rodado), devolve null e o
// robô volta para a raspagem via Chrome (src/deals.js).

const fs = require('fs');
const path = require('path');

const TOKENS_FILE = path.join(__dirname, '.ml-tokens.json');
const TOKEN_URL = 'https://api.mercadolibre.com/oauth/token';
// Redirect cadastrado no aplicativo no DevCenter. Tem que ser
// EXATAMENTE esse, senão a troca do código por token falha.
const REDIRECT_URI = 'https://github.com/AlexEngComp/mercado-livre-promo-bot';
const AUTH_BASE = 'https://auth.mercadolivre.com.br/authorization';

function loadTokens() {
  try {
    return JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function saveTokens(data) {
  fs.writeFileSync(TOKENS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

async function postToken(params) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Mercado Livre ${res.status} ao gerar token: ${JSON.stringify(json).slice(0, 300)}`);
  }
  return json;
}

// Troca o código da autorização (authorization code) por tokens e
// salva tudo em src/.ml-tokens.json. Usado pelo auth-ml.js.
async function exchangeCode({ clientId, clientSecret, code }) {
  const json = await postToken({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: REDIRECT_URI,
  });
  const data = {
    clientId,
    clientSecret,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + (json.expires_in || 21600) * 1000,
    userId: json.user_id || null,
  };
  saveTokens(data);
  return data;
}

// Devolve um access token válido ou null (sem auth feita).
// Renova com o refresh token se o atual venceu ou vence em <5 min.
async function getAccessToken() {
  if (process.env.ML_ACCESS_TOKEN) return process.env.ML_ACCESS_TOKEN;
  const data = loadTokens();
  if (!data || !data.accessToken) return null;
  if (data.expiresAt && data.expiresAt - Date.now() > 5 * 60 * 1000) {
    return data.accessToken;
  }
  if (!data.refreshToken) return data.accessToken;
  try {
    const json = await postToken({
      grant_type: 'refresh_token',
      client_id: data.clientId,
      client_secret: data.clientSecret,
      refresh_token: data.refreshToken,
    });
    data.accessToken = json.access_token;
    if (json.refresh_token) data.refreshToken = json.refresh_token;
    data.expiresAt = Date.now() + (json.expires_in || 21600) * 1000;
    saveTokens(data);
    console.log('[ml] Token da API renovado.');
    return data.accessToken;
  } catch (e) {
    console.error('[ml] Falha ao renovar o token:', e.message);
    console.error('[ml] Rode "npm run auth-ml" de novo para autorizar.');
    return null;
  }
}

module.exports = { TOKENS_FILE, REDIRECT_URI, AUTH_BASE, loadTokens, saveTokens, exchangeCode, getAccessToken };
