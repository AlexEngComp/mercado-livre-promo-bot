// WhatsApp Web removeu Msg.avParams(); sem isso foto em canal falha.
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, '..', 'node_modules', 'whatsapp-web.js', 'src', 'util', 'Injected', 'Utils.js');
try {
  let s = fs.readFileSync(file, 'utf8');
  if (s.includes('mediaMetadata: msg.avParams(),')) {
    s = s.replace('mediaMetadata: msg.avParams(),', 'mediaMetadata: (typeof msg.avParams === "function" ? msg.avParams() : {}),');
    fs.writeFileSync(file, s);
    console.log('[patch] whatsapp-web.js avParams corrigido');
  }
} catch (e) { console.log('[patch] nao aplicado:', e.message); }
