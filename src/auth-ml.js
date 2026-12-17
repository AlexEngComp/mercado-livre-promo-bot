// O Melhor Preço — autorizar o robô na API do Mercado Livre (uma vez).
// Uso: npm run auth-ml
//
// Passo a passo (tudo no PC do Alex, nada é enviado para ninguém):
// 1) O script pede o Client ID e a chave secreta do aplicativo
//    "O Melhor Preço" (DevCenter > Minhas aplicações > Produção).
//    A chave secreta aparece clicando no olho ao lado de
//    "Chave secreta". Ela fica salva só em src/.ml-tokens.json
//    (local, .gitignore) — nunca compartilhe nem commite.
// 2) O script mostra um link de autorização. Abra no navegador,
//    entre na sua conta do Mercado Livre e clique em autorizar.
// 3) O navegador vai para a página do GitHub do robô com um
//    "?code=..." no endereço. Copie o endereço INTEIRO da barra
//    e cole aqui no terminal.
// 4) O script troca o código por access token + refresh token,
//    salva em src/.ml-tokens.json e testa uma busca na API.
//
// Depois disso o robô usa a API sozinho (renova o token quando
// vence). Só precisa rodar de novo se o refresh token expirar
// (~6 meses) ou se a chave secreta for trocada.

const readline = require('readline');
const { AUTH_BASE, REDIRECT_URI, exchangeCode } = require('./ml-auth');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((resolve) => rl.question(q, (a) => resolve(a.trim())));

(async () => {
  console.log('=== Autorizar O Melhor Preço na API do Mercado Livre ===\n');
  const clientId = (await ask('Client ID do aplicativo [3046266302650589]: ')) || '3046266302650589';
  const clientSecret = await ask('Chave secreta (cole aqui, ela fica só neste PC): ');
  if (!clientSecret) {
    console.log('Sem a chave secreta não dá. Pegue no DevCenter e rode de novo.');
    rl.close();
    return;
  }

  const authUrl = `${AUTH_BASE}?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
  console.log('\n1) Abra este link no navegador e autorize o aplicativo:\n');
  console.log(authUrl);
  console.log('\n2) Depois de autorizar, o navegador vai para a página do GitHub');
  console.log('   com "?code=..." no endereço. Copie o endereço INTEIRO.\n');
  const pasted = await ask('3) Cole aqui o endereço inteiro (ou só o código): ');

  let code = pasted;
  const m = pasted.match(/[?&]code=([^&\s]+)/);
  if (m) code = decodeURIComponent(m[1]);
  if (!code) {
    console.log('Não achei o código no que você colou. Rode de novo e cole o endereço inteiro.');
    rl.close();
    return;
  }

  try {
    const data = await exchangeCode({ clientId, clientSecret, code });
    console.log('\n✅ Autorizado! Tokens salvos em src/.ml-tokens.json (local, não vai para o GitHub).');

    // Teste rápido: busca no catálogo com o token novo.
    // (/sites/MLB/search dá 403 para aplicativo não certificado;
    // o catálogo /products/search funciona autenticado.)
    const res = await fetch('https://api.mercadolibre.com/products/search?site_id=MLB&status=active&q=smartphone&limit=3', {
      headers: { Authorization: `Bearer ${data.accessToken}`, Accept: 'application/json' },
    });
    if (res.ok) {
      const json = await res.json();
      console.log(`✅ Teste da API funcionou: ${(json.results || []).length} produto(s) no catálogo para "smartphone".`);
      (json.results || []).forEach((r) => console.log(`   - ${r.name}`));
      console.log('\nAgora rode "npm run test-deals" e depois inicie o robô normalmente.');
    } else {
      const body = await res.text().catch(() => '');
      console.log(`⚠️ Token gerado, mas o teste de busca voltou ${res.status}: ${body.slice(0, 200)}`);
      console.log('Manda esse retorno para a Ginga que a gente vê o próximo passo.');
    }
  } catch (e) {
    console.log('\n❌ Falhou:', e.message);
    console.log('Confira se a chave secreta foi colada certa e se o código é novo (ele vale poucos minutos e só uma vez).');
  }
  rl.close();
})();
