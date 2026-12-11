// O Melhor Preço — login único no Mercado Livre para o robô.
//
// Uso: npm run login-ml
//
// Abre uma janela visível do Chrome com um perfil SÓ do robô
// (src/.chrome-profile-bot, criado na hora se não existir) e abre
// https://www.mercadolivre.com.br para o Alex entrar com a conta
// dele UMA VEZ, na mão. Depois disso, o login fica salvo nesse
// perfil e a raspagem (test-deals e o robô) reusa a sessão — sem
// precisar copiar o perfil do Chrome normal dele.
//
// Isso substitui a cópia do perfil do Chrome, que falhou várias
// vezes: o arquivo de cookies vinha sempre como FALTA na cópia
// (travado pelo Chrome aberto) e o Mercado Livre abria a tela
// "Olá! Para continuar, acesse sua conta..." com 0 cartões.
//
// Como terminar: depois de entrar na conta, FECHE a janela do
// Chrome. O script percebe que a janela fechou (ou espera no
// máximo 10 minutos) e termina mostrando o resultado. Se fechar
// sem entrar na conta, o login não fica salvo — é só rodar de novo.
//
// IMPORTANTE: pare o robô antes de rodar este script — o robô e
// este login usam o mesmo perfil do Chrome e não podem abrir
// juntos (o Chrome trava o perfil).

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const puppeteer = require('puppeteer-core');
const { resolveInstalledChromePath, resolveChromeExecutablePath, BOT_PROFILE_DIR } = require('./deals');

const LOGIN_URL = 'https://www.mercadolivre.com.br';
const TIMEOUT_MS = 10 * 60 * 1000; // 10 minutos

// Melhor esforço: detecta se a página já está logada (o cabeçalho
// do ML logado cumprimenta pelo nome: "Olá, Alex"). A tela de
// login diz "Olá! Para continuar, acesse sua conta" — sem vírgula
// depois do "Olá". Se a detecção falhar, não é problema: o script
// continua esperando a janela fechar ou o tempo acabar.
async function isLoggedIn(page) {
  try {
    return await page.evaluate(() => {
      const text = (document.body ? document.body.innerText : '') || '';
      return /Olá,\s*[A-ZÀ-Úa-zà-ú]/.test(text);
    });
  } catch {
    return false;
  }
}

(async () => {
  fs.mkdirSync(BOT_PROFILE_DIR, { recursive: true });
  const executablePath = resolveInstalledChromePath() || resolveChromeExecutablePath();
  if (!executablePath) {
    console.error(
      'Não achei o Chrome para abrir a janela de login.\n' +
      'Rode com PUPPETEER_EXECUTABLE_PATH apontando para o chrome.exe, ' +
      'ou use o start-windows.bat (ele já configura isso).'
    );
    process.exit(1);
  }

  console.log('Abrindo o Chrome do robô para entrar no Mercado Livre...');
  console.log('Perfil do robô: ' + BOT_PROFILE_DIR);
  const browser = await puppeteer.launch({
    headless: false,
    executablePath,
    userDataDir: BOT_PROFILE_DIR,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  console.log('');
  console.log('=== ENTRE NO MERCADO LIVRE NESTA JANELA ===');
  console.log('1) Clique em "Já tenho conta" e entre com seu login do Mercado Livre.');
  console.log('2) Quando aparecer seu nome no topo da página, FECHE a janela do Chrome.');
  console.log('   (Ou aperte Enter aqui no terminal para terminar.)');
  console.log('   Vou esperar até 10 minutos.');
  console.log('');

  // Termina quando: a janela fechar, o login for detectado, o
  // usuário apertar Enter, ou os 10 minutos acabarem.
  let finished = false;
  const finish = () => { finished = true; };

  browser.on('disconnected', finish);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on('line', finish);

  const deadline = Date.now() + TIMEOUT_MS;
  while (!finished && Date.now() < deadline) {
    if (await isLoggedIn(page)) {
      console.log('Login detectado (seu nome apareceu no topo). Pode fechar a janela.');
      break;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  rl.close();

  // Confere o resultado antes de fechar: a sessão ficou salva?
  let loggedIn = false;
  try {
    loggedIn = await isLoggedIn(page);
  } catch {
    loggedIn = false;
  }
  await browser.close().catch(() => null);

  if (loggedIn) {
    console.log('');
    console.log('OK — login do Mercado Livre salvo no perfil do robô.');
    console.log('Agora rode: npm run test-deals');
  } else {
    console.log('');
    console.log('Não consegui confirmar o login nesta janela.');
    console.log('Se você entrou na conta, rode "npm run test-deals" e veja se');
    console.log('a busca acha os produtos. Se não entrou, rode "npm run login-ml" de novo.');
  }
})().catch((e) => {
  console.error('Falhou ao abrir o login:', e.message);
  process.exit(1);
});
