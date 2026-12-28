/** Mantiene la pantalla prendida mientras se sube algo (donde el navegador lo
 * permite: Chrome/Android y Safari 16.4+). Si no se puede, no pasa nada. */
export async function requestScreenWakeLock(): Promise<{ release: () => Promise<void> } | null> {
  try {
    const wakeLock = (navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    }).wakeLock;
    return wakeLock ? await wakeLock.request("screen") : null;
  } catch {
    return null;
  }
}
