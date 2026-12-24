// Finds a person or the writer in a line of prose.
export const PRONOUN = `\\b(he|him|his|she|hers?|we|our|ours|my|mine|me|myself|himself|herself|ourselves)\\b|\\bI\\b(?![/'-]?O\\b)|\\bus\\b(?!-)`
export const PERSON_I = /\b(he|him|his|she|hers?|we|our|ours|my|mine|me|myself|himself|herself|ourselves)\b/i

// Takes the names a repo lists and its config. Returns the patterns for a person, the names alone, and the business name let off.
export const personPatterns = (nameList, cfg) => {
  const names = nameList.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const NAMED = names.length ? `\\b(${names.join('|')})\\b` : ''
  const PERSON = new RegExp(PRONOUN + (NAMED && `|${NAMED}`))
  // A business whose public name holds a listed name: that exact string, in the README only, is not a person.
  const business = NAMED && typeof cfg.business === 'string' && new RegExp(NAMED).test(cfg.business) ? cfg.business.trim() : ''
  return { PERSON, NAMED, business }
}
