/** Se puede grabar el video dentro de la app (MediaRecorder + camara). */
export function canRecordInApp(): boolean {
  return typeof window !== "undefined" && "MediaRecorder" in window && Boolean(navigator.mediaDevices?.getUserMedia);
}
