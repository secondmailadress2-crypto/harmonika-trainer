/**
 * Taktgeber im Worker.
 *
 * Im Hauptfaden drosselt der Browser setInterval auf etwa eine Sekunde,
 * sobald der Reiter im Hintergrund liegt. Der Lookahead von 100 ms reicht
 * dann nicht mehr, die Noten kommen zu spaet und werden auf einmal
 * angestossen. Im Worker laeuft der Takt weiter.
 */
let takt: ReturnType<typeof setInterval> | null = null;

self.onmessage = (ev: MessageEvent) => {
  const daten = ev.data as { befehl: 'start' | 'stop'; ms?: number };
  if (daten.befehl === 'start') {
    if (takt !== null) clearInterval(takt);
    takt = setInterval(() => self.postMessage('takt'), daten.ms ?? 25);
  } else if (daten.befehl === 'stop' && takt !== null) {
    clearInterval(takt);
    takt = null;
  }
};
