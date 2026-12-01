import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { after, before, beforeEach, test } from 'node:test';

const dataDir = mkdtempSync(path.join(tmpdir(), 'regalos-test-'));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
const [{ buildApp }, { db }] = await Promise.all([import('./index.js'), import('./db.js')]);
const app = await buildApp();
let alice: { id: number; cookie: string };
let bob: { id: number; cookie: string };

before(async () => { await app.ready(); });
beforeEach(() => db.exec('DELETE FROM idea_purchases; DELETE FROM idea_claims; DELETE FROM idea_shares; DELETE FROM idea_labels; DELETE FROM gift_ideas; DELETE FROM claims; DELETE FROM alternatives; DELETE FROM items; DELETE FROM sessions; DELETE FROM family_memberships; DELETE FROM families; DELETE FROM profiles;'));
after(async () => { await app.close(); db.close(); rmSync(dataDir, { recursive: true, force: true }); });

async function profile(name: string, pin?: string, joinTestFamily = true) {
  const response = await app.inject({ method: 'POST', url: '/api/profiles', payload: { name, pin } });
  assert.equal(response.statusCode, 200, response.body);
  const cookie = String(response.headers['set-cookie']).split(';')[0];
  const id = response.json().me.id as number;
  if (joinTestFamily) {
    db.prepare("INSERT OR IGNORE INTO families (name) VALUES ('Pruebas')").run();
    const familyId = (db.prepare("SELECT id FROM families WHERE name = 'Pruebas'").get() as { id: number }).id;
    db.prepare('INSERT INTO family_memberships (family_id, profile_id) VALUES (?, ?)').run(familyId, id);
  }
  return { id, cookie };
}
async function item(cookie: string, title = 'Libro') {
  const response = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie }, payload: { title, url: 'https://shop.example/item', rating: 5 } });
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

test('creates PIN and PIN-free profiles, logs in, logs out, and throttles five wrong attempts', async () => {
  const pinProfile = await profile('Con PIN', '1234');
  const noPin = await profile('Sin PIN');
  const profiles = await app.inject({ method: 'GET', url: '/api/profiles' });
  assert.equal(profiles.statusCode, 200);
  assert.deepEqual(profiles.json().map((p: any) => p.hasPin).sort(), [false, true]);
  assert.equal(JSON.stringify(profiles.json()).includes('pin_hash'), false);

  await app.inject({ method: 'POST', url: '/api/logout', headers: { cookie: pinProfile.cookie } });
  const loggedOut = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: pinProfile.cookie } });
  assert.equal(loggedOut.json().me, null);
  const wrong = await app.inject({ method: 'POST', url: '/api/login', payload: { profileId: pinProfile.id, pin: '9999' } });
  assert.equal(wrong.statusCode, 401);
  const correct = await app.inject({ method: 'POST', url: '/api/login', payload: { profileId: pinProfile.id, pin: '1234' } });
  assert.equal(correct.statusCode, 200);

  const locked = await profile('Bloqueado', '5678');
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await app.inject({ method: 'POST', url: '/api/login', payload: { profileId: locked.id, pin: '0000' } });
    assert.equal(response.statusCode, 401);
  }
  const throttled = await app.inject({ method: 'POST', url: '/api/login', payload: { profileId: locked.id, pin: '5678' } });
  assert.equal(throttled.statusCode, 429);
  assert.equal((await app.inject({ method: 'POST', url: '/api/login', payload: { profileId: noPin.id } })).statusCode, 200);
});

test('members can manage their profile and clear their list; admins can manage profiles and roles', async () => {
  const admin = await profile('Admin', '1111');
  const member = await profile('Member', '2222');
  const ownWish = await item(member.cookie, 'Mesa');
  await item(admin.cookie, 'Libro');

  const adminList = await app.inject({ method: 'GET', url: '/api/admin/profiles', headers: { cookie: admin.cookie } });
  assert.equal(adminList.statusCode, 200);
  assert.deepEqual(adminList.json().map((p: any) => p.role), ['admin', 'member']);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/profiles', headers: { cookie: member.cookie } })).statusCode, 403);

  const profileUpdate = await app.inject({ method: 'PUT', url: '/api/me/profile', headers: { cookie: member.cookie }, payload: { name: 'Membresía', avatar: '🐼', pin: '3333' } });
  assert.equal(profileUpdate.statusCode, 200);
  assert.equal(profileUpdate.json().me.name, 'Membresía');
  assert.equal(profileUpdate.json().me.hasPin, true);
  assert.equal((await app.inject({ method: 'POST', url: '/api/login', payload: { profileId: member.id, pin: '2222' } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/login', payload: { profileId: member.id, pin: '3333' } })).statusCode, 200);

  const promote = await app.inject({ method: 'PUT', url: `/api/admin/profiles/${member.id}`, headers: { cookie: admin.cookie }, payload: { role: 'admin' } });
  assert.equal(promote.statusCode, 200);
  assert.equal(promote.json().role, 'admin');
  assert.equal((await app.inject({ method: 'PUT', url: `/api/admin/profiles/${member.id}`, headers: { cookie: admin.cookie }, payload: { role: 'member' } })).statusCode, 200);
  assert.equal((await app.inject({ method: 'PUT', url: `/api/admin/profiles/${admin.id}`, headers: { cookie: admin.cookie }, payload: { role: 'member' } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/profiles/${admin.id}`, headers: { cookie: admin.cookie } })).statusCode, 400);

  const cleared = await app.inject({ method: 'DELETE', url: '/api/items/mine', headers: { cookie: member.cookie } });
  assert.equal(cleared.statusCode, 200);
  assert.equal(cleared.json().deleted, 1);
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: member.cookie } })).json().length, 0);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/profiles/${member.id}`, headers: { cookie: admin.cookie } })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/profiles' })).json().length, 1);
  assert.ok(ownWish.id);
});

test('managed accounts see and edit only their own wishlist and cannot use their private ideas', async () => {
  const admin = await profile('Admin gestionada');
  const managed = await profile('Cuenta gestionada');
  const viewer = await profile('Familiar de cuenta');
  const managedUpdate = await app.inject({ method: 'PUT', url: `/api/admin/profiles/${managed.id}`, headers: { cookie: admin.cookie }, payload: { isManaged: true } });
  assert.equal(managedUpdate.statusCode, 200, managedUpdate.body);
  assert.equal(managedUpdate.json().isManaged, true);

  const visible = await app.inject({ method: 'GET', url: '/api/profiles/visible', headers: { cookie: managed.cookie } });
  assert.deepEqual(visible.json().map((entry: any) => entry.id), [managed.id]);
  const otherWish = await item(viewer.cookie, 'Regalo ajeno');
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${viewer.id}/items`, headers: { cookie: managed.cookie } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${viewer.id}/items`, headers: { cookie: managed.cookie } })).body.includes(otherWish.title), false);

  const ownWish = await item(managed.cookie, 'Mi deseo');
  const updatedWish = await app.inject({ method: 'PUT', url: `/api/items/${ownWish.id}`, headers: { cookie: managed.cookie }, payload: { title: 'Mi deseo editado' } });
  assert.equal(updatedWish.statusCode, 200, updatedWish.body);
  assert.equal(updatedWish.json().title, 'Mi deseo editado');
  assert.match((await app.inject({ method: 'GET', url: '/api/items/mine/export?format=csv', headers: { cookie: managed.cookie } })).body, /Mi deseo editado/);

  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: { cookie: managed.cookie } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: `/api/profiles/${viewer.id}/ideas`, headers: { cookie: managed.cookie }, payload: { title: 'Idea privada' } })).statusCode, 403);
  const legacyIdea = db.prepare(`INSERT INTO gift_ideas (owner_profile_id, recipient_profile_id, recipient_name, title)
    VALUES (?, ?, ?, ?)`).run(managed.id, viewer.id, 'Familiar de cuenta', 'Idea anterior');
  assert.equal((await app.inject({ method: 'PUT', url: `/api/ideas/${legacyIdea.lastInsertRowid}`, headers: { cookie: managed.cookie }, payload: { title: 'Idea cambiada' } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/ideas/${legacyIdea.lastInsertRowid}`, headers: { cookie: managed.cookie } })).statusCode, 403);

  const ideaForManaged = await app.inject({ method: 'POST', url: `/api/profiles/${managed.id}/ideas`, headers: { cookie: viewer.cookie }, payload: { title: 'Idea para la cuenta' } });
  assert.equal(ideaForManaged.statusCode, 201, ideaForManaged.body);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${managed.id}/ideas`, headers: { cookie: viewer.cookie } })).json()[0].title, 'Idea para la cuenta');

  const selfDisable = await app.inject({ method: 'PUT', url: '/api/me/profile', headers: { cookie: managed.cookie }, payload: { name: 'Cuenta gestionada', avatar: '🙂', isManaged: false } });
  assert.equal(selfDisable.statusCode, 403);
  const memberDisable = await app.inject({ method: 'PUT', url: `/api/admin/profiles/${managed.id}`, headers: { cookie: viewer.cookie }, payload: { isManaged: false } });
  assert.equal(memberDisable.statusCode, 403);
  const adminDisable = await app.inject({ method: 'PUT', url: `/api/admin/profiles/${managed.id}`, headers: { cookie: admin.cookie }, payload: { isManaged: false } });
  assert.equal(adminDisable.statusCode, 200, adminDisable.body);
  assert.equal(adminDisable.json().isManaged, false);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: { cookie: managed.cookie } })).json()[0].title, 'Idea anterior');
});

test('CSV and YAML wishlist exports include only visible own gifts and never reservation or purchase data', async () => {
  const owner = await profile('Dueña de exportación');
  const buyer = await profile('Compradora secreta');
  const other = await profile('Otra cuenta export');
  const visibleWish = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: owner.cookie }, payload: {
    title: 'Jarrón visible', url: 'https://shop.example/vase', price: 32.5, currency: 'EUR', rating: 4, notes: 'Verde', labels: ['casa', 'regalo'],
  } });
  assert.equal(visibleWish.statusCode, 201, visibleWish.body);
  const itemId = visibleWish.json().id;
  const alternative = await app.inject({ method: 'POST', url: `/api/items/${itemId}/alternatives`, headers: { cookie: owner.cookie }, payload: { title: 'Jarrón alternativo', url: 'https://shop.example/vase-2', price: 29, note: 'Otra tienda' } });
  assert.equal(alternative.statusCode, 201, alternative.body);
  const purchasedWish = await item(owner.cookie, 'Deseo ya comprado');
  const deletedWish = await item(owner.cookie, 'Deseo borrado');
  await app.inject({ method: 'DELETE', url: `/api/items/${deletedWish.id}`, headers: { cookie: owner.cookie } });
  const beforeReservation = await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: owner.cookie } });
  await app.inject({ method: 'POST', url: `/api/items/${itemId}/claim`, headers: { cookie: buyer.cookie }, payload: {} });
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: owner.cookie } })).body, beforeReservation.body);
  await app.inject({ method: 'POST', url: `/api/items/${purchasedWish.id}/claim`, headers: { cookie: buyer.cookie }, payload: {} });
  await app.inject({ method: 'POST', url: `/api/items/${purchasedWish.id}/purchase`, headers: { cookie: buyer.cookie }, payload: {} });
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: owner.cookie } })).body, beforeReservation.body);

  const beforeOwner = await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: owner.cookie } });
  assert.equal(beforeOwner.json().some((gift: any) => gift.title === 'Deseo borrado'), false);
  assert.equal(beforeOwner.json().some((gift: any) => gift.title === 'Deseo ya comprado'), true);
  const csv = await app.inject({ method: 'GET', url: '/api/items/mine/export?format=csv', headers: { cookie: owner.cookie } });
  assert.equal(csv.statusCode, 200, csv.body);
  assert.match(String(csv.headers['content-type']), /text\/csv/);
  assert.match(String(csv.headers['content-disposition']), /mis-deseos\.csv/);
  assert.match(csv.body, /Jarrón visible/);
  assert.match(csv.body, /Jarrón alternativo/);
  assert.match(csv.body, /Deseo ya comprado/);
  assert.ok(csv.body.startsWith('\uFEFFtítulo,enlace,precio,moneda,valoración,notas,etiquetas,alternativas'));
  assert.doesNotMatch(csv.body, /Deseo borrado|Compradora secreta|reservedBy|boughtBy|claim_profile|buyer_name|purchased_at/);

  const yaml = await app.inject({ method: 'GET', url: '/api/items/mine/export?format=yaml', headers: { cookie: owner.cookie } });
  assert.equal(yaml.statusCode, 200, yaml.body);
  assert.match(String(yaml.headers['content-type']), /application\/yaml/);
  assert.match(String(yaml.headers['content-disposition']), /mis-deseos\.yml/);
  const parsed = parseYaml(yaml.body);
  assert.deepEqual(parsed.map((gift: any) => gift['título']), ['Deseo ya comprado', 'Jarrón visible']);
  assert.deepEqual(Object.keys(parsed[0]), ['título', 'enlace', 'precio', 'moneda', 'valoración', 'notas', 'etiquetas', 'alternativas']);
  const exportedVase = parsed.find((gift: any) => gift['título'] === 'Jarrón visible');
  assert.equal(exportedVase.etiquetas.length, 2);
  assert.equal(exportedVase.alternativas[0]['título'], 'Jarrón alternativo');
  assert.equal(JSON.stringify(parsed).includes('Compradora secreta'), false);
  assert.equal(JSON.stringify(parsed).includes('reservedBy'), false);
  assert.equal(JSON.stringify(parsed).includes('boughtBy'), false);

  const anotherOwnerExport = await app.inject({ method: 'GET', url: `/api/items/mine/export?format=yaml&profileId=${owner.id}`, headers: { cookie: other.cookie } });
  assert.equal(anotherOwnerExport.statusCode, 200);
  assert.deepEqual(parseYaml(anotherOwnerExport.body), []);
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine/export?format=xml', headers: { cookie: owner.cookie } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine/export?format=csv' })).statusCode, 401);
});

test('families restrict wishlist and reservation access, support overlapping memberships, and orphan members retain their own lists', async () => {
  const admin = await profile('Admin de familias', undefined, false);
  const owner = await profile('Propietaria', undefined, false);
  const buyerA = await profile('Compradora A', undefined, false);
  const buyerB = await profile('Compradora B', undefined, false);
  const orphan = await profile('Perfil huérfano', undefined, false);
  const outsider = await profile('Sin familia', undefined, false);
  const familyA = await app.inject({ method: 'POST', url: '/api/admin/families', headers: { cookie: admin.cookie }, payload: { name: 'Familia A' } });
  const familyB = await app.inject({ method: 'POST', url: '/api/admin/families', headers: { cookie: admin.cookie }, payload: { name: 'Familia B' } });
  assert.equal(familyA.statusCode, 201, familyA.body);
  assert.equal(familyB.statusCode, 201, familyB.body);
  await app.inject({ method: 'PUT', url: `/api/admin/families/${familyA.json().id}`, headers: { cookie: admin.cookie }, payload: { profileIds: [owner.id, buyerA.id] } });
  await app.inject({ method: 'PUT', url: `/api/admin/families/${familyB.json().id}`, headers: { cookie: admin.cookie }, payload: { profileIds: [owner.id, buyerB.id, orphan.id] } });
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/families', headers: { cookie: buyerA.cookie } })).statusCode, 403);
  assert.deepEqual(new Set((await app.inject({ method: 'GET', url: '/api/profiles/visible', headers: { cookie: orphan.cookie } })).json().map((p: any) => p.id)), new Set([orphan.id, owner.id, buyerB.id]));

  const wish = await item(owner.cookie, 'Regalo compartido');
  const visibleToB = await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: { cookie: buyerB.cookie } });
  assert.equal(visibleToB.statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${wish.id}/claim`, headers: { cookie: buyerA.cookie }, payload: {} })).statusCode, 201);
  const sharedReservation = await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: { cookie: buyerB.cookie } });
  assert.equal(sharedReservation.json()[0].reservedBy.name, 'Compradora A');
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${wish.id}/claim`, headers: { cookie: buyerB.cookie }, payload: {} })).statusCode, 409);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: { cookie: outsider.cookie } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${wish.id}/claim`, headers: { cookie: outsider.cookie }, payload: {} })).statusCode, 404);

  const orphanWish = await item(orphan.cookie, 'Deseo propio');
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/families/${familyB.json().id}`, headers: { cookie: admin.cookie } })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: orphan.cookie } })).json()[0].id, orphanWish.id);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: { cookie: buyerB.cookie } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: `/api/items/mine`, headers: { cookie: owner.cookie } })).json()[0].id, wish.id);
});

test('bought gifts stay private from their owner, can be reverted from purchase history, and survive owner deletion', async () => {
  const owner = await profile('Dueña');
  const buyer = await profile('Compradora');
  const laterBuyer = await profile('Otra compradora');
  const gift = await item(owner.cookie, 'Lámpara bonita');
  const headers = (cookie: string) => ({ cookie });

  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${gift.id}/purchase`, headers: headers(owner.cookie), payload: {} })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${gift.id}/purchase`, headers: headers(buyer.cookie), payload: {} })).statusCode, 409);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${gift.id}/claim`, headers: headers(buyer.cookie), payload: {} })).statusCode, 201);
  const bought = await app.inject({ method: 'POST', url: `/api/items/${gift.id}/purchase`, headers: headers(buyer.cookie), payload: {} });
  assert.equal(bought.statusCode, 201, bought.body);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${gift.id}/purchase`, headers: headers(buyer.cookie), payload: {} })).statusCode, 409);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${gift.id}/claim`, headers: headers(laterBuyer.cookie), payload: {} })).statusCode, 409);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/items/${gift.id}/claim`, headers: headers(buyer.cookie) })).statusCode, 409);

  const ownerItems = await app.inject({ method: 'GET', url: '/api/items/mine', headers: headers(owner.cookie) });
  assert.equal(ownerItems.json()[0].boughtAt, undefined);
  assert.equal(ownerItems.json()[0].boughtBy, undefined);
  const ownerProfileItems = await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: headers(owner.cookie) });
  assert.equal(ownerProfileItems.body, ownerItems.body);
  assert.doesNotMatch(ownerItems.body, /Compradora|reservedBy|boughtBy|boughtAt/);
  const visible = await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: headers(laterBuyer.cookie) });
  assert.equal(visible.json()[0].boughtBy.name, 'Compradora');
  assert.ok(visible.json()[0].boughtAt);
  assert.equal((await app.inject({ method: 'GET', url: '/api/purchases/mine', headers: headers(buyer.cookie) })).json()[0].id, gift.id);

  assert.equal((await app.inject({ method: 'DELETE', url: `/api/purchases/${gift.id}`, headers: headers(buyer.cookie) })).statusCode, 200);
  const reverted = await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: headers(laterBuyer.cookie) });
  assert.equal(reverted.json()[0].boughtAt, null);
  assert.equal(reverted.json()[0].reservedBy, null);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${gift.id}/claim`, headers: headers(laterBuyer.cookie), payload: {} })).statusCode, 201);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${gift.id}/purchase`, headers: headers(laterBuyer.cookie), payload: {} })).statusCode, 201);

  assert.equal((await app.inject({ method: 'DELETE', url: `/api/items/${gift.id}`, headers: headers(owner.cookie) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine', headers: headers(owner.cookie) })).json().length, 0);
  const retained = await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: headers(buyer.cookie) });
  assert.equal(retained.json()[0].ownerDeleted, true);
  assert.equal(retained.json()[0].deletedByOwnerName, 'Dueña');
  assert.equal(retained.json()[0].boughtBy.name, 'Otra compradora');
  assert.equal((await app.inject({ method: 'GET', url: '/api/purchases/mine', headers: headers(laterBuyer.cookie) })).json()[0].id, gift.id);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/purchases/${gift.id}`, headers: headers(laterBuyer.cookie) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: headers(buyer.cookie) })).json().length, 0);
});

test('purchase tombstones survive buyer profile deletion and bulk wishlist deletion', async () => {
  const admin = await profile('Admin tombstones');
  const owner = await profile('Propietario tombstones');
  const buyer = await profile('Comprador tombstones');
  const gift = await item(owner.cookie, 'Regalo conservado');
  await app.inject({ method: 'POST', url: `/api/items/${gift.id}/claim`, headers: { cookie: buyer.cookie }, payload: {} });
  await app.inject({ method: 'POST', url: `/api/items/${gift.id}/purchase`, headers: { cookie: buyer.cookie }, payload: {} });
  const removed = await app.inject({ method: 'POST', url: '/api/items/mine/delete-selected', headers: { cookie: owner.cookie }, payload: { itemIds: [gift.id] } });
  assert.equal(removed.statusCode, 200, removed.body);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: { cookie: buyer.cookie } })).json()[0].ownerDeleted, true);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/profiles/${buyer.id}`, headers: { cookie: admin.cookie } })).statusCode, 200);
  const visibleAfterBuyerDeletion = await app.inject({ method: 'GET', url: `/api/profiles/${owner.id}/items`, headers: { cookie: admin.cookie } });
  assert.equal(visibleAfterBuyerDeletion.json()[0].boughtBy.name, 'Comprador tombstones');
  assert.equal(visibleAfterBuyerDeletion.json()[0].reservedBy, null);
});

test('gifts require a useful name supplied directly or derived from a descriptive URL', async () => {
  const author = await profile('Nombres obligatorios');
  const create = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/items', headers: { cookie: author.cookie }, payload });
  const missing = await create({ url: 'https://shop.example/products/123456789', imagePath: '/images/gift.jpg' });
  assert.equal(missing.statusCode, 400);
  assert.match(missing.json().error, /nombre/i);
  const derived = await create({ url: 'https://shop.example/products/pretty-lamp.html' });
  assert.equal(derived.statusCode, 201, derived.body);
  assert.equal(derived.json().title, 'pretty lamp');
  const manual = await create({ title: 'Taza amarilla' });
  assert.equal(manual.statusCode, 201, manual.body);
  assert.equal(manual.json().title, 'Taza amarilla');
});

test('gift ideas are private, editable by their author, and survive recipient deletion by name', async () => {
  const admin = await profile('Admin ideas');
  const author = await profile('Autora');
  const recipient = await profile('Destinataria');
  const outsider = await profile('Ajena', undefined, false);
  const headers = (cookie: string) => ({ cookie });
  const create = await app.inject({ method: 'POST', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(author.cookie), payload: {
    title: 'Cámara instantánea', url: 'https://shop.example/camera', imagePath: '/images/camera.webp', price: '79.95', notes: 'Color verde', labels: ['cumpleaños', 'foto'],
  } });
  assert.equal(create.statusCode, 201, create.body);
  const idea = create.json();
  assert.deepEqual(idea.labels.map((label: any) => label.name), ['cumpleaños', 'foto']);
  assert.equal(idea.imagePath, '/images/camera.webp');
  assert.equal(idea.recipientName, 'Destinataria');

  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: headers(author.cookie) })).json()[0].id, idea.id);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(author.cookie) })).json()[0].id, idea.id);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: headers(recipient.cookie) })).json().length, 0);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: headers(admin.cookie) })).json().length, 0);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(outsider.cookie) })).statusCode, 404);
  assert.equal((await app.inject({ method: 'PUT', url: `/api/ideas/${idea.id}`, headers: headers(recipient.cookie), payload: { title: 'Robada' } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/ideas/${idea.id}`, headers: headers(admin.cookie) })).statusCode, 404);
  const updated = await app.inject({ method: 'PUT', url: `/api/ideas/${idea.id}`, headers: headers(author.cookie), payload: { title: 'Cámara verde', labels: ['foto'] } });
  assert.equal(updated.statusCode, 200, updated.body);
  assert.equal(updated.json().title, 'Cámara verde');
  assert.deepEqual(updated.json().labels.map((label: any) => label.name), ['foto']);

  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/profiles/${recipient.id}`, headers: headers(admin.cookie) })).statusCode, 200);
  const retained = await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: headers(author.cookie) });
  assert.equal(retained.json()[0].recipientProfileId, null);
  assert.equal(retained.json()[0].recipientName, 'Destinataria');
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/ideas/${idea.id}`, headers: headers(author.cookie) })).statusCode, 200);
  const second = await app.inject({ method: 'POST', url: `/api/profiles/${admin.id}/ideas`, headers: headers(author.cookie), payload: { title: 'Para Admin' } });
  assert.equal(second.statusCode, 201);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/profiles/${author.id}`, headers: headers(admin.cookie) })).statusCode, 200);
  assert.equal((db.prepare('SELECT count(*) AS count FROM gift_ideas WHERE owner_profile_id = ?').get(author.id) as { count: number }).count, 0);
});

test('gift ideas are visible only to selected profiles and disappear when sharing is removed', async () => {
  const author = await profile('Autora comparte');
  const recipient = await profile('Destinataria comparte');
  const familySharee = await profile('Familiar autorizada');
  const familyNonSharee = await profile('Familiar sin permiso');
  const external = await profile('Externa autorizada', undefined, false);
  const headers = (cookie: string) => ({ cookie });
  const options = await app.inject({ method: 'GET', url: '/api/profiles/share-options', headers: headers(author.cookie) });
  assert.equal(options.statusCode, 200);
  assert.equal(options.json().find((profile: any) => profile.id === familySharee.id).isFamily, 1);
  assert.equal(options.json().find((profile: any) => profile.id === external.id).isFamily, 0);
  assert.equal(options.json().some((profile: any) => profile.id === author.id), false);
  const create = await app.inject({ method: 'POST', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(author.cookie), payload: {
    title: 'Rompecabezas familiar', sharedWithProfileIds: [familySharee.id, familySharee.id, external.id],
  } });
  assert.equal(create.statusCode, 201, create.body);
  const idea = create.json();
  assert.deepEqual(idea.sharedWith.map((profile: any) => profile.id).sort(), [familySharee.id, external.id].sort());
  const privateCreate = await app.inject({ method: 'POST', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(author.cookie), payload: { title: 'Idea que sigue privada' } });
  assert.equal(privateCreate.statusCode, 201, privateCreate.body);
  const privateIdeaId = privateCreate.json().id;

  const inbox = await app.inject({ method: 'GET', url: '/api/ideas/shared', headers: headers(external.cookie) });
  assert.equal(inbox.statusCode, 200);
  assert.equal(inbox.json()[0].title, 'Rompecabezas familiar');
  assert.equal(inbox.json()[0].sharedBy.name, 'Autora comparte');
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/shared', headers: headers(familyNonSharee.cookie) })).json().length, 0);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(familyNonSharee.cookie) })).json().length, 0);
  const familyIdeas = await app.inject({ method: 'GET', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(familySharee.cookie) });
  assert.deepEqual(familyIdeas.json().map((entry: any) => entry.id), [idea.id]);
  assert.equal(familyIdeas.body.includes('Idea que sigue privada'), false);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(external.cookie) })).statusCode, 404);

  db.prepare('DELETE FROM family_memberships WHERE profile_id = ?').run(familySharee.id);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/shared', headers: headers(familySharee.cookie) })).json()[0].id, idea.id);

  const selfShare = await app.inject({ method: 'PUT', url: `/api/ideas/${idea.id}`, headers: headers(author.cookie), payload: { sharedWithProfileIds: [author.id] } });
  assert.equal(selfShare.statusCode, 400);
  const missingProfile = await app.inject({ method: 'PUT', url: `/api/ideas/${idea.id}`, headers: headers(author.cookie), payload: { sharedWithProfileIds: [999999] } });
  assert.equal(missingProfile.statusCode, 400);

  const unshared = await app.inject({ method: 'PUT', url: `/api/ideas/${idea.id}`, headers: headers(author.cookie), payload: { sharedWithProfileIds: [] } });
  assert.equal(unshared.statusCode, 200, unshared.body);
  assert.deepEqual(unshared.json().sharedWith, []);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/shared', headers: headers(external.cookie) })).json().length, 0);
  const familyId = (db.prepare("SELECT id FROM families WHERE name = 'Pruebas'").get() as { id: number }).id;
  db.prepare('INSERT INTO family_memberships (family_id, profile_id) VALUES (?, ?)').run(familyId, familySharee.id);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(familySharee.cookie) })).json().length, 0);

  const deletedProfileShare = await app.inject({ method: 'PUT', url: `/api/ideas/${idea.id}`, headers: headers(author.cookie), payload: { sharedWithProfileIds: [external.id] } });
  assert.equal(deletedProfileShare.statusCode, 200);
  db.prepare('DELETE FROM profiles WHERE id = ?').run(external.id);
  assert.equal((db.prepare('SELECT count(*) AS count FROM idea_shares WHERE idea_id = ?').get(idea.id) as { count: number }).count, 0);
});

test('idea access, reservations, purchases, revocation, deletion history, and author purchases are enforced', async () => {
  const author = await profile('Autora ideas');
  const recipient = await profile('Destinataria ideas');
  const sharee = await profile('Invitada ideas');
  const outsider = await profile('Sin permiso ideas');
  const headers = (cookie: string) => ({ cookie });
  const create = async (title: string, sharedWithProfileIds: number[] = []) => {
    const response = await app.inject({ method: 'POST', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(author.cookie), payload: { title, sharedWithProfileIds } });
    assert.equal(response.statusCode, 201, response.body);
    return response.json();
  };

  const privateIdea = await create('Idea privada');
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/shared', headers: headers(outsider.cookie) })).json().length, 0);
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${privateIdea.id}/claim`, headers: headers(outsider.cookie), payload: {} })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${privateIdea.id}/purchase`, headers: headers(author.cookie), payload: {} })).statusCode, 409);
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${privateIdea.id}/claim`, headers: headers(author.cookie), payload: {} })).statusCode, 201);
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${privateIdea.id}/purchase`, headers: headers(author.cookie), payload: {} })).statusCode, 201);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: headers(author.cookie) })).json()[0].boughtBy.name, 'Autora ideas');
  assert.equal((await app.inject({ method: 'POST', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(author.cookie), payload: { title: 'No compartir al destinatario', sharedWithProfileIds: [recipient.id] } })).statusCode, 400);

  const shared = await create('Idea externa', [sharee.id]);
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${shared.id}/claim`, headers: headers(sharee.cookie), payload: {} })).statusCode, 201);
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${shared.id}/claim`, headers: headers(outsider.cookie), payload: {} })).statusCode, 404);
  const unshareReserved = await app.inject({ method: 'PUT', url: `/api/ideas/${shared.id}`, headers: headers(author.cookie), payload: { sharedWithProfileIds: [] } });
  assert.equal(unshareReserved.statusCode, 200, unshareReserved.body);
  assert.equal((db.prepare('SELECT 1 FROM idea_claims WHERE idea_id = ?').get(shared.id)), undefined);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/shared', headers: headers(sharee.cookie) })).json().length, 0);

  await app.inject({ method: 'PUT', url: `/api/ideas/${shared.id}`, headers: headers(author.cookie), payload: { sharedWithProfileIds: [sharee.id] } });
  await app.inject({ method: 'POST', url: `/api/ideas/${shared.id}/claim`, headers: headers(sharee.cookie), payload: {} });
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${shared.id}/purchase`, headers: headers(sharee.cookie), payload: {} })).statusCode, 201);
  assert.equal((await app.inject({ method: 'PUT', url: `/api/ideas/${shared.id}`, headers: headers(author.cookie), payload: { sharedWithProfileIds: [] } })).statusCode, 409);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: headers(author.cookie) })).json().find((idea: any) => idea.id === shared.id).boughtBy.name, 'Invitada ideas');
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/ideas/${shared.id}`, headers: headers(author.cookie) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/mine', headers: headers(author.cookie) })).json().some((idea: any) => idea.id === shared.id), false);
  const notice = (await app.inject({ method: 'GET', url: '/api/notifications', headers: headers(sharee.cookie) })).json()[0];
  assert.equal(notice.entityType, 'idea');
  const history = await app.inject({ method: 'GET', url: '/api/purchases/mine', headers: headers(sharee.cookie) });
  const historyEntry = history.json().find((purchase: any) => purchase.purchaseType === 'idea');
  assert.equal(historyEntry.title, 'Idea externa');
  assert.equal(historyEntry.recipientName, 'Destinataria ideas');
  assert.equal(historyEntry.ideaCreatorName, 'Autora ideas');
  assert.equal(historyEntry.ownerDeleted, true);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/ideas/purchases/${historyEntry.id}`, headers: headers(sharee.cookie) })).statusCode, 200);
  assert.equal((db.prepare('SELECT 1 FROM gift_ideas WHERE id = ?').get(shared.id)), undefined);
  assert.equal((await app.inject({ method: 'GET', url: '/api/purchases/mine', headers: headers(sharee.cookie) })).json().some((purchase: any) => purchase.purchaseType === 'idea'), false);
});

test('admin cleanup lists orphaned idea purchases but never exposes the admin recipient’s own gift', async () => {
  const admin = await profile('Admin limpieza', '1234');
  const author = await profile('Autora limpieza');
  const recipient = await profile('Destinatario limpieza');
  const buyer = await profile('Comprador eliminado');
  const headers = (cookie: string) => ({ cookie });
  const createIdea = async (recipientId: number, title: string) => {
    const created = await app.inject({ method: 'POST', url: `/api/profiles/${recipientId}/ideas`, headers: headers(author.cookie), payload: { title, sharedWithProfileIds: [buyer.id] } });
    assert.equal(created.statusCode, 201, created.body);
    return created.json();
  };
  const buy = async (ideaId: number) => {
    assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${ideaId}/claim`, headers: headers(buyer.cookie), payload: {} })).statusCode, 201);
    assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${ideaId}/purchase`, headers: headers(buyer.cookie), payload: {} })).statusCode, 201);
    return (db.prepare('SELECT id FROM idea_purchases WHERE idea_id = ?').get(ideaId) as { id: number }).id;
  };

  const adminGift = await createIdea(admin.id, 'Regalo del admin');
  const adminGiftPurchaseId = await buy(adminGift.id);
  const detachedAdminGift = await createIdea(admin.id, 'Regalo desvinculado del admin');
  const detachedPurchaseId = await buy(detachedAdminGift.id);
  db.prepare("UPDATE profiles SET name = 'Admin limpieza actualizado' WHERE id = ?").run(admin.id);
  db.prepare('DELETE FROM gift_ideas WHERE id = ?').run(detachedAdminGift.id);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/profiles/${buyer.id}`, headers: headers(admin.cookie) })).statusCode, 200);
  db.prepare('INSERT INTO idea_shares (idea_id, profile_id) VALUES (?, ?)').run(adminGift.id, admin.id);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/ideas/orphaned-purchases', headers: headers(admin.cookie) })).json().some((purchase: any) => purchase.title === 'Regalo del admin'), false);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/ideas/orphaned-purchases/${detachedPurchaseId}`, headers: headers(admin.cookie) })).statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/ideas/orphaned-purchases/${adminGiftPurchaseId}`, headers: headers(admin.cookie) })).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: '/api/ideas/shared', headers: headers(admin.cookie) })).json().some((idea: any) => idea.id === adminGift.id), false);
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${adminGift.id}/claim`, headers: headers(admin.cookie), payload: {} })).statusCode, 404);
  const blindCleanup = await app.inject({ method: 'POST', url: '/api/admin/ideas/orphaned-purchases/clean-self', headers: headers(admin.cookie), payload: {} });
  assert.equal(blindCleanup.statusCode, 200, blindCleanup.body);
  assert.deepEqual(blindCleanup.json(), { ok: true });
  assert.equal(db.prepare('SELECT 1 FROM idea_purchases WHERE id = ?').get(adminGiftPurchaseId), undefined);
  assert.equal(db.prepare('SELECT 1 FROM idea_purchases WHERE id = ?').get(detachedPurchaseId), undefined);
  assert.ok(db.prepare('SELECT 1 FROM gift_ideas WHERE id = ?').get(adminGift.id));

  const hiddenBuyer = await profile('Comprador oculto eliminado');
  const hiddenIdea = await createIdea(admin.id, 'Regalo borrado del admin');
  await app.inject({ method: 'POST', url: `/api/ideas/${hiddenIdea.id}/claim`, headers: headers(hiddenBuyer.cookie), payload: {} });
  await app.inject({ method: 'POST', url: `/api/ideas/${hiddenIdea.id}/purchase`, headers: headers(hiddenBuyer.cookie), payload: {} });
  await app.inject({ method: 'DELETE', url: `/api/ideas/${hiddenIdea.id}`, headers: headers(author.cookie) });
  await app.inject({ method: 'DELETE', url: `/api/admin/profiles/${hiddenBuyer.id}`, headers: headers(admin.cookie) });
  await app.inject({ method: 'POST', url: '/api/admin/ideas/orphaned-purchases/clean-self', headers: headers(admin.cookie), payload: {} });
  assert.equal(db.prepare('SELECT 1 FROM gift_ideas WHERE id = ?').get(hiddenIdea.id), undefined);

  const otherBuyer = await profile('Otro comprador eliminado');
  const otherIdeaResponse = await app.inject({ method: 'POST', url: `/api/profiles/${recipient.id}/ideas`, headers: headers(author.cookie), payload: { title: 'Regalo para limpiar', sharedWithProfileIds: [otherBuyer.id] } });
  assert.equal(otherIdeaResponse.statusCode, 201, otherIdeaResponse.body);
  const otherIdea = otherIdeaResponse.json();
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${otherIdea.id}/claim`, headers: headers(otherBuyer.cookie), payload: {} })).statusCode, 201);
  assert.equal((await app.inject({ method: 'POST', url: `/api/ideas/${otherIdea.id}/purchase`, headers: headers(otherBuyer.cookie), payload: {} })).statusCode, 201);
  const otherPurchaseId = (db.prepare('SELECT id FROM idea_purchases WHERE idea_id = ?').get(otherIdea.id) as { id: number }).id;
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/ideas/${otherIdea.id}`, headers: headers(author.cookie) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/profiles/${otherBuyer.id}`, headers: headers(admin.cookie) })).statusCode, 200);

  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/ideas/orphaned-purchases', headers: headers(author.cookie) })).statusCode, 403);
  const orphaned = await app.inject({ method: 'GET', url: '/api/admin/ideas/orphaned-purchases', headers: headers(admin.cookie) });
  assert.equal(orphaned.statusCode, 200, orphaned.body);
  assert.deepEqual(orphaned.json().map((purchase: any) => purchase.id), [otherPurchaseId]);
  assert.equal(orphaned.json()[0].buyerName, 'Otro comprador eliminado');
  assert.equal(orphaned.json()[0].deletedAt !== null, true);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/ideas/orphaned-purchases/${otherPurchaseId}`, headers: headers(author.cookie) })).statusCode, 403);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/admin/ideas/orphaned-purchases/${otherPurchaseId}`, headers: headers(admin.cookie) })).statusCode, 200);
  assert.equal(db.prepare('SELECT 1 FROM idea_purchases WHERE id = ?').get(otherPurchaseId), undefined);
  assert.equal(db.prepare('SELECT 1 FROM gift_ideas WHERE id = ?').get(otherIdea.id), undefined);
});

test('categories are suggested globally in lowercase without case-only duplicates', async () => {
  alice = await profile('Etiquetas A');
  bob = await profile('Etiquetas B');
  const first = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: alice.cookie }, payload: { title: 'Libro', category: 'Lectura' } });
  assert.equal(first.statusCode, 201);
  assert.equal(first.json().category, 'lectura');
  const sameLabel = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: bob.cookie }, payload: { title: 'Libreta', category: 'LECTURA' } });
  assert.equal(sameLabel.statusCode, 201);
  assert.equal(sameLabel.json().category, 'lectura');
  const saved = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: bob.cookie }, payload: { title: 'Maleta', category: 'Viaje' } });
  assert.equal(saved.statusCode, 201);
  assert.deepEqual((await app.inject({ method: 'GET', url: '/api/categories', headers: { cookie: bob.cookie } })).json(), ['lectura', 'viaje']);
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: bob.cookie } })).json()[0].category, 'viaje');
});

test('owner wishlist stays identical after a claim; visitors see the buyer and can remove their claim', async () => {
  alice = await profile('Ana');
  bob = await profile('Bea');
  const desire = await item(alice.cookie, 'Auriculares');
  const beforeOwner = await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: alice.cookie } });
  assert.equal(beforeOwner.statusCode, 200);
  db.prepare('INSERT INTO claims (item_id, profile_id) VALUES (?, ?)').run(desire.id, bob.id);
  const afterOwner = await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: alice.cookie } });
  const sameProfileRoute = await app.inject({ method: 'GET', url: `/api/profiles/${alice.id}/items`, headers: { cookie: alice.cookie } });
  assert.equal(afterOwner.statusCode, beforeOwner.statusCode);
  assert.equal(afterOwner.body, beforeOwner.body);
  assert.equal(sameProfileRoute.body, beforeOwner.body);
  assert.equal(afterOwner.body.includes('reserved'), false);
  assert.equal(afterOwner.body.includes('Bea'), false);

  const visitor = await app.inject({ method: 'GET', url: `/api/profiles/${alice.id}/items`, headers: { cookie: bob.cookie } });
  assert.deepEqual(visitor.json()[0].reservedBy, { id: bob.id, name: 'Bea', avatar: '🙂' });
  const cancel = await app.inject({ method: 'DELETE', url: `/api/items/${desire.id}/claim`, headers: { cookie: bob.cookie } });
  assert.equal(cancel.statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: `/api/profiles/${alice.id}/items`, headers: { cookie: bob.cookie } })).json()[0].reservedBy, null);
});

test('owner deletion notifies the buyer until they dismiss the notice', async () => {
  alice = await profile('Propietaria');
  bob = await profile('Comprador');
  const desire = await item(alice.cookie, 'Taza azul');
  await app.inject({ method: 'POST', url: `/api/items/${desire.id}/claim`, headers: { cookie: bob.cookie }, payload: {} });

  const removed = await app.inject({ method: 'DELETE', url: `/api/items/${desire.id}`, headers: { cookie: alice.cookie } });
  assert.equal(removed.statusCode, 200);
  const buyerNotices = await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: bob.cookie } });
  assert.deepEqual(buyerNotices.json().map((notice: any) => ({ itemTitle: notice.itemTitle, deletedBy: notice.deletedBy })), [{ itemTitle: 'Taza azul', deletedBy: 'Propietaria' }]);
  const noticeId = buyerNotices.json()[0].id;
  const ownerNotices = await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: alice.cookie } });
  assert.deepEqual(ownerNotices.json(), []);
  assert.doesNotMatch(ownerNotices.body, /Comprador|Taza azul/);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/notifications/${noticeId}`, headers: { cookie: alice.cookie } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/notifications/${noticeId}`, headers: { cookie: bob.cookie } })).statusCode, 200);
  assert.deepEqual((await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: bob.cookie } })).json(), []);
});

test('supports item and alternative CRUD while enforcing profile ownership and one claim', async () => {
  alice = await profile('Cris'); bob = await profile('Dani');
  const desire = await item(alice.cookie, 'Mochila');
  const alternative = await app.inject({ method: 'POST', url: `/api/items/${desire.id}/alternatives`, headers: { cookie: alice.cookie }, payload: { url: 'https://shop.example/blue', title: 'Azul' } });
  assert.equal(alternative.statusCode, 201);
  const updateAlternative = await app.inject({ method: 'PUT', url: `/api/alternatives/${alternative.json().id}`, headers: { cookie: alice.cookie }, payload: { title: 'Azul oscuro' } });
  assert.equal(updateAlternative.statusCode, 200);
  assert.equal(updateAlternative.json().title, 'Azul oscuro');
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/alternatives/${alternative.json().id}`, headers: { cookie: alice.cookie } })).statusCode, 200);

  const update = await app.inject({ method: 'PUT', url: `/api/items/${desire.id}`, headers: { cookie: alice.cookie }, payload: { title: 'Mochila grande', category: 'Viaje' } });
  assert.equal(update.statusCode, 200);
  assert.equal(update.json().title, 'Mochila grande');
  assert.equal((await app.inject({ method: 'PUT', url: `/api/items/${desire.id}`, headers: { cookie: bob.cookie }, payload: { title: 'Hack' } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${desire.id}/claim`, headers: { cookie: alice.cookie } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${desire.id}/claim`, headers: { cookie: bob.cookie } })).statusCode, 201);
  const secondClaim = await profile('Eli');
  assert.equal((await app.inject({ method: 'POST', url: `/api/items/${desire.id}/claim`, headers: { cookie: secondClaim.cookie } })).statusCode, 409);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/items/${desire.id}`, headers: { cookie: alice.cookie } })).statusCode, 200);
});

test('saves a wishlist link with an image when the page has no title or price', async () => {
  alice = await profile('Miniatura');
  const response = await app.inject({
    method: 'POST', url: '/api/items', headers: { cookie: alice.cookie },
    payload: { url: 'https://shop.example/products/pretty-lamp.html', imagePath: '/images/lamp.jpg', price: null },
  });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().title, 'pretty lamp');
  assert.equal(response.json().url, 'https://shop.example/products/pretty-lamp.html');
  assert.equal(response.json().imagePath, '/images/lamp.jpg');
  assert.equal(response.json().price, null);
});

test('accepts comma decimals for item and alternative prices and rejects malformed values', async () => {
  alice = await profile('Precios');
  const created = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie: alice.cookie }, payload: { title: 'Vela', price: '2,5' } });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().price, 2.5);
  const updated = await app.inject({ method: 'PUT', url: `/api/items/${created.json().id}`, headers: { cookie: alice.cookie }, payload: { price: '2.5' } });
  assert.equal(updated.json().price, 2.5);
  const alternative = await app.inject({ method: 'POST', url: `/api/items/${created.json().id}/alternatives`, headers: { cookie: alice.cookie }, payload: { title: 'Roja', price: '3,75' } });
  assert.equal(alternative.statusCode, 201, alternative.body);
  assert.equal(alternative.json().price, 3.75);
  const malformed = await app.inject({ method: 'PUT', url: `/api/items/${created.json().id}`, headers: { cookie: alice.cookie }, payload: { price: '1.234,56' } });
  assert.equal(malformed.statusCode, 400);
});

test('bulk-deletes selected wishes only from the signed-in profile', async () => {
  alice = await profile('Selección');
  bob = await profile('Otra lista');
  const first = await item(alice.cookie, 'Uno');
  const second = await item(alice.cookie, 'Dos');
  const foreign = await item(bob.cookie, 'Ajeno');
  await app.inject({ method: 'POST', url: `/api/items/${first.id}/claim`, headers: { cookie: bob.cookie }, payload: {} });

  const invalid = await app.inject({ method: 'POST', url: '/api/items/mine/delete-selected', headers: { cookie: alice.cookie }, payload: { itemIds: [first.id, foreign.id] } });
  assert.equal(invalid.statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: alice.cookie } })).json().length, 2);

  const deleted = await app.inject({ method: 'POST', url: '/api/items/mine/delete-selected', headers: { cookie: alice.cookie }, payload: { itemIds: [first.id] } });
  assert.equal(deleted.statusCode, 200, deleted.body);
  assert.equal(deleted.json().deleted, 1);
  assert.deepEqual((await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: alice.cookie } })).json().map((row: any) => row.id), [second.id]);
  assert.equal((await app.inject({ method: 'GET', url: '/api/items/mine', headers: { cookie: bob.cookie } })).json()[0].id, foreign.id);
  assert.deepEqual((await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: bob.cookie } })).json().map((notice: any) => ({ itemTitle: notice.itemTitle, deletedBy: notice.deletedBy })), [{ itemTitle: 'Uno', deletedBy: 'Selección' }]);
});

test('manual image URL import requires a session and rejects private targets', async () => {
  const unauthenticated = await app.inject({ method: 'POST', url: '/api/images/import', payload: { url: 'https://example.com/image.png' } });
  assert.equal(unauthenticated.statusCode, 401);
  alice = await profile('Imagen URL');
  const privateTarget = await app.inject({ method: 'POST', url: '/api/images/import', headers: { cookie: alice.cookie }, payload: { url: 'http://127.0.0.1/image.png' } });
  assert.equal(privateTarget.statusCode, 400);
});

test('image uploads require a session and save supported image bytes locally', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const data = png.toString('base64');
  assert.equal((await app.inject({ method: 'POST', url: '/api/images/upload', payload: { type: 'image/png', data } })).statusCode, 401);
  alice = await profile('Subida');
  const uploaded = await app.inject({ method: 'POST', url: '/api/images/upload', headers: { cookie: alice.cookie }, payload: { type: 'image/png', data } });
  assert.equal(uploaded.statusCode, 201, uploaded.body);
  assert.match(uploaded.json().imagePath, /^\/images\/[a-f0-9]{32}\.png$/);
  const unsupported = await app.inject({ method: 'POST', url: '/api/images/upload', headers: { cookie: alice.cookie }, payload: { type: 'image/png', data: Buffer.from('not image').toString('base64') } });
  assert.equal(unsupported.statusCode, 400);
});

test('scraper rejects private targets and rechecks redirect destinations before making the next request', async () => {
  alice = await profile('Scraper');
  const local = await app.inject({ method: 'POST', url: '/api/scrape', headers: { cookie: alice.cookie }, payload: { url: 'http://127.0.0.1/admin' } });
  assert.equal(local.statusCode, 400);
  const unsupported = await app.inject({ method: 'POST', url: '/api/scrape', headers: { cookie: alice.cookie }, payload: { url: 'file:///etc/passwd' } });
  assert.equal(unsupported.statusCode, 400);
});
