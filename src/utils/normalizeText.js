// Text as typed without accents, apostrophes, punctuation or capitals. Typed answers and
// Dictionary search compare in this form.
export function normalizeText(str) {
  return String(str || '')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/[’‘`´]/g, "'")
    .replace(/…/g, ' ')
    .normalize('NFKD')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
