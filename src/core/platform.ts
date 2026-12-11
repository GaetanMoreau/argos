/**
 * Qui peut lire les données d'Argos (base, journaux, clé PageSpeed). Sous Windows, les droits 0600 et 0700 sont sans
 * effet : seul le dossier utilisateur (`C:\Users\…`) les protège des autres comptes.
 */
export function dataPrivacy(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? 'à l’abri des autres comptes si Argos est installé dans votre dossier utilisateur'
    : 'lisible par votre seul compte';
}
