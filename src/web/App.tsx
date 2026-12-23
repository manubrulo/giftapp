import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { api, appAssetUrl, downloadApiFile } from './api';
import { allocateLabelColor } from '../shared/label-colors';

declare const __APP_VERSION__: string;

type Profile = { id: number; name: string; avatar: string; hasPin: boolean; role: 'member' | 'admin'; isManaged: boolean };
type AdminProfile = Profile & { itemCount: number; createdAt?: string };
type Family = { id: number; name: string; profileIds: number[] };
type Notice = { id: number; itemTitle: string; deletedBy: string; entityType?: 'wish' | 'idea'; createdAt: string };
type Alternative = { id: number; url: string | null; title: string | null; price: number | null; imagePath: string | null; note: string | null };
type Label = { name: string; color: string };
type ShareProfile = { id: number; name: string; avatar: string; isFamily: boolean | number };
type SharedBy = { id: number; name: string; avatar: string };
type Item = {
  id: number; profileId: number; title: string; url: string | null; imagePath: string | null;
  price: number | null; currency: string; rating: number; notes: string | null; category: string | null;
  labels: Label[]; alternatives: Alternative[]; reservedBy?: { id: number; name: string; avatar: string } | null;
  boughtAt?: string | null; boughtBy?: { name: string; avatar: string } | null;
  ownerDeleted?: boolean; deletedByOwnerName?: string | null;
};
type PurchasedItem = Item & { purchaseType?: 'wish' | 'idea'; ownerName?: string; ownerAvatar?: string; recipientName?: string; ideaCreatorName?: string; purchasedAt?: string };
type ItemDraft = { title: string; url: string; imagePath: string; price: string; currency: string; rating: number; notes: string; labels: string[] };
type GiftIdea = { id: number; recipientProfileId: number | null; recipientName: string; title: string; url: string | null; imagePath: string | null; price: number | null; currency: string; notes: string | null; labels: Label[]; sharedWith?: ShareProfile[]; sharedBy?: SharedBy; reservedBy?: { id: number; name: string; avatar: string } | null; boughtAt?: string | null; boughtBy?: { name: string; avatar: string } | null; ownerDeleted?: boolean; deletedByOwnerName?: string | null };
const AVATARS = [
  '🙂', '😎', '😍', '🤓', '🥳', '🤖', '👻', '🐶', '🐱', '🐼', '🦊', '🐸', '🦄', '🌸', '🚀', '🎧',
];
const btn = 'rounded-xl px-4 py-3 font-semibold active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ribbon disabled:opacity-50';
const primary = `${btn} bg-ribbon text-white`;
const input = 'w-full rounded-xl border border-ink/20 bg-white px-4 py-3 text-base focus-visible:outline-2 focus-visible:outline-ribbon';
const labelColors: Record<string, string> = {
  rose: 'bg-rose-100 text-rose-900', orange: 'bg-orange-100 text-orange-900', amber: 'bg-amber-100 text-amber-900',
  lime: 'bg-lime-100 text-lime-900', emerald: 'bg-emerald-100 text-emerald-900', teal: 'bg-teal-100 text-teal-900',
  sky: 'bg-sky-100 text-sky-900', blue: 'bg-blue-100 text-blue-900', indigo: 'bg-indigo-100 text-indigo-900',
  violet: 'bg-violet-100 text-violet-900', fuchsia: 'bg-fuchsia-100 text-fuchsia-900', slate: 'bg-slate-200 text-slate-900',
};
const labelClass = (color: string) => labelColors[color] ?? labelColors.slate;
const blankDraft = (): ItemDraft => ({ title: '', url: '', imagePath: '', price: '', currency: 'EUR', rating: 3, notes: '', labels: [] });
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

async function fitImageForUpload(file: File): Promise<File> {
  if (file.size <= MAX_IMAGE_BYTES) return file;
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const initialScale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    let scale = initialScale;
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No pudimos preparar la imagen');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (let attempt = 0; attempt < 12; attempt++) {
      const quality = attempt < 4 ? 0.9 - attempt * 0.08 : 0.82;
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality));
      if (!blob) throw new Error('No pudimos preparar la imagen');
      if (blob.size <= MAX_IMAGE_BYTES) {
        const extension = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
        return new File([blob], `imagen.${extension}`, { type: blob.type });
      }
      scale *= 0.8;
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    }
    throw new Error('La imagen sigue siendo demasiado grande. Prueba con una imagen más pequeña.');
  } finally {
    bitmap.close();
  }
}

export default function App() {
  const [me, setMe] = useState<Profile | null | undefined>(undefined);
  useEffect(() => { api<{ me: Profile | null }>('/me').then(r => setMe(r.me)).catch(() => setMe(null)); }, []);
  if (me === undefined) return <main className="p-8 text-center">Cargando…</main>;
  if (!me) return <Picker onLogin={setMe} />;
  return <Home me={me} onMeUpdated={setMe} onLogout={async () => { await api('/logout', {}); setMe(null); }} />;
}

function Shell({ children }: { children: ReactNode }) {
  return <main className="app-shell mx-auto flex min-h-screen max-w-7xl flex-col px-5 pb-6 pt-[max(1.5rem,env(safe-area-inset-top))] sm:px-8"><div className="flex-1">{children}</div><footer className="pt-6 text-center text-xs opacity-60">Regalos · v{__APP_VERSION__}</footer></main>;
}

function Picker({ onLogin }: { onLogin: (p: Profile) => void }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [sel, setSel] = useState<Profile | null>(null);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState('');
  const [pin, setPin] = useState('');
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState(AVATARS[0]);
  const [newPin, setNewPin] = useState('');
  useEffect(() => { api<Profile[]>('/profiles').then(setProfiles).catch(() => setErr('No pudimos cargar los perfiles')); }, []);
  const run = async (fn: () => Promise<{ me: Profile }>) => {
    setErr('');
    try { onLogin((await fn()).me); } catch (e) { setErr(errorText(e)); setPin(''); }
  };
  const back = () => { setSel(null); setCreating(false); setErr(''); setPin(''); };
  if (!profiles) return <Shell><p role="status">Cargando perfiles…</p></Shell>;
  if (creating) return <Shell><h1 className="mb-6 text-3xl font-bold">Nuevo perfil</h1>
    <form className="max-w-md space-y-4" onSubmit={e => { e.preventDefault(); run(() => api('/profiles', { name, avatar, pin: newPin || undefined })); }}>
      <input className={input} placeholder="Tu nombre" value={name} onChange={e => setName(e.target.value)} autoFocus maxLength={30} required />
      <div className="flex flex-wrap gap-2">{AVATARS.map(a => <button type="button" key={a} onClick={() => setAvatar(a)} aria-label={`Avatar ${a}`} aria-pressed={a === avatar} className={`size-12 rounded-xl text-2xl ${a === avatar ? 'bg-ink text-white' : 'bg-moss'}`}>{a}</button>)}</div>
      <input className={input} placeholder="PIN opcional (4 a 8 dígitos)" inputMode="numeric" type="password" value={newPin} onChange={e => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 8))} />
      {err && <p role="alert" className="text-ribbon">{err}</p>}
      <div className="flex gap-3"><button type="button" className={`${btn} bg-moss`} onClick={back}>Cancelar</button><button className={`${primary} flex-1`}>Crear perfil</button></div>
    </form>
  </Shell>;
  if (sel) return <Shell><h1 className="mb-6 text-3xl font-bold">Hola, {sel.name}</h1>
    <form className="max-w-md space-y-4" onSubmit={e => { e.preventDefault(); run(() => api('/login', { profileId: sel.id, pin })); }}>
      <label className="block space-y-2"><span>Tu PIN</span><input className={input} inputMode="numeric" type="password" autoFocus value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} /></label>
      {err && <p role="alert" className="text-ribbon">{err}</p>}
      <div className="flex gap-3"><button type="button" className={`${btn} bg-moss`} onClick={back}>Atrás</button><button className={`${primary} flex-1`}>Entrar</button></div>
    </form>
  </Shell>;
  return <Shell><h1 className="mb-6 text-3xl font-bold tracking-tight">¿Quién eres?</h1>
    {err && <p role="alert" className="mb-4 text-ribbon">{err}</p>}
    <div className="grid max-w-xl grid-cols-2 gap-3">{profiles.map(p => <button key={p.id} className="flex flex-col items-center gap-2 rounded-2xl bg-moss p-5 active:scale-[.98]" onClick={() => p.hasPin ? setSel(p) : run(() => api('/login', { profileId: p.id }))}>
      <span className="text-5xl">{p.avatar}</span><span className="font-semibold">{p.name}{p.hasPin && ' 🔒'}{p.role === 'admin' && <span className="ml-2 rounded-full bg-paper px-2 py-1 text-xs">Admin</span>}</span>
    </button>)}
      <button className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ink/30 p-5" onClick={() => { setErr(''); setCreating(true); }}><span className="text-4xl">＋</span><span className="font-semibold">Nuevo perfil</span></button>
    </div>
  </Shell>;
}

function Home({ me, onMeUpdated, onLogout }: { me: Profile; onMeUpdated: (p: Profile) => void; onLogout: () => void }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [viewingId, setViewingId] = useState(me.id);
  const [myIdeasView, setMyIdeasView] = useState(false);
  const [profileTab, setProfileTab] = useState<'requests' | 'ideas'>('requests');
  const [items, setItems] = useState<Item[]>([]);
  const [ideas, setIdeas] = useState<GiftIdea[]>([]);
  const [sharedIdeas, setSharedIdeas] = useState<GiftIdea[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Item | null | false>(false);
  const [editingIdea, setEditingIdea] = useState<GiftIdea | null | false>(false);
  const [ideaWizardOpen, setIdeaWizardOpen] = useState(false);
  const [ideaWizardRecipientId, setIdeaWizardRecipientId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [reload, setReload] = useState(0);
  const ownList = viewingId === me.id && !myIdeasView;
  const viewing = profiles.find(p => p.id === viewingId) ?? me;
  const refreshProfiles = () => api<Profile[]>('/profiles/visible').then(data => {
    setProfiles(data);
    if (!data.some(profile => profile.id === viewingId)) setViewingId(me.id);
  }).catch(() => setError('No pudimos cargar los perfiles'));
  useEffect(() => { void refreshProfiles(); }, []);
  useEffect(() => {
    let live = true;
    api<Notice[]>('/notifications').then(data => { if (live) setNotices(data); }).catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    setBusy(true); setError('');
    if (myIdeasView) {
      Promise.all([api<GiftIdea[]>('/ideas/mine'), api<GiftIdea[]>('/ideas/shared')]).then(([mine, shared]) => {
        if (live) { setIdeas(mine); setSharedIdeas(shared); }
      }).catch(e => { if (live) setError(errorText(e)); }).finally(() => { if (live) setBusy(false); });
    } else {
      const route = profileTab === 'ideas' && !ownList ? `/profiles/${viewingId}/ideas` : ownList ? '/items/mine' : `/profiles/${viewingId}/items`;
      api<any[]>(route).then(data => { if (live) profileTab === 'ideas' && !ownList ? setIdeas(data) : setItems(data); }).catch(e => { if (live) setError(errorText(e)); }).finally(() => { if (live) setBusy(false); });
    }
    return () => { live = false; };
  }, [ownList, viewingId, reload, myIdeasView, profileTab]);
  useEffect(() => {
    setSelectionMode(false);
    setSelectedIds([]);
  }, [viewingId]);
  useEffect(() => setSelectedIds(ids => ids.filter(id => items.some(item => item.id === id))), [items]);
  const refresh = () => setReload(n => n + 1);
  const refreshAll = () => {
    refresh();
    void refreshProfiles();
    void api<Notice[]>('/notifications').then(setNotices).catch(() => {});
  };
  const removeItem = async (item: Item) => {
    if (!window.confirm(`¿Borrar «${item.title}»?`)) return;
    try { await api(`/items/${item.id}`, undefined, 'DELETE'); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const removeIdea = async (idea: GiftIdea) => {
    if (!window.confirm(`¿Borrar la idea «${idea.title}»?`)) return;
    try { await api(`/ideas/${idea.id}`, undefined, 'DELETE'); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const toggleClaim = async (item: Item) => {
    try { await api(`/items/${item.id}/claim`, {}); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const cancelClaim = async (item: Item) => {
    try { await api(`/items/${item.id}/claim`, undefined, 'DELETE'); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const markBought = async (item: Item) => {
    if (!window.confirm(`¿Marcar «${item.title}» como comprado? Puedes revertirlo desde Ajustes → Regalos comprados.`)) return;
    try { await api(`/items/${item.id}/purchase`, {}); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const claimIdea = async (idea: GiftIdea) => {
    try { await api(`/ideas/${idea.id}/claim`, {}); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const cancelIdeaClaim = async (idea: GiftIdea) => {
    try { await api(`/ideas/${idea.id}/claim`, undefined, 'DELETE'); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const buyIdea = async (idea: GiftIdea) => {
    if (!window.confirm(`¿Marcar «${idea.title}» como comprado? Puedes revertirlo desde Ajustes → Regalos comprados.`)) return;
    try { await api(`/ideas/${idea.id}/purchase`, {}); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const dismissNotice = async (notice: Notice) => {
    try {
      await api(`/notifications/${notice.id}`, undefined, 'DELETE');
      setNotices(current => current.filter(entry => entry.id !== notice.id));
    } catch (e) { setError(errorText(e)); }
  };
  const toggleSelected = (itemId: number) => setSelectedIds(ids => ids.includes(itemId) ? ids.filter(id => id !== itemId) : [...ids, itemId]);
  const deleteSelected = async () => {
    if (!selectedIds.length) return;
    if (!window.confirm(`¿Borrar los ${selectedIds.length} deseos seleccionados? Esta acción no se puede deshacer.`)) return;
    setError('');
    try {
      await api('/items/mine/delete-selected', { itemIds: selectedIds });
      setSelectedIds([]); setSelectionMode(false); refresh();
    } catch (e) { setError(errorText(e)); }
  };
  return <Shell>
    <header className="home-header mb-8 flex flex-wrap items-center justify-between gap-4">
      <div><p className="text-sm opacity-70">Regalos</p><h1 className="text-3xl font-bold tracking-tight">{me.avatar} {me.name}{me.role === 'admin' && <span className="ml-2 rounded-full bg-moss px-2 py-1 align-middle text-xs">Admin</span>}</h1></div>
      <div className="home-actions flex items-center gap-2"><button type="button" className="settings-icon-button rounded-xl bg-moss p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ribbon" onClick={() => setSettingsOpen(true)} aria-label="Ajustes" title="Ajustes"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-6"><path strokeLinecap="round" strokeLinejoin="round" d="M10.3 2.8h3.4l.5 2a7.5 7.5 0 0 1 1.7 1l1.9-.7 1.7 3-1.4 1.5a7.3 7.3 0 0 1 0 2l1.4 1.5-1.7 3-1.9-.7a7.5 7.5 0 0 1-1.7 1l-.5 2h-3.4l-.5-2a7.5 7.5 0 0 1-1.7-1l-1.9.7-1.7-3 1.4-1.5a7.3 7.3 0 0 1 0-2L4.5 8.1l1.7-3 1.9.7a7.5 7.5 0 0 1 1.7-1l.5-2Z"/><circle cx="12" cy="10.6" r="2.6"/></svg></button><button className={`${btn} bg-moss`} onClick={onLogout}>Cambiar de perfil</button></div>
    </header>
    {notices.length > 0 && <section aria-label="Avisos" className="mb-6 space-y-2">{notices.map(notice => <div key={notice.id} role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-700/20 bg-amber-100 p-4 text-amber-950"><p>{notice.deletedBy} ha eliminado «{notice.itemTitle}» {notice.entityType === 'idea' ? 'de sus ideas.' : 'de su lista.'}</p><button className={`${btn} bg-paper`} onClick={() => dismissNotice(notice)}>Descartar</button></div>)}</section>}
    <nav aria-label="Listas" className="mb-7 flex gap-2 overflow-x-auto pb-2">
      <button onClick={() => { setMyIdeasView(false); setViewingId(me.id); }} aria-pressed={ownList} className={`shrink-0 rounded-full px-4 py-2 font-semibold ${ownList ? 'bg-ink text-white' : 'bg-moss'}`}>Mi lista</button>
      {profiles.filter(p => p.id !== me.id).map(p => <button key={p.id} onClick={() => { setMyIdeasView(false); setProfileTab('requests'); setViewingId(p.id); }} aria-pressed={!myIdeasView && viewingId === p.id} className={`shrink-0 rounded-full px-4 py-2 font-semibold ${!myIdeasView && viewingId === p.id ? 'bg-ink text-white' : 'bg-moss'}`}>{p.avatar} {p.name}</button>)}
      {!me.isManaged && <button onClick={() => setMyIdeasView(true)} aria-pressed={myIdeasView} className={`shrink-0 rounded-full px-4 py-2 font-semibold ${myIdeasView ? 'bg-ink text-white' : 'bg-moss'}`}>Ideas</button>}
    </nav>
    {!myIdeasView && !ownList && <nav aria-label="Perfil" className="mb-5 flex gap-2 border-b border-ink/15"><button className={`border-b-2 px-3 py-2 font-semibold ${profileTab === 'requests' ? 'border-ribbon' : 'border-transparent opacity-60'}`} aria-pressed={profileTab === 'requests'} onClick={() => setProfileTab('requests')}>Regalos</button><button className={`border-b-2 px-3 py-2 font-semibold ${profileTab === 'ideas' ? 'border-ribbon' : 'border-transparent opacity-60'}`} aria-pressed={profileTab === 'ideas'} onClick={() => setProfileTab('ideas')}>Mis ideas</button></nav>}
    <div className="home-summary mb-5 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-2xl font-bold">{myIdeasView ? 'Mis ideas' : profileTab === 'ideas' && !ownList ? `Ideas para ${viewing.name}` : ownList ? 'Mis deseos' : `Deseos de ${viewing.name}`}</h2><p className="mt-1 opacity-70">{myIdeasView ? 'Tus ideas privadas y las que han compartido contigo.' : profileTab === 'ideas' && !ownList ? 'Ideas propias y compartidas contigo para esta persona.' : ownList ? 'Comparte tu lista y deja que el resto elija una sorpresa.' : 'Elige algo que le haga ilusión.'}</p></div>
      <div className="home-list-actions flex flex-wrap gap-2"><button type="button" className={`${btn} bg-moss`} onClick={refreshAll} disabled={busy}>{busy ? 'Actualizando…' : 'Actualizar'}</button>
      {ownList && <>
        {selectionMode ? <>
          <button className={`${btn} bg-moss`} onClick={() => { setSelectionMode(false); setSelectedIds([]); }}>Cancelar</button>
          <button className={`${btn} bg-moss`} onClick={() => setSelectedIds(selectedIds.length === items.length ? [] : items.map(item => item.id))}>{selectedIds.length === items.length ? 'Quitar selección' : 'Seleccionar todo'}</button>
          <button type="button" className={`${btn} bg-ribbon text-white`} onClick={deleteSelected} disabled={!selectedIds.length} aria-label={`Borrar ${selectedIds.length} deseos seleccionados`} title={`Borrar ${selectedIds.length} seleccionados`}>🗑️{selectedIds.length > 0 && <span className="ml-2">{selectedIds.length}</span>}</button>
        </> : <>
          <button className={`${btn} bg-moss`} onClick={() => setSelectionMode(true)} disabled={!items.length}>Seleccionar</button>
          <button className={primary} onClick={() => setEditing(null)}>＋ Añadir deseo</button>
        </>}
      </>}
      {myIdeasView && <button className={primary} onClick={() => { setIdeaWizardRecipientId(null); setIdeaWizardOpen(true); }}>＋ Añadir idea</button>}
      {!myIdeasView && !ownList && profileTab === 'ideas' && <button className={primary} onClick={() => setEditingIdea(null)}>＋ Añadir idea</button>}
      </div>
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-ribbon/10 p-3 text-ribbon">{error}</p>}
    {busy ? <p role="status" className="py-8 text-center opacity-70">Cargando…</p> : myIdeasView || profileTab === 'ideas' && !ownList ? <IdeaSections ideas={ideas} sharedIdeas={sharedIdeas} myIdeasView={myIdeasView} viewingName={viewing.name} meId={me.id} onEdit={setEditingIdea} onDelete={idea => void removeIdea(idea)} onClaim={claimIdea} onCancelClaim={cancelIdeaClaim} onBuy={buyIdea} /> : items.length === 0 ? <div className="rounded-2xl bg-moss p-6 sm:p-8"><p className="text-xl font-semibold">{ownList ? 'Tu lista está vacía' : 'Esta lista está vacía'}</p><p className="mt-1 opacity-70">{ownList ? 'Pega un enlace y añade aquí tu primer deseo.' : 'Todavía no hay deseos para mostrar.'}</p></div> :
      <div className="wishlist-grid grid gap-4">{items.map(item => <article key={item.id} className="item-card rounded-2xl bg-moss" style={item.boughtAt ? { opacity: 0.9, filter: 'saturate(0.8)' } : undefined}>
        <ItemCard item={item} ownList={ownList} selectionMode={selectionMode} selected={selectedIds.includes(item.id)} onToggleSelected={() => toggleSelected(item.id)} me={me} onEdit={() => setEditing(item)} onDelete={() => removeItem(item)} onClaim={() => toggleClaim(item)} onCancelClaim={() => cancelClaim(item)} onMarkBought={() => markBought(item)} onRefresh={refresh} />
      </article>)}</div>}
    {editing !== false && <ItemEditor item={editing} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
    {editingIdea !== false && <IdeaEditor idea={editingIdea} recipientId={viewingId} recipientName={viewing.name} onClose={() => setEditingIdea(false)} onSaved={() => { setEditingIdea(false); refresh(); }} />}
    {ideaWizardOpen && (ideaWizardRecipientId === null ? <IdeaRecipientStep profiles={profiles.filter(profile => profile.id !== me.id)} onChoose={profile => setIdeaWizardRecipientId(profile.id)} onClose={() => setIdeaWizardOpen(false)} /> : <IdeaEditor idea={null} recipientId={ideaWizardRecipientId} recipientName={profiles.find(profile => profile.id === ideaWizardRecipientId)?.name ?? 'la persona elegida'} onBack={() => setIdeaWizardRecipientId(null)} onClose={() => setIdeaWizardOpen(false)} onSaved={() => { setIdeaWizardOpen(false); refresh(); }} />)}
    {settingsOpen && <SettingsDialog me={me} onClose={() => setSettingsOpen(false)} onMeUpdated={onMeUpdated} onProfilesChanged={() => { void refreshProfiles(); }} onPurchasesChanged={refresh} />}
  </Shell>;
}

function SettingsDialog({ me, onClose, onMeUpdated, onProfilesChanged, onPurchasesChanged }: {
  me: Profile; onClose: () => void; onMeUpdated: (p: Profile) => void; onProfilesChanged: () => void; onPurchasesChanged: () => void;
}) {
  const [name, setName] = useState(me.name);
  const [avatar, setAvatar] = useState(me.avatar);
  const [pin, setPin] = useState('');
  const [clearPin, setClearPin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [adminProfiles, setAdminProfiles] = useState<AdminProfile[]>([]);
  const [families, setFamilies] = useState<Family[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminSection, setAdminSection] = useState<'users' | 'families'>('users');
  const [settingsSection, setSettingsSection] = useState<'profile' | 'purchases'>('profile');
  const exportWishlist = async (format: 'csv' | 'yaml') => {
    setError('');
    try { await downloadApiFile(`/items/mine/export?format=${format}`, `mis-deseos.${format === 'yaml' ? 'yml' : 'csv'}`); }
    catch (e) { setError(errorText(e)); }
  };
  const saveProfile = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      const result = await api<{ me: Profile }>('/me/profile', { name, avatar, ...(clearPin ? { pin: null } : pin ? { pin } : {}) }, 'PUT');
      onMeUpdated(result.me); setPin(''); setClearPin(false); setNotice('Perfil actualizado.');
    } catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  const loadAdmins = async () => {
    setAdminLoading(true); setError('');
    try {
      const [profiles, currentFamilies] = await Promise.all([api<AdminProfile[]>('/admin/profiles'), api<Family[]>('/admin/families')]);
      setAdminProfiles(profiles); setFamilies(currentFamilies);
    }
    catch (e) { setError(errorText(e)); }
    finally { setAdminLoading(false); }
  };
  const reloadFamilies = async () => { await loadAdmins(); onProfilesChanged(); };
  useEffect(() => { if (me.role === 'admin') void loadAdmins(); }, [me.role]);
  const updateAdminProfile = async (profileId: number, changes: Record<string, unknown>) => {
    try {
      const { familyIds, ...profileChanges } = changes;
      await api(`/admin/profiles/${profileId}`, profileChanges, 'PUT');
      if (Array.isArray(familyIds)) {
        for (const family of families) {
          const profileIds = familyIds.includes(family.id)
            ? [...new Set([...family.profileIds, profileId])]
            : family.profileIds.filter(id => id !== profileId);
          if (profileIds.length !== family.profileIds.length || profileIds.some((id, index) => id !== family.profileIds[index])) {
            await api(`/admin/families/${family.id}`, { profileIds }, 'PUT');
          }
        }
      }
      await loadAdmins(); onProfilesChanged();
      if (profileId === me.id) {
        const updated = await api<{ me: Profile }>('/me');
        if (updated.me) onMeUpdated(updated.me);
      }
    } catch (e) { setError(errorText(e)); }
  };
  const removeProfile = async (profile: AdminProfile) => {
    if (!window.confirm(`¿Eliminar el perfil de ${profile.name}? Se borrarán sus ${profile.itemCount} deseos y sus reservas.`)) return;
    try { await api(`/admin/profiles/${profile.id}`, undefined, 'DELETE'); await loadAdmins(); onProfilesChanged(); }
    catch (e) { setError(errorText(e)); }
  };
  return <div className="fixed inset-0 z-20 overflow-y-auto bg-ink/50 p-4" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="settings-title" className="modal-panel mx-auto my-5 max-w-2xl rounded-2xl bg-paper p-5 shadow-xl sm:p-7">
      <div className="mb-5 flex items-center justify-between gap-3"><h2 id="settings-title" className="text-2xl font-bold">Ajustes</h2><button className={`${btn} bg-moss`} onClick={onClose} aria-label="Cerrar">×</button></div>
      <nav aria-label="Categorías de ajustes" className="mb-5 flex gap-2 border-b border-ink/15">
        <button type="button" className={`border-b-2 px-3 py-2 font-semibold ${settingsSection === 'profile' ? 'border-ribbon text-ink' : 'border-transparent opacity-60'}`} aria-pressed={settingsSection === 'profile'} onClick={() => setSettingsSection('profile')}>Perfil</button>
        <button type="button" className={`border-b-2 px-3 py-2 font-semibold ${settingsSection === 'purchases' ? 'border-ribbon text-ink' : 'border-transparent opacity-60'}`} aria-pressed={settingsSection === 'purchases'} onClick={() => setSettingsSection('purchases')}>Mis regalos</button>
      </nav>
      {settingsSection === 'profile' && <>
      <form onSubmit={saveProfile} className="space-y-4">
        <h3 className="text-lg font-bold">Mi perfil</h3>
        {me.isManaged && <p role="status" className="rounded-xl bg-moss p-3 text-sm">Esta cuenta está administrada: solo puede ver y editar su lista, y no puede usar Ideas. Solo otro administrador puede cambiar este ajuste.</p>}
        <label className="block space-y-1"><span className="font-semibold">Nombre</span><input className={input} value={name} onChange={e => setName(e.target.value)} maxLength={30} required /></label>
        <div><p className="mb-2 font-semibold">Avatar</p><div className="flex flex-wrap gap-2">{AVATARS.map(a => <button type="button" key={a} onClick={() => setAvatar(a)} aria-label={`Avatar ${a}`} aria-pressed={a === avatar} className={`size-12 rounded-xl text-2xl ${a === avatar ? 'bg-ink text-white' : 'bg-moss'}`}>{a}</button>)}</div></div>
        <label className="block space-y-1"><span className="font-semibold">{me.hasPin ? 'Cambiar PIN' : 'Añadir PIN'}</span><input className={input} placeholder="Deja vacío para no cambiarlo" inputMode="numeric" type="password" value={pin} onChange={e => { setClearPin(false); setPin(e.target.value.replace(/\D/g, '').slice(0, 8)); }} /></label>
        {me.hasPin && <label className="flex items-center gap-2"><input type="checkbox" checked={clearPin} onChange={e => { setClearPin(e.target.checked); setPin(''); }} /> Quitar el PIN</label>}
        {notice && <p role="status" className="text-sm text-green-800">{notice}</p>}
        <button className={primary} disabled={saving}>{saving ? 'Guardando…' : 'Guardar perfil'}</button>
      </form>
      <section className="mt-8 border-t border-ink/15 pt-6" aria-labelledby="export-wishlist-title">
        <h3 id="export-wishlist-title" className="text-lg font-bold">Exportar mis deseos</h3>
        <p className="mb-3 text-sm opacity-70">Descarga los deseos que aparecen en tu lista. Los deseos borrados y la información de reservas y compras no se incluyen.</p>
        <div className="flex flex-wrap gap-2"><button type="button" className={`${btn} bg-moss`} onClick={() => void exportWishlist('csv')}>Descargar CSV</button><button type="button" className={`${btn} bg-moss`} onClick={() => void exportWishlist('yaml')}>Descargar YAML</button></div>
      </section>
      </>}
      {settingsSection === 'purchases' && <MyGiftsSection me={me} onItemsChanged={onPurchasesChanged} />}
      {settingsSection === 'profile' && me.role === 'admin' && <section className="mt-8 border-t border-ink/15 pt-6">
        <nav aria-label="Administración" className="mb-5 flex gap-2 border-b border-ink/15">
          <button type="button" className={`border-b-2 px-3 py-2 font-semibold ${adminSection === 'users' ? 'border-ribbon text-ink' : 'border-transparent opacity-60'}`} aria-pressed={adminSection === 'users'} onClick={() => setAdminSection('users')}>Usuarios</button>
          <button type="button" className={`border-b-2 px-3 py-2 font-semibold ${adminSection === 'families' ? 'border-ribbon text-ink' : 'border-transparent opacity-60'}`} aria-pressed={adminSection === 'families'} onClick={() => setAdminSection('families')}>Familias</button>
        </nav>
        {adminLoading ? <p role="status">Cargando…</p> : adminSection === 'users' ? <section aria-labelledby="users-section-title">
          <div className="mb-3"><h3 id="users-section-title" className="text-lg font-bold">Administrar usuarios</h3><p className="text-sm opacity-70">Gestiona perfiles y asigna cada usuario a una o más familias.</p></div>
          <AdminProfilesList profiles={adminProfiles} families={families} meId={me.id} onSave={updateAdminProfile} onDelete={removeProfile} />
        </section> : <section aria-labelledby="families-section-title">
          <div className="mb-3"><h3 id="families-section-title" className="text-lg font-bold">Administrar familias</h3><p className="text-sm opacity-70">Cada perfil solo puede ver las listas de perfiles que comparten al menos una familia.</p></div>
          <FamilyManager families={families} profiles={adminProfiles} onChanged={reloadFamilies} onError={setError} />
        </section>}
      </section>}
      {error && <p role="alert" className="mt-4 rounded-xl bg-ribbon/10 p-3 text-ribbon">{error}</p>}
    </section>
  </div>;
}

function MyGiftsSection({ me, onItemsChanged }: { me: Profile; onItemsChanged: () => void }) {
  const [items, setItems] = useState<PurchasedItem[]>([]);
  const [reserved, setReserved] = useState<Array<{ item: Item | GiftIdea; type: 'wish' | 'idea'; recipient: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = async () => {
    setLoading(true); setError('');
    try {
      const [bought, profiles] = await Promise.all([
        api<PurchasedItem[]>('/purchases/mine'), api<Profile[]>('/profiles/visible'),
      ]);
      const others = profiles.filter(profile => profile.id !== me.id);
      const lists = await Promise.all(others.map(async profile => {
        const [wishes, ideas] = await Promise.all([
          api<Item[]>(`/profiles/${profile.id}/items`),
          me.isManaged ? Promise.resolve([] as GiftIdea[]) : api<GiftIdea[]>(`/profiles/${profile.id}/ideas`).catch(() => [] as GiftIdea[]),
        ]);
        return [
          ...wishes.filter(item => item.reservedBy?.id === me.id).map(item => ({ item, type: 'wish' as const, recipient: profile.name })),
          ...ideas.filter(idea => idea.reservedBy?.id === me.id).map(item => ({ item, type: 'idea' as const, recipient: item.recipientName || profile.name })),
        ];
      }));
      setItems(bought); setReserved(lists.flat());
    } catch (e) { setError(errorText(e)); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    void load();
  }, [me.id, me.isManaged]);
  const revert = async (item: PurchasedItem) => {
    if (!window.confirm(`¿Revertir la compra de «${item.title}»? Se quitará la reserva${item.ownerDeleted ? ' y el regalo eliminado desaparecerá del historial' : ''}.`)) return;
    setError('');
    try {
      await api(item.purchaseType === 'idea' ? `/ideas/purchases/${item.id}` : `/purchases/${item.id}`, undefined, 'DELETE');
      setItems(current => current.filter(entry => !(entry.id === item.id && entry.purchaseType === item.purchaseType)));
      onItemsChanged();
    } catch (e) { setError(errorText(e)); }
  };
  const cancelReservation = async (entry: typeof reserved[number]) => {
    setError('');
    try {
      await api(entry.type === 'idea' ? `/ideas/${entry.item.id}/claim` : `/items/${entry.item.id}/claim`, undefined, 'DELETE');
      setReserved(current => current.filter(candidate => !(candidate.type === entry.type && candidate.item.id === entry.item.id)));
      onItemsChanged();
    } catch (e) { setError(errorText(e)); }
  };
  const purchasedGroups = Object.entries(items.reduce<Record<string, PurchasedItem[]>>((groups, item) => {
    const recipient = item.purchaseType === 'idea' ? item.recipientName || 'Destinatario' : item.ownerName || 'Destinatario';
    (groups[recipient] ??= []).push(item); return groups;
  }, {}));
  const reservedGroups = Object.entries(reserved.reduce<Record<string, typeof reserved>>((groups, entry) => {
    (groups[entry.recipient] ??= []).push(entry); return groups;
  }, {}));
  return <section aria-labelledby="my-gifts-title" className="mt-8 border-t border-ink/15 pt-6">
    <h3 id="my-gifts-title" className="text-lg font-bold">Mis regalos</h3>
    <p className="mb-4 text-sm opacity-70">Tus regalos reservados y los que ya has comprado, agrupados por destinatario.</p>
    {error && <p role="alert" className="mb-3 rounded-xl bg-ribbon/10 p-3 text-ribbon">{error}</p>}
    {loading ? <p role="status" className="py-3 opacity-70">Cargando…</p> : <div className="space-y-5">
      <section aria-labelledby="reserved-gifts-heading"><h4 id="reserved-gifts-heading" className="mb-2 font-bold">Me los he pedido</h4>
        {reservedGroups.length === 0 ? <p className="rounded-xl bg-moss p-3 text-sm opacity-70">No tienes regalos reservados.</p> : <div className="space-y-3">{reservedGroups.map(([recipient, entries]) => <section key={recipient} className="rounded-xl bg-moss p-3"><h5 className="mb-2 font-semibold">{recipient}</h5><ul className="space-y-2">{entries.map(entry => <li key={`${entry.type}-${entry.item.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper p-3"><div><p className="font-semibold">{entry.item.title}</p><p className="text-sm opacity-70">{entry.type === 'idea' ? 'Idea' : 'Deseo'}</p></div><button type="button" className={`${btn} bg-white`} onClick={() => void cancelReservation(entry)}>Quitar reserva</button></li>)}</ul></section>)}</div>}
      </section>
      <section aria-labelledby="purchased-gifts-heading"><h4 id="purchased-gifts-heading" className="mb-2 font-bold">Comprados</h4>
        {purchasedGroups.length === 0 ? <p className="rounded-xl bg-moss p-3 text-sm opacity-70">Aún no has marcado regalos como comprados.</p> : <div className="space-y-3">{purchasedGroups.map(([recipient, entries]) => <section key={recipient} className="rounded-xl bg-moss p-3"><h5 className="mb-2 font-semibold">{recipient}</h5><ul className="space-y-2">{entries.map(item => <li key={`${item.purchaseType ?? 'wish'}-${item.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-paper p-3"><div><p className="font-semibold">{item.ownerAvatar ?? '🎁'} {item.title}</p><p className="text-sm opacity-70">{item.purchaseType === 'idea' ? `Idea de ${item.ideaCreatorName}` : 'Deseo'}{item.ownerDeleted ? ` · Eliminado por ${item.deletedByOwnerName || item.ownerName || 'su autor'}` : ''}</p></div><button type="button" className={`${btn} bg-white`} onClick={() => void revert(item)}>Revertir compra</button></li>)}</ul></section>)}</div>}
      </section>
    </div>}
  </section>;
}

function FamilyManager({ families, profiles, onChanged, onError }: {
  families: Family[]; profiles: AdminProfile[]; onChanged: () => Promise<void>; onError: (message: string) => void;
}) {
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const createFamily = async (event: FormEvent) => {
    event.preventDefault(); onError(''); setSaving(true);
    try { await api('/admin/families', { name: newName }); setNewName(''); await onChanged(); }
    catch (error) { onError(errorText(error)); }
    finally { setSaving(false); }
  };
  const deleteFamily = async (family: Family) => {
    if (!window.confirm(`¿Eliminar «${family.name}»? Los perfiles y sus deseos se conservarán. Quienes no pertenezcan a otra familia solo podrán ver su propia lista hasta que se les asigne de nuevo.`)) return;
    onError('');
    try { await api(`/admin/families/${family.id}`, undefined, 'DELETE'); await onChanged(); }
    catch (error) { onError(errorText(error)); }
  };
  return <div className="space-y-4">
    <form onSubmit={createFamily} className="flex flex-wrap gap-2"><input className={`${input} min-w-48 flex-1`} aria-label="Nombre de la nueva familia" placeholder="Nombre de la familia" value={newName} onChange={event => setNewName(event.target.value)} maxLength={60} required /><button className={primary} disabled={saving}>{saving ? 'Creando…' : '＋ Crear familia'}</button></form>
    {families.length === 0 && <p className="text-sm opacity-70">Todavía no hay familias. Los perfiles sin familia solo ven su propia lista.</p>}
    {families.map(family => <FamilyRow key={family.id} family={family} profiles={profiles} onChanged={onChanged} onError={onError} onDelete={() => deleteFamily(family)} />)}
  </div>;
}

function FamilyRow({ family, profiles, onChanged, onError, onDelete }: {
  family: Family; profiles: AdminProfile[]; onChanged: () => Promise<void>; onError: (message: string) => void; onDelete: () => void;
}) {
  const [name, setName] = useState(family.name);
  const [profileIds, setProfileIds] = useState(family.profileIds);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setName(family.name); setProfileIds(family.profileIds); }, [family]);
  const save = async (event: FormEvent) => {
    event.preventDefault(); onError(''); setSaving(true);
    try { await api(`/admin/families/${family.id}`, { name, profileIds }, 'PUT'); await onChanged(); }
    catch (error) { onError(errorText(error)); }
    finally { setSaving(false); }
  };
  return <form onSubmit={save} className="rounded-xl border border-ink/15 p-3">
    <div className="flex flex-wrap items-center gap-2"><input className={`${input} min-w-48 flex-1`} aria-label={`Nombre de ${family.name}`} value={name} onChange={event => setName(event.target.value)} maxLength={60} required /><button className={`${btn} bg-moss`} disabled={saving}>{saving ? 'Guardando…' : 'Guardar familia'}</button><button type="button" className="px-2 text-sm text-ribbon underline" onClick={onDelete}>Eliminar</button></div>
    <fieldset className="mt-3"><legend className="mb-2 text-sm font-semibold">Miembros</legend><div className="grid gap-2 sm:grid-cols-2">{profiles.map(profile => <label key={profile.id} className="flex items-center gap-2 rounded-lg bg-white/70 px-3 py-2"><input type="checkbox" checked={profileIds.includes(profile.id)} onChange={event => setProfileIds(ids => event.target.checked ? [...ids, profile.id] : ids.filter(id => id !== profile.id))} />{profile.avatar} {profile.name}</label>)}</div></fieldset>
  </form>;
}

function AdminProfilesList({ profiles, families, meId, onSave, onDelete }: {
  profiles: AdminProfile[]; families: Family[]; meId: number;
  onSave: (profileId: number, changes: Record<string, unknown>) => void; onDelete: (profile: AdminProfile) => void;
}) {
  const [query, setQuery] = useState('');
  const filtered = profiles.filter(profile => profile.name.toLocaleLowerCase('es').includes(query.trim().toLocaleLowerCase('es')));
  return <div>
    <label className="mb-3 block"><span className="sr-only">Buscar usuario</span><input className={input} value={query} onChange={event => setQuery(event.target.value)} placeholder="Escribe un nombre" aria-label="Buscar usuario" /></label>
    {filtered.length ? <div className="space-y-2">{filtered.map(profile => <details key={profile.id} className="rounded-xl border border-ink/15 bg-white/40">
      <summary className="cursor-pointer list-none rounded-xl px-4 py-3 font-semibold focus-visible:outline-2 focus-visible:outline-ribbon"><span className="mr-2 inline-block transition-transform details-chevron">⌄</span>{profile.avatar} {profile.name} <span className="text-sm font-normal opacity-65">· {profile.itemCount} deseos</span></summary>
      <div className="px-3 pb-3"><AdminProfileRow profile={profile} families={families} self={profile.id === meId} onSave={changes => onSave(profile.id, changes)} onDelete={() => onDelete(profile)} /></div>
    </details>)}</div> : <p className="rounded-xl bg-moss p-3 text-sm opacity-70">No se encontraron usuarios.</p>}
  </div>;
}

function AdminProfileRow({ profile, families, self, onSave, onDelete }: {
  profile: AdminProfile; families: Family[]; self: boolean; onSave: (changes: Record<string, unknown>) => void; onDelete: () => void;
}) {
  const [name, setName] = useState(profile.name);
  const [avatar, setAvatar] = useState(profile.avatar);
  const [role, setRole] = useState(profile.role);
  const [isManaged, setIsManaged] = useState(profile.isManaged);
  const [pin, setPin] = useState('');
  const [clearPin, setClearPin] = useState(false);
  const [familyIds, setFamilyIds] = useState<number[]>(families.filter(family => family.profileIds.includes(profile.id)).map(family => family.id));
  useEffect(() => { setName(profile.name); setAvatar(profile.avatar); setRole(profile.role); setIsManaged(profile.isManaged); }, [profile]);
  useEffect(() => { setFamilyIds(families.filter(family => family.profileIds.includes(profile.id)).map(family => family.id)); }, [families, profile.id]);
  return <form className="rounded-xl border border-ink/15 p-3" onSubmit={e => { e.preventDefault(); onSave({ name, avatar, role, familyIds, ...(!self ? { isManaged } : {}), ...(clearPin ? { pin: null } : pin ? { pin } : {}) }); setPin(''); setClearPin(false); }}>
      <div className="admin-row-heading mb-2 flex items-center justify-between gap-2"><span className="font-semibold">{profile.avatar} {profile.name} · {profile.itemCount} deseos</span>{!self && <button type="button" className="text-sm text-ribbon underline" onClick={onDelete}>Eliminar perfil</button>}</div>
    <div className="grid gap-2 sm:grid-cols-2"><input className={input} aria-label={`Nombre de ${profile.name}`} value={name} onChange={e => setName(e.target.value)} maxLength={30} required /><select className={input} aria-label={`Rol de ${profile.name}`} value={role} disabled={self} onChange={e => setRole(e.target.value as 'admin' | 'member')}><option value="member">Miembro</option><option value="admin">Administrador</option></select></div>
    <label className="mt-3 flex items-start gap-2 rounded-lg bg-white/70 px-3 py-2 text-sm"><input type="checkbox" checked={isManaged} disabled={self} onChange={e => setIsManaged(e.target.checked)} />Cuenta administrada <span className="opacity-70">Solo puede ver y editar su propia lista, y no puede usar Ideas. Un administrador debe cambiar este ajuste.{self ? ' Otro administrador puede cambiarlo.' : ''}</span></label>
    <div className="mt-2 flex flex-wrap gap-2">{AVATARS.map(a => <button type="button" key={a} onClick={() => setAvatar(a)} aria-label={`Avatar ${a} para ${profile.name}`} aria-pressed={a === avatar} className={`size-9 rounded-lg text-xl ${a === avatar ? 'bg-ink text-white' : 'bg-moss'}`}>{a}</button>)}</div>
    <fieldset className="mt-3"><legend className="mb-2 text-sm font-semibold">Familias</legend>{families.length ? <div className="flex flex-wrap gap-2">{families.map(family => <label key={family.id} className="flex items-center gap-2 rounded-lg bg-white/70 px-3 py-2 text-sm"><input type="checkbox" checked={familyIds.includes(family.id)} onChange={e => setFamilyIds(ids => e.target.checked ? [...ids, family.id] : ids.filter(id => id !== family.id))} />{family.name}</label>)}</div> : <p className="text-sm opacity-60">Aún no hay familias.</p>}</fieldset>
    <div className="mt-2 flex flex-wrap items-center gap-2"><input className={`${input} min-w-40 flex-1`} placeholder={profile.hasPin ? 'PIN nuevo (vacío = mantener)' : 'PIN opcional'} inputMode="numeric" type="password" value={pin} onChange={e => { setPin(e.target.value.replace(/\D/g, '').slice(0, 8)); setClearPin(false); }} />{profile.hasPin && <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={clearPin} onChange={e => { setClearPin(e.target.checked); setPin(''); }} /> Quitar PIN</label>}<button className={`${btn} bg-moss`}>Guardar</button></div>
  </form>;
}

function ItemCard({ item, ownList, selectionMode, selected, onToggleSelected, me, onEdit, onDelete, onClaim, onCancelClaim, onMarkBought, onRefresh }: {
  item: Item; ownList: boolean; selectionMode: boolean; selected: boolean; onToggleSelected: () => void; me: Profile;
  onEdit: () => void; onDelete: () => void; onClaim: () => void; onCancelClaim: () => void; onMarkBought: () => void; onRefresh: () => void;
}) {
  const [altOpen, setAltOpen] = useState(false);
  const [altUrl, setAltUrl] = useState('');
  const [altTitle, setAltTitle] = useState('');
  const [altPrice, setAltPrice] = useState('');
  const [altNote, setAltNote] = useState('');
  const [editingAlt, setEditingAlt] = useState<Alternative | null>(null);
  const [localError, setLocalError] = useState('');
  const myClaim = !ownList && item.reservedBy?.id === me.id;
  const addAlternative = async (event: FormEvent) => {
    event.preventDefault(); setLocalError('');
    const payload = { url: altUrl, title: altTitle, price: altPrice.trim() === '' ? null : altPrice, note: altNote };
    try {
      if (editingAlt) await api(`/alternatives/${editingAlt.id}`, payload, 'PUT');
      else await api(`/items/${item.id}/alternatives`, payload);
      setAltUrl(''); setAltTitle(''); setAltPrice(''); setAltNote(''); setEditingAlt(null); setAltOpen(false); onRefresh();
    }
    catch (e) { setLocalError(errorText(e)); }
  };
  const removeAlternative = async (alt: Alternative) => {
    if (!window.confirm('¿Quitar esta alternativa?')) return;
    try { await api(`/alternatives/${alt.id}`, undefined, 'DELETE'); onRefresh(); } catch (e) { setLocalError(errorText(e)); }
  };
  return <>
    {ownList && selectionMode && <label className="flex cursor-pointer items-center gap-3 bg-paper px-4 py-3 font-semibold"><input type="checkbox" className="size-5 accent-ribbon" checked={selected} onChange={onToggleSelected} />Seleccionar este deseo</label>}
    {item.imagePath && <div className="item-card-image"><img src={appAssetUrl(item.imagePath)} alt="" className="h-48 w-full bg-white object-contain p-3" style={item.boughtAt ? { filter: 'saturate(0.6)', opacity: 0.88 } : undefined} loading="lazy" /></div>}
    <div className={`item-card-content p-5 ${selected ? 'ring-2 ring-inset ring-ribbon' : ''}`}>
      <div className="item-card-heading flex items-start justify-between gap-3"><div><h3 className={`text-xl font-bold leading-tight ${item.boughtAt ? 'line-through decoration-ribbon decoration-2' : ''}`}>{item.title}</h3>{item.labels.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{item.labels.map(label => <span key={label.name} className={`inline-flex rounded-full px-3 py-1 text-sm font-medium ${labelClass(label.color)}`}>{label.name}</span>)}</div>}</div>
        <span className="shrink-0 text-ribbon" aria-label={`Valoración ${item.rating} de 5`}>{'★'.repeat(item.rating)}<span className="opacity-30">{'★'.repeat(5 - item.rating)}</span></span>
      </div>
      {item.price != null && <p className="mt-3 text-lg font-semibold">{new Intl.NumberFormat('es', { style: 'currency', currency: item.currency || 'EUR' }).format(item.price)}</p>}
      {item.notes && <p className="mt-3 whitespace-pre-wrap">{item.notes}</p>}
      {item.url && <a className="mt-3 inline-block font-semibold underline decoration-ribbon underline-offset-4" href={item.url} target="_blank" rel="noreferrer">Ver enlace ↗</a>}
      {item.alternatives.length > 0 && <div className="mt-4 border-t border-ink/15 pt-3"><p className="mb-2 font-semibold">También me valen</p><ul className="space-y-2">{item.alternatives.map(alt => <li key={alt.id} className="flex items-start justify-between gap-2 text-sm"><div>{alt.url ? <a className="underline" href={alt.url} target="_blank" rel="noreferrer">{alt.title || alt.url}</a> : <span>{alt.title}</span>}{alt.price != null && <span className="ml-2 font-semibold">{new Intl.NumberFormat('es', { style: 'currency', currency: item.currency || 'EUR' }).format(alt.price)}</span>}{alt.note && <p className="opacity-70">{alt.note}</p>}</div>{ownList && <div className="flex gap-2"><button className="text-ink underline" onClick={() => { setEditingAlt(alt); setAltUrl(alt.url ?? ''); setAltTitle(alt.title ?? ''); setAltPrice(alt.price == null ? '' : String(alt.price)); setAltNote(alt.note ?? ''); setAltOpen(true); }}>Editar</button><button className="text-ribbon" onClick={() => removeAlternative(alt)} aria-label={`Quitar ${alt.title || 'alternativa'}`}>×</button></div>}</li>)}</ul></div>}
      {!ownList && item.ownerDeleted && <p className="mt-3 rounded-xl bg-paper/70 p-3 text-sm opacity-80">Eliminado por {item.deletedByOwnerName || 'el dueño'}.</p>}
      {ownList ? !selectionMode && <div className="item-card-actions mt-4 flex flex-wrap gap-2"><button className={`${btn} bg-paper`} onClick={onEdit}>Editar</button><button className={`${btn} bg-paper`} onClick={() => setAltOpen(v => !v)}>{altOpen ? 'Cerrar' : '＋ Alternativa'}</button><button className={`${btn} text-ribbon`} onClick={onDelete}>Borrar</button></div> : item.boughtAt ? <div role="status" className="reservation-row mt-4 flex items-center gap-3 rounded-xl bg-paper/70 p-3 font-semibold">{item.boughtBy?.avatar ?? '🎁'} Comprado por {item.boughtBy?.name ?? 'otra persona'}</div> : <div className="reservation-row mt-4 flex items-center justify-between gap-3 rounded-xl bg-paper/70 p-3">{item.reservedBy ? <p className="font-semibold">{item.reservedBy.avatar} Reservado por {item.reservedBy.name}</p> : <p className="opacity-70">¿Quieres comprarlo?</p>}
        {item.reservedBy ? myClaim ? <div className="flex flex-wrap gap-2"><button className={`${btn} bg-moss`} onClick={onCancelClaim}>Quitar mi reserva</button><button className={`${btn} bg-ribbon text-white`} onClick={onMarkBought}>Comprado</button></div> : null : <button className={primary} onClick={onClaim}>¡Me lo pido!</button>}</div>}
      {altOpen && <form onSubmit={addAlternative} className="mt-4 space-y-2 rounded-xl bg-paper p-3"><p className="font-semibold">{editingAlt ? 'Editar alternativa' : 'Añadir alternativa'}</p><input className={input} placeholder="Enlace" type="url" value={altUrl} onChange={e => setAltUrl(e.target.value)} /><input className={input} placeholder="Nombre (opcional)" value={altTitle} onChange={e => setAltTitle(e.target.value)} /><input className={input} placeholder="Precio (opcional)" type="text" inputMode="decimal" value={altPrice} onChange={e => setAltPrice(e.target.value)} /><input className={input} placeholder="Nota (opcional)" value={altNote} onChange={e => setAltNote(e.target.value)} />{localError && <p role="alert" className="text-sm text-ribbon">{localError}</p>}<button className={`${btn} bg-ink text-white`}>{editingAlt ? 'Guardar cambios' : 'Guardar alternativa'}</button></form>}
      {localError && !altOpen && <p role="alert" className="mt-2 text-sm text-ribbon">{localError}</p>}
    </div>
  </>;
}

function IdeaSections({ ideas, sharedIdeas, myIdeasView, viewingName, meId, onEdit, onDelete, onClaim, onCancelClaim, onBuy }: {
  ideas: GiftIdea[]; sharedIdeas: GiftIdea[]; myIdeasView: boolean; viewingName: string; meId: number;
  onEdit: (idea: GiftIdea) => void; onDelete: (idea: GiftIdea) => void;
  onClaim: (idea: GiftIdea) => void; onCancelClaim: (idea: GiftIdea) => void; onBuy: (idea: GiftIdea) => void;
}) {
  if (!myIdeasView) {
    const owned = ideas.filter(idea => !idea.sharedBy);
    const shared = ideas.filter(idea => !!idea.sharedBy);
    return <div className="space-y-6">
      {ideas.length === 0 && <div className="rounded-2xl bg-moss p-6"><p className="text-xl font-semibold">Aún no hay ideas para {viewingName}</p></div>}
      {owned.length > 0 && <section><h3 className="mb-3 text-xl font-bold">Mis ideas</h3><div className="wishlist-grid grid gap-4">{owned.map(idea => <article key={idea.id} className="item-card rounded-2xl bg-moss"><IdeaCard idea={idea} onEdit={() => onEdit(idea)} onDelete={() => onDelete(idea)} meId={meId} onClaim={() => onClaim(idea)} onCancelClaim={() => onCancelClaim(idea)} onBuy={() => onBuy(idea)} /></article>)}</div></section>}
      {shared.length > 0 && <section><h3 className="mb-3 text-xl font-bold">Compartidas conmigo</h3><div className="wishlist-grid grid gap-4">{shared.map(idea => <article key={idea.id} className="item-card rounded-2xl bg-moss"><IdeaCard idea={idea} readOnly onEdit={() => {}} onDelete={() => {}} meId={meId} onClaim={() => onClaim(idea)} onCancelClaim={() => onCancelClaim(idea)} onBuy={() => onBuy(idea)} /></article>)}</div></section>}
    </div>;
  }
  const grouped = Object.entries(ideas.reduce<Record<string, GiftIdea[]>>((groups, idea) => { (groups[idea.recipientName] ??= []).push(idea); return groups; }, {}));
  return <div className="space-y-6">
    {ideas.length === 0 && sharedIdeas.length === 0 && <div className="rounded-2xl bg-moss p-6"><p className="text-xl font-semibold">Aún no tienes ideas</p><p className="mt-1 opacity-70">Guarda aquí regalos que se te ocurran.</p></div>}
    {grouped.map(([recipient, entries]) => <section key={recipient}><h3 className="mb-3 text-xl font-bold">{recipient}{entries.every(idea => !idea.recipientProfileId) && <span className="ml-2 text-sm font-normal opacity-70">(perfil eliminado)</span>}</h3><div className="wishlist-grid grid gap-4">{entries.map(idea => <article key={idea.id} className="item-card rounded-2xl bg-moss"><IdeaCard idea={idea} onEdit={() => onEdit(idea)} onDelete={() => onDelete(idea)} meId={meId} onClaim={() => onClaim(idea)} onCancelClaim={() => onCancelClaim(idea)} onBuy={() => onBuy(idea)} /></article>)}</div></section>)}
    {sharedIdeas.length > 0 && <section><h3 className="mb-3 text-xl font-bold">Compartidas conmigo</h3><div className="wishlist-grid grid gap-4">{sharedIdeas.map(idea => <article key={idea.id} className="item-card rounded-2xl bg-moss"><IdeaCard idea={idea} readOnly onEdit={() => {}} onDelete={() => {}} meId={meId} onClaim={() => onClaim(idea)} onCancelClaim={() => onCancelClaim(idea)} onBuy={() => onBuy(idea)} /></article>)}</div></section>}
  </div>;
}

function IdeaCard({ idea, onEdit, onDelete, readOnly = false, meId, onClaim, onCancelClaim, onBuy }: { idea: GiftIdea; onEdit: () => void; onDelete: () => void; readOnly?: boolean; meId: number; onClaim: () => void; onCancelClaim: () => void; onBuy: () => void }) {
  const myReservation = idea.reservedBy?.id === meId;
  return <div className="item-card-content p-5">
    {idea.imagePath && <div className="-mx-5 -mt-5 mb-4"><img src={appAssetUrl(idea.imagePath)} alt="" className="h-48 w-full bg-white object-contain p-3" loading="lazy" /></div>}
    <div className="flex items-start justify-between gap-3"><div>{(readOnly || idea.sharedBy) && <p className="mb-1 text-sm font-semibold opacity-70">Para {idea.recipientName}</p>}<h3 className="text-xl font-bold">{idea.title}</h3>{idea.labels.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{idea.labels.map(label => <span key={label.name} className={`rounded-full px-3 py-1 text-sm font-medium ${labelClass(label.color)}`}>{label.name}</span>)}</div>}</div></div>
    {idea.price != null && <p className="mt-3 text-lg font-semibold">{new Intl.NumberFormat('es', { style: 'currency', currency: idea.currency || 'EUR' }).format(idea.price)}</p>}
    {idea.notes && <p className="mt-3 whitespace-pre-wrap">{idea.notes}</p>}{idea.url && <a className="mt-3 inline-block font-semibold underline decoration-ribbon underline-offset-4" href={idea.url} target="_blank" rel="noreferrer">Ver enlace ↗</a>}
    {idea.sharedBy && <p className="mt-3 text-sm opacity-70">Compartida por {idea.sharedBy.avatar} {idea.sharedBy.name}</p>}
    {idea.ownerDeleted && <p className="mt-3 rounded-xl bg-paper/70 p-3 text-sm opacity-80">Idea eliminada por {idea.deletedByOwnerName || 'su autor'}.</p>}
    {idea.boughtAt ? <div role="status" className="reservation-row mt-4 rounded-xl bg-paper/70 p-3 font-semibold">{idea.boughtBy?.avatar ?? '🎁'} Comprado por {idea.boughtBy?.name ?? 'otra persona'}</div> : <div className="reservation-row mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-paper/70 p-3">{idea.reservedBy ? <p className="font-semibold">{idea.reservedBy.avatar} Reservado por {idea.reservedBy.name}</p> : <p className="opacity-70">¿Quieres comprarlo?</p>}{idea.reservedBy ? myReservation ? <div className="flex flex-wrap gap-2"><button className={`${btn} bg-moss`} onClick={onCancelClaim}>Quitar mi reserva</button><button className={`${btn} bg-ribbon text-white`} onClick={onBuy}>Comprado</button></div> : null : <button className={primary} onClick={onClaim}>¡Me lo pido!</button>}</div>}
    {!readOnly && <div className="mt-4 flex gap-2"><button className={`${btn} bg-paper`} onClick={onEdit}>Editar</button><button className={`${btn} text-ribbon`} onClick={onDelete}>Borrar</button></div>}
  </div>;
}

type AutocompleteOption = { value: string; label: string; avatar?: string; color?: string; detail?: string; isNew?: boolean };
function AutocompleteMultiSelect({ value, options, onChange, title, inputLabel, listLabel, inputId, placeholder, emptyText, helpText, maxLength, showWhenEmpty, createOption, normalize = text => text, normalizeInput = text => text, removeLabel, separatorKey = ',', defaultChoice }: {
  value: string[]; options: AutocompleteOption[]; onChange: (values: string[]) => void; title: string; inputLabel: string; listLabel: string; inputId: string;
  placeholder: string; emptyText: string; helpText: string; maxLength: number; showWhenEmpty: (option: AutocompleteOption) => boolean;
  createOption?: (query: string) => AutocompleteOption | null; normalize?: (text: string) => string; normalizeInput?: (text: string) => string; removeLabel: (option: AutocompleteOption) => string; separatorKey?: string | null;
  defaultChoice?: (matches: AutocompleteOption[], created: AutocompleteOption | null) => AutocompleteOption | undefined;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const normalizedQuery = normalize(query.trim());
  const selectedValues = new Set(value);
  const selected = value.map(selectedValue => options.find(option => option.value === selectedValue)).filter((option): option is AutocompleteOption => !!option);
  const matches = options.filter(option => !selectedValues.has(option.value)
    && (normalizedQuery ? option.label.toLocaleLowerCase('es').includes(normalizedQuery.toLocaleLowerCase('es')) : showWhenEmpty(option)));
  const exactMatch = options.some(option => option.label.toLocaleLowerCase('es') === normalizedQuery.toLocaleLowerCase('es'));
  const create = normalizedQuery && !exactMatch && !selectedValues.has(normalizedQuery) ? createOption?.(normalizedQuery) ?? null : null;
  const choices = [...matches, ...(create ? [create] : [])];
  const add = (option: AutocompleteOption) => {
    if (!selectedValues.has(option.value)) onChange([...value, option.value]);
    setQuery(''); setActiveIndex(-1); setOpen(true);
  };
  return <div className="space-y-1">
    <span className="font-semibold">{title}</span>
    <div className="relative" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
      <div className="flex min-h-12 flex-wrap items-center gap-2 rounded-xl border border-ink/20 bg-white px-3 py-2 focus-within:outline-2 focus-within:outline-ribbon">
        {selected.map(option => <span key={option.value} className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium ${option.color ? labelClass(option.color) : 'bg-moss'}`}>
          {option.avatar && `${option.avatar} `}{option.label}<button type="button" className="rounded-full px-1 text-xs leading-none opacity-70 hover:bg-black/10 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current" aria-label={removeLabel(option)} onClick={() => onChange(value.filter(selectedValue => selectedValue !== option.value))}>×</button>
        </span>)}
        <input className="min-w-28 flex-1 border-0 bg-transparent px-1 py-1 text-base outline-none" value={query} maxLength={maxLength}
          placeholder={value.length ? '' : placeholder} role="combobox" aria-label={inputLabel} aria-autocomplete="list"
          aria-expanded={open} aria-controls={inputId} onFocus={() => setOpen(true)}
          onChange={event => { setQuery(normalizeInput(event.target.value)); setOpen(true); setActiveIndex(-1); }}
          onKeyDown={event => {
            if (event.key === 'Backspace' && !query && value.length) { event.preventDefault(); onChange(value.slice(0, -1)); }
            else if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActiveIndex(index => Math.min(index + 1, choices.length - 1)); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActiveIndex(index => Math.max(index - 1, 0)); }
            else if (event.key === 'Enter' || separatorKey && event.key === separatorKey) { event.preventDefault(); if (choices.length) add((open ? choices[activeIndex] : undefined) ?? defaultChoice?.(matches, create) ?? choices[0]); }
            else if (event.key === 'Escape') setOpen(false);
          }} />
        <button type="button" className="px-2 text-ink/70" aria-label={`Mostrar ${listLabel.toLocaleLowerCase('es')}`} aria-expanded={open} onClick={() => setOpen(show => !show)}>▾</button>
      </div>
      {open && <ul id={inputId} role="listbox" aria-label={listLabel} className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-ink/15 bg-white p-2 shadow-lg">
        {choices.length ? choices.map((option, index) => <li key={option.value}><button type="button" role="option" aria-selected={index === activeIndex} onMouseDown={event => event.preventDefault()} onClick={() => add(option)} className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:bg-moss ${index === activeIndex ? 'bg-moss/70' : ''}`}>
          <span>{option.avatar && `${option.avatar} `}{option.color && <span className={`mr-2 rounded-md px-2 py-1 text-sm ${labelClass(option.color)}`}>{option.label}</span>}{!option.color && option.label}</span>{(option.detail || option.isNew) && <span className="text-xs opacity-70">{option.detail || 'Crear etiqueta'}</span>}
        </button></li>) : <li className="px-3 py-2 text-sm opacity-60">{emptyText}</li>}
      </ul>}
    </div>
    <span className="block text-sm opacity-70">{helpText}</span>
  </div>;
}

function LabelPicker({ value, options, onChange }: { value: string[]; options: Label[]; onChange: (labels: string[]) => void }) {
  const usedColors = new Set(options.map(label => label.color));
  const available = [...options.map(label => ({ value: label.name, label: label.name, color: label.color }))];
  for (const name of value) if (!available.some(option => option.value === name)) {
    const color = allocateLabelColor(name, usedColors); usedColors.add(color);
    available.push({ value: name, label: name, color });
  }
  return <AutocompleteMultiSelect value={value} options={available} onChange={next => onChange(next.map(name => name.toLowerCase()))}
    title="Etiquetas" inputLabel="Añadir etiquetas" listLabel="Etiquetas sugeridas" inputId="item-label-options"
    placeholder="Escribe o elige etiquetas" emptyText="No hay más sugerencias" helpText="Escribe y pulsa Enter para añadir; puedes elegir varias."
    maxLength={60} showWhenEmpty={() => true} normalize={text => text.toLowerCase()} normalizeInput={text => text.toLowerCase()}
    createOption={query => {
      if (!query || available.some(option => option.value === query)) return null;
      return { value: query, label: query, color: allocateLabelColor(query, usedColors), isNew: true };
    }} removeLabel={option => `Quitar etiqueta ${option.label}`} defaultChoice={(matches, created) => created ?? matches[0]} />;
}

function SharePicker({ options, value, onChange, recipientId }: { options: ShareProfile[]; value: number[]; onChange: (profileIds: number[]) => void; recipientId: number }) {
  const eligible = options.filter(profile => profile.id !== recipientId);
  const choices = eligible.map(profile => ({ value: String(profile.id), label: profile.name, avatar: profile.avatar, detail: profile.isFamily ? undefined : 'Fuera de tu familia' }));
  return <AutocompleteMultiSelect value={value.map(String)} options={choices} onChange={next => onChange(next.map(Number))}
    title="Compartir con" inputLabel="Buscar personas para compartir" listLabel="Perfiles para compartir" inputId="share-profile-options"
    placeholder="Escribe un nombre" emptyText="No se encontraron perfiles" helpText="Puedes compartir con varias personas. Si alguien está fuera de tu familia, te pediremos confirmación."
    maxLength={30} showWhenEmpty={option => !!eligible.find(profile => String(profile.id) === option.value)?.isFamily}
    normalize={text => text.toLocaleLowerCase('es')} separatorKey={null} removeLabel={option => `Quitar a ${option.label}`} />;
}

function ItemEditor({ item, onClose, onSaved, ideaRecipientId, ideaRecipientName, onIdeaBack, ideaSharingLocked = false, ideaSharedWith = [] }: { item: Item | null; onClose: () => void; onSaved: () => void; ideaRecipientId?: number; ideaRecipientName?: string; onIdeaBack?: () => void; ideaSharingLocked?: boolean; ideaSharedWith?: ShareProfile[] }) {
  const [draft, setDraft] = useState<ItemDraft>(() => item ? {
    title: item.title, url: item.url ?? '', imagePath: item.imagePath ?? '', price: item.price == null ? '' : String(item.price),
    currency: item.currency || 'EUR', rating: item.rating, notes: item.notes ?? '', labels: item.labels.map(label => label.name),
  } : blankDraft());
  const [scraping, setScraping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [importingImage, setImportingImage] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imagePaneOpen, setImagePaneOpen] = useState(false);
  const [imageDragOver, setImageDragOver] = useState(false);
  const [error, setError] = useState('');
  const [scrapeNotice, setScrapeNotice] = useState('');
  const [labels, setLabels] = useState<Label[]>([]);
  const [shareOptions, setShareOptions] = useState<ShareProfile[]>([]);
  const [sharedWithProfileIds, setSharedWithProfileIds] = useState<number[]>(ideaSharedWith.map(profile => profile.id));
  useEffect(() => { api<Label[]>('/labels').then(setLabels).catch(() => {}); }, []);
  useEffect(() => { if (ideaRecipientId !== undefined) api<ShareProfile[]>('/profiles/share-options').then(setShareOptions).catch(() => {}); }, [ideaRecipientId]);
  const set = (key: keyof ItemDraft, value: string | number) => setDraft(d => ({ ...d, [key]: value }));
  const scrape = async () => {
    setError(''); setScrapeNotice(''); setScraping(true);
    try {
      const meta = await api<Partial<ItemDraft> & { imagePath?: string | null; price?: number | null; scrapeWarning?: string | null }>('/scrape', { url: draft.url });
      setDraft(d => ({ ...d, title: meta.title || d.title, url: meta.url || d.url, imagePath: meta.imagePath || d.imagePath, price: meta.price == null ? d.price : String(meta.price), currency: meta.currency || d.currency }));
      setScrapeNotice(meta.scrapeWarning || '');
    } catch (e) { setError(errorText(e)); }
    finally { setScraping(false); }
  };
  const importImage = async () => {
    setError(''); setImportingImage(true);
    try {
      const result = await api<{ imagePath: string }>('/images/import', { url: imageUrl });
      set('imagePath', result.imagePath);
      setImageUrl('');
      setImagePaneOpen(false);
      setScrapeNotice('Miniatura importada.');
    } catch (e) { setError(errorText(e)); }
    finally { setImportingImage(false); }
  };
  const uploadImage = async (file: File) => {
    setError('');
    if (!file.type.startsWith('image/')) { setError('Selecciona un archivo de imagen.'); return; }
    setUploadingImage(true);
    try {
      const preparedFile = await fitImageForUpload(file);
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('No pudimos leer la imagen'));
        reader.onerror = () => reject(new Error('No pudimos leer la imagen'));
        reader.readAsDataURL(preparedFile);
      });
      const result = await api<{ imagePath: string }>('/images/upload', { type: preparedFile.type, data: dataUrl.split(',')[1] });
      set('imagePath', result.imagePath);
      setImagePaneOpen(false);
      setScrapeNotice('Miniatura importada.');
    } catch (e) { setError(errorText(e)); }
    finally { setUploadingImage(false); }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    const payload = { ...draft, price: draft.price.trim() === '' ? null : draft.price, imagePath: draft.imagePath || null, url: draft.url || null, notes: draft.notes || null,
      ...(ideaRecipientId !== undefined ? { sharedWithProfileIds } : {}) };
    try {
      if (ideaRecipientId !== undefined) {
        const currentShareOptions = await api<ShareProfile[]>('/profiles/share-options');
        setShareOptions(currentShareOptions);
        const externalNames = currentShareOptions.filter(profile => sharedWithProfileIds.includes(profile.id) && !profile.isFamily).map(profile => profile.name);
        if (externalNames.length && !window.confirm(`Compartir esta idea con ${externalNames.join(', ')} permitirá que ${externalNames.length === 1 ? 'esta persona la vea' : 'estas personas la vean'}, aunque ${externalNames.length === 1 ? 'no forme' : 'no formen'} parte de tu familia. ¿Continuar?`)) return;
        if (item) await api(`/ideas/${item.id}`, payload, 'PUT'); else await api(`/profiles/${ideaRecipientId}/ideas`, payload);
      } else if (item) await api(`/items/${item.id}`, payload, 'PUT'); else await api('/items', payload);
      onSaved();
    }
    catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  return <div className="fixed inset-0 z-10 overflow-y-auto bg-ink/50 p-4" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="editor-title" className="modal-panel mx-auto my-5 max-w-xl rounded-2xl bg-paper p-5 shadow-xl sm:p-7">
      <div className="mb-5 flex items-center justify-between gap-3"><div><h2 id="editor-title" className="text-2xl font-bold">{imagePaneOpen ? 'Añadir imagen' : ideaRecipientId !== undefined ? item ? 'Editar idea' : 'Añadir una idea' : item ? 'Editar deseo' : 'Añadir un deseo'}</h2>{ideaRecipientId !== undefined && <p className="mt-1 text-sm opacity-70">{onIdeaBack ? 'Paso 2 de 2 · ' : ''}Para {ideaRecipientName ?? 'la persona elegida'}</p>}</div><button className={`${btn} bg-moss`} onClick={onClose} aria-label="Cerrar">×</button></div>
      {imagePaneOpen ? <div className="space-y-4">
        <div onDragOver={e => { e.preventDefault(); setImageDragOver(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setImageDragOver(false); }} onDrop={e => { e.preventDefault(); setImageDragOver(false); const file = Array.from(e.dataTransfer.files).find(candidate => candidate.type.startsWith('image/')); if (file) void uploadImage(file); }} className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors sm:p-8 ${imageDragOver ? 'border-ribbon bg-ribbon/10' : 'border-ink/30 bg-white/40'}`}>
          <p className="mb-4 text-lg font-semibold">Arrastra aquí la foto</p>
          <label className={`${btn} inline-flex cursor-pointer items-center bg-moss`}>
            {uploadingImage ? 'Subiendo…' : 'Seleccionar foto'}
            <input className="sr-only" type="file" accept="image/*" disabled={uploadingImage} onChange={e => { const file = e.currentTarget.files?.[0]; if (file) void uploadImage(file); e.currentTarget.value = ''; }} />
          </label>
          <p className="mt-3 text-sm opacity-70">En el móvil puedes elegir una foto o tomarla con la cámara. Las imágenes grandes se reducen automáticamente.</p>
        </div>
        <label className="block space-y-1"><span className="font-semibold">Pega una URL o una imagen</span><textarea className={input} rows={3} placeholder="Pega aquí el enlace de la imagen o usa Ctrl/Cmd+V para pegarla" value={imageUrl} onChange={e => setImageUrl(e.target.value)} onPaste={e => { const file = Array.from(e.clipboardData.files).find(candidate => candidate.type.startsWith('image/')) ?? Array.from(e.clipboardData.items).find(item => item.type.startsWith('image/'))?.getAsFile(); if (file) { e.preventDefault(); void uploadImage(file); } }} />
          <span className="block text-sm opacity-70">Pega el enlace directo de una imagen o una imagen copiada.</span></label>
        <div className="flex flex-wrap gap-3"><button type="button" className={`${btn} bg-moss`} disabled={!imageUrl.trim() || importingImage || uploadingImage} onClick={importImage}>{importingImage ? 'Importando…' : 'Importar desde URL'}</button><button type="button" className={`${btn} bg-paper`} onClick={() => { setImagePaneOpen(false); setImageUrl(''); }}>Volver al deseo</button></div>
        {error && <p role="alert" className="rounded-xl bg-ribbon/10 p-3 text-ribbon">{error}</p>}
      </div> : <>
      {!item && <div className="editor-url-row mb-4 flex gap-2"><input className={input} type="url" placeholder="Pega el enlace del producto" value={draft.url} onChange={e => set('url', e.target.value)} /><button type="button" className={`${btn} bg-ink text-white`} disabled={!draft.url || scraping} onClick={scrape}>{scraping ? 'Buscando…' : 'Buscar'}</button></div>}
      {scrapeNotice && <p role="status" className="mb-4 rounded-xl border border-amber-700/20 bg-amber-100 p-3 text-sm text-amber-950">{scrapeNotice}</p>}
      {draft.imagePath && <img src={appAssetUrl(draft.imagePath)} alt="Vista previa del producto" className="mb-3 h-40 w-full rounded-xl bg-white object-contain p-2" />}
      <button type="button" className={`${btn} mb-4 bg-moss`} onClick={() => { setError(''); setImagePaneOpen(true); }}>{draft.imagePath ? 'Cambiar imagen' : 'Añadir imagen'}</button>
      <form onSubmit={save} className="space-y-3">
        <label className="block space-y-1"><span className="font-semibold">Nombre del regalo</span><input className={input} placeholder="Escribe el nombre o usa Buscar con un enlace" value={draft.title} onChange={e => set('title', e.target.value)} maxLength={200} /><span className="block text-sm opacity-70">Es obligatorio. Puedes escribirlo, obtenerlo con «Buscar» o usar un nombre descriptivo del enlace.</span></label>
        {item && <div className="editor-url-row flex items-end gap-2"><label className="block min-w-0 flex-1 space-y-1"><span className="font-semibold">Enlace</span><input className={input} type="url" value={draft.url} onChange={e => set('url', e.target.value)} /></label><button type="button" className={`${btn} bg-ink text-white`} disabled={!draft.url || scraping} onClick={scrape}>{scraping ? 'Buscando…' : 'Actualizar datos'}</button></div>}
        <label className="block space-y-1"><span className="font-semibold">Precio</span><input className={input} inputMode="decimal" type="text" value={draft.price} onChange={e => set('price', e.target.value)} /><span className="block text-sm opacity-70">En euros por defecto; al pegar un enlace intentaremos detectar la moneda.</span></label>
        <LabelPicker value={draft.labels} options={labels} onChange={next => setDraft(draftState => ({ ...draftState, labels: next }))} />
        {ideaRecipientId !== undefined && (ideaSharingLocked ? <div className="rounded-xl bg-moss p-3"><p className="font-semibold">Compartir con</p><p className="mt-1 text-sm opacity-70">La idea está comprada y no se puede retirar el acceso.</p><p className="mt-2">{ideaSharedWith.length ? ideaSharedWith.map(profile => `${profile.avatar} ${profile.name}`).join(', ') : 'Nadie más tiene acceso.'}</p></div> : <SharePicker options={shareOptions} value={sharedWithProfileIds} onChange={setSharedWithProfileIds} recipientId={ideaRecipientId} />)}
        {ideaRecipientId === undefined && <fieldset><legend className="mb-1 font-semibold">¿Cuánto lo quieres?</legend><div className="flex gap-1" role="radiogroup" aria-label="Valoración">{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="radio" aria-checked={draft.rating === n} aria-label={`${n} de 5`} onClick={() => set('rating', n)} className={`rounded px-2 py-1 text-2xl ${n <= draft.rating ? 'text-ribbon' : 'opacity-30'}`}>★</button>)}</div></fieldset>}
        <label className="block space-y-1"><span className="font-semibold">Notas</span><textarea className={input} rows={3} value={draft.notes} onChange={e => set('notes', e.target.value)} maxLength={2000} /></label>
        {error && <p role="alert" className="rounded-xl bg-ribbon/10 p-3 text-ribbon">{error}</p>}
        <div className="flex flex-wrap gap-3 pt-2">{onIdeaBack && <button type="button" className={`${btn} bg-moss`} onClick={onIdeaBack}>← Cambiar destinatario</button>}<button type="button" className={`${btn} bg-moss`} onClick={onClose}>Cancelar</button><button type="submit" className={`${primary} flex-1`} disabled={saving || (!draft.title.trim() && !draft.url.trim())}>{saving ? 'Guardando…' : ideaRecipientId !== undefined ? 'Guardar idea' : 'Guardar deseo'}</button></div>
      </form>
      </>}
    </section>
  </div>;
}

function errorText(error: unknown) { return error instanceof Error ? error.message : 'Algo ha fallado'; }

function IdeaRecipientStep({ profiles, onChoose, onClose }: { profiles: Profile[]; onChoose: (profile: Profile) => void; onClose: () => void }) {
  return <div className="fixed inset-0 z-10 overflow-y-auto bg-ink/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="idea-recipient-title" className="modal-panel mx-auto my-5 max-w-xl rounded-2xl bg-paper p-5 shadow-xl sm:p-7">
      <div className="mb-5 flex items-center justify-between gap-3"><div><h2 id="idea-recipient-title" className="text-2xl font-bold">Añadir una idea</h2><p className="mt-1 text-sm opacity-70">Paso 1 de 2 · Elige para quién es el regalo</p></div><button className={`${btn} bg-moss`} onClick={onClose} aria-label="Cerrar">×</button></div>
      {profiles.length ? <div className="grid grid-cols-2 gap-3">{profiles.map(profile => <button key={profile.id} type="button" className="flex items-center gap-3 rounded-xl bg-moss p-4 text-left font-semibold" onClick={() => onChoose(profile)}><span className="text-3xl">{profile.avatar}</span>{profile.name}</button>)}</div> : <p className="rounded-xl bg-moss p-4">No hay otros perfiles de tu familia para elegir.</p>}
      <div className="mt-5 flex justify-end"><button type="button" className={`${btn} bg-paper`} onClick={onClose}>Cancelar</button></div>
    </section>
  </div>;
}

function IdeaEditor({ idea, recipientId, recipientName, onClose, onSaved, onBack }: { idea: GiftIdea | null; recipientId: number; recipientName: string; onClose: () => void; onSaved: () => void; onBack?: () => void }) {
  const item: Item | null = idea ? {
    id: idea.id, profileId: 0, title: idea.title, url: idea.url, imagePath: idea.imagePath,
    price: idea.price, currency: idea.currency, rating: 3, notes: idea.notes,
    category: null, labels: idea.labels, alternatives: [], reservedBy: null,
  } : null;
  return <ItemEditor item={item} ideaRecipientId={recipientId} ideaRecipientName={recipientName} onIdeaBack={onBack} ideaSharingLocked={!!idea?.boughtAt} ideaSharedWith={idea?.sharedWith} onClose={onClose} onSaved={onSaved} />;
}
