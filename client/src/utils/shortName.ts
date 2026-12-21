/** "Jaime Rafael Chimbo Andagana..." -> "Jaime Rafael": cabe en una linea del celular. */
export function shortName(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).join(" ");
}
