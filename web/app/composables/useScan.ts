/** Notification en bas de l'écran : texte, couleur de sa pastille, et page où voir le détail. */
export interface Notice {
  text: string;
  tone: 'ok' | 'warning' | 'critical';
  to?: string;
}

interface SiteResult {
  error: string | null;
  opened: number;
  fixAvailable: number;
  fixed: number;
}

/** « Scan terminé : 2 nouveautés, 1 faille corrigée », avec la page où les voir. */
function scanNotice(results: SiteResult[], siteId?: number): Notice {
  const sum = (key: 'opened' | 'fixAvailable' | 'fixed') => results.reduce((n, r) => n + r[key], 0);
  const errors = results.filter((r) => r.error).length;
  const [opened, fixes, fixed] = [sum('opened'), sum('fixAvailable'), sum('fixed')];
  if (siteId && errors) return { text: 'Le scan a échoué', tone: 'critical', to: `/sites/${siteId}` };
  const parts = [
    errors && plural(errors, 'site en erreur', 'sites en erreur'),
    opened && plural(opened, 'nouveauté', 'nouveautés'),
    fixed && plural(fixed, 'faille corrigée', 'failles corrigées'),
    fixes && `correctif disponible pour ${plural(fixes, 'faille', 'failles')}`,
  ].filter(Boolean);
  if (!parts.length) {
    return { text: `Scan terminé : rien de nouveau${results.length > 1 ? ` sur ${results.length} sites` : ''}`, tone: 'ok' };
  }
  // Un site en erreur n'a pas d'état connu : le Parc filtré les montre.
  const to = siteId ? `/sites/${siteId}` : errors ? '/?statut=inconnu' : opened || fixes ? '/failles' : undefined;
  return { text: `Scan terminé : ${parts.join(', ')}`, tone: errors ? 'critical' : opened ? 'warning' : 'ok', to };
}

export function useScan() {
  const running = useState('scan-running', () => false);
  /** Début d'un scan de tous les sites, pour suivre sa progression site par site ; `null` sinon. */
  const allStartedAt = useState<number | null>('scan-all-started', () => null);
  const message = useState<Notice | null>('scan-message', () => null);

  async function run(siteId?: number) {
    if (running.value) return;
    running.value = true;
    message.value = null;
    if (!siteId) allStartedAt.value = Date.now();
    try {
      message.value = scanNotice(await $fetch('/api/scan', { method: 'POST', body: { siteId } }), siteId);
      await refreshNuxtData();
    } catch (err: any) {
      message.value = { text: err?.data?.statusMessage ?? 'Le scan a échoué', tone: 'critical' };
    } finally {
      running.value = false;
      allStartedAt.value = null;
    }
  }

  return { running, allStartedAt, message, run };
}
