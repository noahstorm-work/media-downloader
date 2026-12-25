/** Stable id for a field's hint so controls can point at it with aria-describedby. */
export function hintId(fieldId: string) {
  return `${fieldId}-hint`;
}
