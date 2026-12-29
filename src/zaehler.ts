/**
 * Meldet eine Nutzung an GoatCounter (Skript in index.html), je Name einmal pro Seitenaufruf.
 * Ist das Skript blockiert oder offline, passiert nichts.
 */
const gemeldet = new Set<string>();

export function zaehle(name: string, titel: string) {
  if (gemeldet.has(name)) return;
  gemeldet.add(name);
  (window as any).goatcounter?.count?.({ path: name, title: titel, event: true });
}
