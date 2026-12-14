const PARTICLES = new Set(["de", "del", "la", "las", "los", "y", "da", "van", "von"]);

/**
 * Nombre corto para listas y tarjetas: nombre + primer apellido.
 * "Jaime Rafael Chimbo Andagana de los Santos" -> "Jaime Chimbo";
 * "Supervisor de Prueba" -> "Supervisor de Prueba"; "Ana Perez" -> "Ana Perez".
 * Las particulas (de, del, la...) van pegadas a la palabra que sigue.
 * El nombre completo queda en el perfil (y en el title).
 */
export function shortPersonName(name: string): string {
  const parts: string[] = [];
  let pending = "";
  for (const word of name.trim().split(/\s+/)) {
    if (PARTICLES.has(word.toLowerCase())) {
      pending = pending ? `${pending} ${word}` : word;
      continue;
    }
    parts.push(pending ? `${pending} ${word}` : word);
    pending = "";
  }
  if (pending) {
    parts.push(pending);
  }
  if (parts.length <= 2) {
    return parts.join(" ");
  }
  if (parts.length === 3) {
    return `${parts[0]} ${parts[1]}`;
  }
  return `${parts[0]} ${parts[2]}`;
}
