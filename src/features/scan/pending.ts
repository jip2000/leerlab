/**
 * Foto's die op een andere pagina gekozen zijn (bijv. bij Importeren) en nu naar
 * Foto scannen gaan. Alleen in het geheugen; na één keer ophalen is het leeg.
 */
let pending: File[] = [];

export function setPendingPhotos(files: File[]): void {
  pending = files.filter((f) => f.size > 0);
}

export function takePendingPhotos(): File[] {
  const out = pending;
  pending = [];
  return out;
}
