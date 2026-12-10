import { compareVersions } from '../version.ts';

/** Versions des plugins annoncées en ligne. Module sans dépendance serveur : l'interface l'utilise aussi dans le navigateur. */

export interface PluginVersion {
  slug: string;
  local: string;
  production: string;
}

export interface WpVersionsReport {
  /** Plugins interrogés. */
  checked: number;
  /** Ceux dont le readme.txt a pu être lu, avec un Stable tag exploitable. */
  plugins: PluginVersion[];
}

/** Plugins dont la version annoncée en ligne diffère de la copie locale. */
export function versionGaps(report: WpVersionsReport): PluginVersion[] {
  return report.plugins.filter((p) => compareVersions(p.local, p.production) !== 0);
}
