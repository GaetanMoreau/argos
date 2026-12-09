/** Remet une faille ignorée dans les failles ouvertes ; un échec s'affiche dans la notification de l'interface. */
export function useReactivate(onDone: () => void) {
  const reactivating = ref(false);
  const { message } = useScan();

  async function reactivate(id: number) {
    reactivating.value = true;
    try {
      await $fetch(`/api/findings/${id}`, { method: 'PATCH', body: { status: 'open' } });
      onDone();
    } catch (err: any) {
      message.value = err?.data?.statusMessage ?? 'Impossible de réactiver la faille';
    } finally {
      reactivating.value = false;
    }
  }

  return { reactivating, reactivate };
}
