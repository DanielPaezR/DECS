import { useEffect } from "react";

// Lo que se abre al tocar un boton dentro de la pagina (formularios y
// paneles). Las ventanas (.modal-overlay) ya quedan encima de todo.
const PANEL_SELECTOR = "form.inline-form, .salary-panel, .material-usage-panel, .evidence-list, .work-log-edit";

/**
 * Si al tocar un boton se abre un formulario o panel que queda fuera de la
 * pantalla (arriba o mas abajo, despues de una lista o un calendario), se
 * desliza la pantalla hasta el. Asi nunca parece que el boton "no hizo nada".
 */
export function useRevealOpenedPanels() {
  useEffect(() => {
    let timer: number | undefined;
    let current: MutationObserver | undefined;

    function reveal(started: number, observer: MutationObserver, added: Element[]) {
      observer.disconnect();
      if (Date.now() - started > 1500) {
        return;
      }
      const panel = added
        .flatMap((node) => (node.matches(PANEL_SELECTOR) ? [node] : [...node.querySelectorAll(PANEL_SELECTOR)]))
        .find((node) => node.isConnected && !node.closest(".modal-overlay"));
      if (!panel) {
        return;
      }
      const rect = panel.getBoundingClientRect();
      const visibleEnough = rect.top >= 56 && rect.top <= window.innerHeight - 160;
      if (!visibleEnough) {
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }

    function handleClick(event: MouseEvent) {
      const button = (event.target as Element | null)?.closest("button");
      if (!button || button.type === "submit" || button.closest(".modal-overlay, nav, .drawer")) {
        return;
      }
      const added: Element[] = [];
      const started = Date.now();
      const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          mutation.addedNodes.forEach((node) => {
            if (node instanceof Element) {
              added.push(node);
            }
          });
        }
      });
      current?.disconnect();
      window.clearTimeout(timer);
      current = observer;
      observer.observe(document.body, { childList: true, subtree: true });
      // Despues del render (y de los datos que el panel carga al abrirse).
      timer = window.setTimeout(() => reveal(started, observer, added), 250);
    }

    // En captura: React actualiza la pantalla dentro de su propio manejador
    // del click, asi que hay que empezar a observar antes.
    document.addEventListener("click", handleClick, true);
    return () => {
      document.removeEventListener("click", handleClick, true);
      window.clearTimeout(timer);
      current?.disconnect();
    };
  }, []);
}
