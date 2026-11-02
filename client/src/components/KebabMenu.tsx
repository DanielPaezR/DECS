import { MoreVertical } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

export interface KebabMenuItem {
  key: string;
  label: string;
  /** Accion al elegirla (si no es un enlace). */
  onSelect?: () => void;
  /** Si se pasa, la opcion es un enlace a esa ruta. */
  to?: string;
  /** Opcion destructiva (ej. Eliminar): se muestra en rojo y separada. */
  danger?: boolean;
}

interface KebabMenuProps {
  items: KebabMenuItem[];
  /** Texto para lectores de pantalla del boton de los tres puntitos. */
  label: string;
  className?: string;
}

/** Menu de "tres puntitos": esconde acciones como Editar o Eliminar para que no
 * se toquen sin querer. Se cierra al elegir una opcion, al tocar fuera o con Esc. */
export function KebabMenu({ items, label, className }: KebabMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    function handlePointerDown(event: MouseEvent | TouchEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div className={`kebab${className ? ` ${className}` : ""}`} ref={rootRef}>
      <button
        type="button"
        className="kebab__button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
      >
        <MoreVertical size={18} aria-hidden="true" />
      </button>
      {isOpen && (
        <ul className="kebab__menu" role="menu">
          {items.map((item) => (
            <li key={item.key} role="none">
              {item.to ? (
                <Link to={item.to} role="menuitem" className="kebab__item" onClick={() => setIsOpen(false)}>
                  {item.label}
                </Link>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  className={`kebab__item${item.danger ? " kebab__item--danger" : ""}`}
                  onClick={() => {
                    setIsOpen(false);
                    item.onSelect?.();
                  }}
                >
                  {item.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
