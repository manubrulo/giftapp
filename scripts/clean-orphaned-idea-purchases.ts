import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

type OrphanedPurchase = {
  id: number;
  ideaId: number | null;
  title: string;
  recipientName: string;
  ideaCreatorName: string;
  buyerName: string;
  purchasedAt: string;
  deletedAt: string | null;
  deletedByOwnerName: string | null;
};

const args = process.argv.slice(2);
const action = args[0];
const purchaseId = action === 'clean' ? Number(args[1]) : null;
if (args.includes('--help') || args.includes('-h')) {
  console.log('Uso: pnpm clean:orphaned-idea-purchases list | clean <id> | clean-self');
  console.log('clean-self limpia compras destinadas al admin sin mostrar títulos, destinatarios ni cantidades.');
  console.log('Autenticación: elige un perfil administrador; si tiene PIN, se solicita de forma oculta.');
  console.log('API: API_BASE_URL=http://127.0.0.1:3000 (opcional).');
  process.exit(0);
}
if ((!['list', 'clean', 'clean-self'].includes(action ?? '')) || (action === 'clean' && (!Number.isSafeInteger(purchaseId) || (purchaseId ?? 0) < 1)) || args.length !== (action === 'clean' ? 2 : 1)) {
  console.error('Uso: pnpm clean:orphaned-idea-purchases list | clean <id> | clean-self');
  process.exit(2);
}

async function ask(label: string) {
  const prompt = readline.createInterface({ input: stdin, output: stdout });
  try { return (await prompt.question(label)).trim(); }
  finally { prompt.close(); }
}

function askHidden(label: string): Promise<string> {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    return Promise.reject(new Error('Para ocultar el PIN, ejecuta este comando desde una terminal interactiva.'));
  }
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error?: Error) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer | string) => {
      for (const character of String(chunk)) {
        if (character === '\u0003') return finish(new Error('Operación cancelada.'));
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1);
        else if (/^\d$/.test(character) && value.length < 8) value += character;
      }
    };
    stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

let baseUrl = process.env.API_BASE_URL ?? 'http://127.0.0.1:3000';
while (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);

function safeTerminalText(value: string) {
  return value.replace(/[\r\n\u0000-\u001f\u007f]/g, ' ');
}

const profilesResponse = await fetch(`${baseUrl}/api/profiles`);
const profiles = profilesResponse.ok ? await profilesResponse.json() as Array<{ id: number; name: string; role: string; hasPin: boolean }> : [];
let profileIdInput = process.env.GIFTAPP_ADMIN_PROFILE_ID;
if (!profileIdInput) {
  const admins = profiles.filter(profile => profile.role === 'admin');
  if (admins.length) console.table(admins.map(profile => ({ id: profile.id, administrador: profile.name })));
  profileIdInput = await ask('ID del perfil administrador: ');
}
const profileId = Number(profileIdInput);
if (!Number.isSafeInteger(profileId) || profileId < 1) {
  console.error('El ID del perfil no es válido.');
  process.exit(2);
}
const selectedProfile = profiles.find(profile => profile.id === profileId);
const pinRequired = selectedProfile?.hasPin ?? true;
const pin = pinRequired ? process.env.GIFTAPP_ADMIN_PIN ?? await askHidden('PIN de administrador: ') : undefined;
if (pinRequired && !/^\d{4,8}$/.test(pin ?? '')) {
  console.error('El PIN debe tener de 4 a 8 dígitos.');
  process.exit(2);
}

const login = await fetch(`${baseUrl}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ profileId, ...(pinRequired ? { pin } : {}) }),
});
const loginBody = await login.json().catch(() => ({})) as { me?: { role?: string }; error?: string };
if (!login.ok || loginBody.me?.role !== 'admin') {
  console.error(`No se pudo iniciar sesión con un perfil administrador (HTTP ${login.status}).`);
  process.exit(1);
}
const cookie = login.headers.get('set-cookie')?.match(/(?:^|;\s*)sid=([^;]+)/)?.[1];
if (!cookie) {
  console.error('La API no devolvió la cookie de sesión.');
  process.exit(1);
}

const request = (path: string, method = 'GET') => fetch(`${baseUrl}${path}`, { method, headers: { cookie: `sid=${cookie}` } });
try {
  if (action === 'clean-self') {
    const confirmation = await ask('¿Limpiar a ciegas las compras huérfanas destinadas a este perfil? No se mostrarán datos del regalo. [s/N] ');
    if (!/^s[ií]?$/i.test(confirmation)) console.log('Operación cancelada.');
    else {
      const response = await request('/api/admin/ideas/orphaned-purchases/clean-self', 'POST');
      if (!response.ok) {
        console.error(`No se pudieron limpiar las compras huérfanas (HTTP ${response.status}).`);
        process.exitCode = 1;
      } else console.log('Operación completada. No se mostraron ni devolvieron datos de regalos.');
    }
  } else {
    const listed = await request('/api/admin/ideas/orphaned-purchases');
    const body = await listed.json().catch(() => ({})) as OrphanedPurchase[] | Record<string, never>;
    if (!listed.ok || !Array.isArray(body)) {
      console.error(`No se pudieron consultar las compras huérfanas (HTTP ${listed.status}).`);
      process.exitCode = 1;
    } else if (action === 'list') {
      if (!body.length) console.log('No hay compras huérfanas visibles para este perfil administrador.');
      else console.table(body.map(purchase => ({
        id: purchase.id,
        regalo: safeTerminalText(purchase.title),
        destinatario: safeTerminalText(purchase.recipientName),
        creador: safeTerminalText(purchase.ideaCreatorName),
        compradorEliminado: safeTerminalText(purchase.buyerName),
        ideaEliminada: !!purchase.deletedAt,
      })));
    } else {
      const purchase = body.find(entry => entry.id === purchaseId);
      if (!purchase) {
        console.error('No encontramos esa compra huérfana entre las que este perfil puede administrar.');
        process.exitCode = 1;
      } else {
        const confirmation = await ask(`¿Limpiar la compra huérfana «${safeTerminalText(purchase.title)}» para ${safeTerminalText(purchase.recipientName)}? [s/N] `);
        if (!/^s[ií]?$/i.test(confirmation)) console.log('Operación cancelada.');
        else {
          const removed = await request(`/api/admin/ideas/orphaned-purchases/${purchase.id}`, 'DELETE');
          if (!removed.ok) {
            console.error(`No se pudo limpiar la compra huérfana (HTTP ${removed.status}).`);
            process.exitCode = 1;
          } else {
            console.log(purchase.deletedAt
              ? 'Compra limpiada y la idea que ya estaba borrada se eliminó definitivamente.'
              : 'Compra limpiada; la idea vuelve a estar disponible para su autor y sus perfiles compartidos.');
          }
        }
      }
    }
  }
} finally {
  await fetch(`${baseUrl}/api/logout`, { method: 'POST', headers: { cookie: `sid=${cookie}` } }).catch(() => {});
}
