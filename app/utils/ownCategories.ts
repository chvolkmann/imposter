import type { Category, CategoryChoice } from '#shared/types/game'

const CATEGORIES_KEY = 'imposter-categories'
const LAST_KEY = 'imposter-last-category'

/** Words used to have a single hint, and phones may still hold categories saved that way. */
type SavedCategory = Omit<Category, 'words'> & { words: { word: string, hint?: string, hints?: string[] }[] }

/** Categories made on this phone. */
export function loadOwnCategories(): Category[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CATEGORIES_KEY) ?? '[]') as SavedCategory[]
    return saved.map(c => ({ ...c, words: c.words.map(w => ({ word: w.word, hints: w.hints ?? [w.hint!] })) }))
  }
  catch {
    return []
  }
}

export function saveOwnCategories(categories: Category[]) {
  localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories))
}

export function newCategory(name: string, words: Category['words'] = []): Category {
  // crypto.randomUUID is missing on plain http, which is how home networks are used.
  const id = OWN_CATEGORY_PREFIX + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  return { id, name, words }
}

export function rememberCategory(id: string) {
  localStorage.setItem(LAST_KEY, id)
}

/** The category this phone picked last, for opening the next lobby with it. */
export function lastCategory(): CategoryChoice | undefined {
  const id = localStorage.getItem(LAST_KEY)
  if (!id) return undefined
  if (!id.startsWith(OWN_CATEGORY_PREFIX)) return { id }
  return loadOwnCategories().find(c => c.id === id && c.words.length)
}
