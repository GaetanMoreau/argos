/** Onglet à focaliser après une touche : flèches gauche et droite en boucle, Début, Fin ; null pour une autre touche. */
export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (current < 0 || count === 0) return null;
  switch (key) {
    case 'ArrowRight':
      return (current + 1) % count;
    case 'ArrowLeft':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/**
 * À poser sur un role="tablist" dont seul l'onglet choisi a tabindex="0" (tabindex itinérant) :
 * les flèches, Début et Fin déplacent le focus d'un onglet à l'autre. La sélection se fait à
 * l'activation (clic, Entrée, Espace) et non au focus, parce qu'elle change l'URL.
 */
export function onTablistKeydown(event: KeyboardEvent) {
  const tabs = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]')];
  const next = nextTabIndex(event.key, tabs.indexOf(document.activeElement as HTMLElement), tabs.length);
  if (next === null) return;
  event.preventDefault();
  tabs[next]!.focus();
}

/**
 * Fait défiler la rangée d'onglets (et elle seule, pas la page) pour montrer l'onglet choisi :
 * à l'ouverture d'un lien vers un onglet lointain, ou quand la sélection change sans le focus.
 */
export function revealSelectedTab(list: HTMLElement | undefined) {
  const selected = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  if (!list || !selected) return;
  const box = list.getBoundingClientRect();
  const tab = selected.getBoundingClientRect();
  // 4px de marge, comme le retrait de .tabs : l'anneau de focus reste dans la zone visible.
  if (tab.left - 4 < box.left) list.scrollLeft -= box.left - tab.left + 4;
  else if (tab.right + 4 > box.right) list.scrollLeft += tab.right - box.right + 4;
}
