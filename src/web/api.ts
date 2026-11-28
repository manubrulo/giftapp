export async function api<T>(url: string, body?: unknown, method?: 'GET' | 'POST' | 'PUT' | 'DELETE'): Promise<T> {
  const endpoint = new URL(`api${url}`, document.baseURI);
  const r = await fetch(endpoint, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined || method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? 'Algo ha fallado');
  return j;
}

export async function downloadApiFile(url: string, filename: string): Promise<void> {
  const endpoint = new URL(`api${url}`, document.baseURI);
  const response = await fetch(endpoint);
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error ?? 'Algo ha fallado');
  }
  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/** Resolve stored /images/... paths relative to the app mount point. */
export function appAssetUrl(path: string): string {
  return new URL(path.replace(/^\/+/, ''), document.baseURI).toString();
}
