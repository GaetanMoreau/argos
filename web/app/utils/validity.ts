type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const isField = (el: unknown): el is Field =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;

/** Message à afficher si le champ est vide ou ne contient que des espaces, sinon null. */
export const blankMessage = (value: string, message: string) => (value.trim() ? null : message);

/**
 * Validation à la soumission d'un formulaire marqué novalidate : le bouton d'envoi n'est jamais désactivé
 * pour bloquer la saisie, c'est ici qu'on refuse. Efface les refus précédents, pose les messages propres à
 * la page (`checks` : champ et message, ou null s'il est valable), puis laisse le navigateur signaler le
 * premier champ invalide (bulle native, focus) en tenant compte aussi de required, type, etc.
 * aria-invalid suit l'état de chaque champ. Renvoie true si le formulaire peut partir.
 */
export function checkForm(form: HTMLFormElement | null | undefined, checks: [Field | null | undefined, string | null][] = []) {
  if (!form) return false;
  const fields = [...form.elements].filter(isField);
  for (const field of fields) field.setCustomValidity('');
  for (const [field, message] of checks) if (field && message) field.setCustomValidity(message);
  for (const field of fields) {
    if (field.validity.valid) field.removeAttribute('aria-invalid');
    else field.setAttribute('aria-invalid', 'true');
  }
  return form.reportValidity();
}

/** À poser en @input sur le formulaire : dès que l'utilisateur corrige un champ, son refus s'efface. */
export function clearFieldError(event: Event) {
  const field = event.target;
  if (!isField(field) || !field.hasAttribute('aria-invalid')) return;
  field.setCustomValidity('');
  if (field.validity.valid) field.removeAttribute('aria-invalid');
}
