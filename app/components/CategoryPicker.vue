<script setup lang="ts">
import type { Category, CategoryChoice, WordEntry } from '#shared/types/game'

const props = defineProps<{
  code: string
  /** Id of the category the lobby is using. */
  current: string
  disabled: boolean
  choose: (category: CategoryChoice) => Promise<boolean>
}>()

const { isOpen, openId, openCategory, backToList, backToLobby } = useCategoryRoute(props.code)
const own = ref<Category[]>([])
const builtIn = ref<Category[]>([])
const editing = computed(() => own.value.find(c => c.id === openId.value))
/** Built-in categories can be looked at, but only a copy can be changed. */
const viewing = computed(() => builtIn.value.find(c => c.id === openId.value))
const error = ref('')

watch(isOpen, async (open) => {
  if (!open) return
  own.value = loadOwnCategories()
  if (builtIn.value.length) return
  try {
    builtIn.value = await $fetch<Category[]>('/api/categories')
  }
  catch (e) {
    error.value = errorMessage(e)
  }
}, { immediate: true })

watch([isOpen, openId], () => {
  error.value = ''
  toggleForm(null)
})

async function pick(category: Category) {
  // Nothing to play yet, so help them fill it.
  if (!category.words.length) return openCategory(category.id)
  error.value = ''
  const isOwn = category.id.startsWith(OWN_CATEGORY_PREFIX)
  if (await props.choose(isOwn ? category : { id: category.id })) {
    // They may have gone back on their own by now.
    if (isOpen.value) backToLobby()
  }
  else error.value = 'That did not work. Try again.'
}

function create(name: string, words: WordEntry[] = [], options?: { replace: boolean }) {
  const category = newCategory(name.slice(0, MAX_CATEGORY_NAME_LENGTH).trim(), words.map(w => ({ ...w })))
  own.value = [category, ...own.value]
  saveOwnCategories(own.value)
  openCategory(category.id, options)
}

// Takes the original's place, so going back from the copy leads to the list.
const duplicate = (category: Category) => create(`My ${category.name}`, category.words, { replace: true })

// ---- Editing ----
// Edits are saved on the phone at once. If the lobby uses the category, it gets them as soon as it is free.
const unsent = ref(false)

function change(changes: Partial<Category>) {
  own.value = own.value.map(c => c.id === openId.value ? { ...c, ...changes } : c)
  saveOwnCategories(own.value)
  error.value = ''
  if (openId.value === props.current) unsent.value = true
}

watch([unsent, () => props.disabled], async () => {
  if (!unsent.value || props.disabled) return
  unsent.value = false
  const category = own.value.find(c => c.id === props.current)
  // An emptied or deleted category cannot be played, so the lobby goes back to a built-in one.
  const usable = category?.words.length ? category : builtIn.value[0]
  if (usable && !await props.choose(usable === category ? usable : { id: usable.id })) {
    error.value = 'Saved on this phone, but the lobby still has the old version. Pick the category again.'
  }
})

function rename(event: Event) {
  const input = event.target as HTMLInputElement
  const name = input.value.trim()
  if (name) change({ name })
  else input.value = editing.value!.name
}

function removeCategory() {
  const id = openId.value
  own.value = own.value.filter(c => c.id !== id)
  saveOwnCategories(own.value)
  if (id === props.current) unsent.value = true
  backToList()
}

/** The word whose form is open, NEW_WORD for the empty form, or null when all are closed. */
const openWord = ref<string | null>(null)
const NEW_WORD = ''
const wordError = ref('')
const showHints = ref(false)

function toggleForm(word: string | null) {
  openWord.value = word
  wordError.value = ''
}

/** Adds a word, or replaces the one being edited. Returns whether it was accepted. */
function saveWord(entry: WordEntry) {
  const replaced = openWord.value
  const words = editing.value!.words
  wordError.value = ''
  if (!entry.word || !entry.hints.length) wordError.value = 'Enter a word and at least one hint.'
  else if (words.some(w => w.word !== replaced && sameText(w.word, entry.word))) wordError.value = 'That word is already in this category.'
  else if (!replaced && words.length >= MAX_CATEGORY_WORDS) wordError.value = `A category can have up to ${MAX_CATEGORY_WORDS} words.`
  if (wordError.value) return false

  if (replaced) {
    change({ words: words.map(w => w.word === replaced ? entry : w) })
    openWord.value = null
  }
  else {
    // Newest first, so it appears right below the form, which stays open for the next one.
    change({ words: [entry, ...words] })
  }
  return true
}

function removeWord(word: string) {
  change({ words: editing.value!.words.filter(w => w.word !== word) })
  toggleForm(null)
}

const countText = (n: number) => n === 1 ? '1 word' : `${n} words`
</script>

<template>
  <main v-if="isOpen" class="sheet" aria-labelledby="category-title">
    <div v-if="!editing && !viewing" class="screen">
      <header class="sheet-head">
        <h1 id="category-title" class="message">Pick a category</h1>
        <button type="button" class="text-button" @click="backToLobby">Back</button>
      </header>
      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <section>
        <h2>Yours</h2>
        <ul class="tiles">
          <li v-for="category in own" :key="category.id" class="tile" :class="{ current: category.id === current }">
            <button type="button" class="tile-pick" :aria-pressed="category.id === current" :disabled="disabled" @click="pick(category)">
              <strong>{{ category.name }}</strong>
              <span>{{ category.words.length ? countText(category.words.length) : 'No words yet' }}</span>
            </button>
            <button type="button" class="tile-action" :aria-label="`Edit words in ${category.name}`" @click="openCategory(category.id)">Edit words</button>
          </li>
          <li class="tile new">
            <button type="button" class="tile-pick" @click="create('New category')"><strong>+ New category</strong></button>
          </li>
        </ul>
      </section>

      <section>
        <h2>Built-in</h2>
        <ul class="tiles">
          <li v-for="category in builtIn" :key="category.id" class="tile" :class="{ current: category.id === current }">
            <button type="button" class="tile-pick" :aria-pressed="category.id === current" :disabled="disabled" @click="pick(category)">
              <strong>{{ category.name }}</strong>
              <span>{{ countText(category.words.length) }}</span>
            </button>
            <button type="button" class="tile-action" :aria-label="`See words in ${category.name}`" @click="openCategory(category.id)">See words</button>
          </li>
        </ul>
      </section>
    </div>

    <div v-else-if="viewing" class="screen">
      <header class="sheet-head">
        <h1 id="category-title" class="message">{{ viewing.name }}</h1>
        <button type="button" class="text-button" @click="backToList">Back</button>
      </header>
      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <section>
        <div class="sheet-head">
          <h2>{{ countText(viewing.words.length) }}</h2>
          <button type="button" class="text-button" :aria-pressed="showHints" @click="showHints = !showHints">
            {{ showHints ? 'Hide hints' : 'Show hints' }}
          </button>
        </div>
        <ul class="chips" :class="{ detailed: showHints }">
          <li v-for="entry in viewing.words" :key="entry.word" class="chip">
            <strong>{{ entry.word }}</strong>
            <template v-if="showHints"><span v-for="hint in entry.hints" :key="hint">{{ hint }}</span></template>
          </li>
        </ul>
      </section>

      <footer class="actions pair">
        <button type="button" class="button quiet" @click="duplicate(viewing)">Duplicate and edit</button>
        <button type="button" class="button primary" :disabled="disabled" @click="pick(viewing)">Play this</button>
      </footer>
    </div>

    <div v-else-if="editing" class="screen">
      <header class="sheet-head">
        <h1 id="category-title" class="message">Edit category</h1>
        <button type="button" class="text-button" @click="backToList">Back</button>
      </header>
      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <label>
        Name
        <input :key="editing.id" type="text" :value="editing.name" :maxlength="MAX_CATEGORY_NAME_LENGTH" autocomplete="off" enterkeyhint="done" @change="rename">
      </label>

      <section>
        <div class="sheet-head">
          <h2>{{ countText(editing.words.length) }}</h2>
          <button v-if="editing.words.length" type="button" class="text-button" :aria-pressed="showHints" @click="showHints = !showHints">
            {{ showHints ? 'Hide hints' : 'Show hints' }}
          </button>
        </div>
        <ul class="chips" :class="{ detailed: showHints }">
          <li v-if="openWord === NEW_WORD" class="open">
            <WordForm :error="wordError" :save="saveWord" @close="toggleForm(null)" />
          </li>
          <li v-else><button type="button" class="chip add" @click="toggleForm(NEW_WORD)">+ Add word</button></li>
          <li v-for="entry in editing.words" :key="entry.word" :class="{ open: openWord === entry.word }">
            <WordForm v-if="openWord === entry.word" :entry="entry" :error="wordError" :save="saveWord" @close="toggleForm(null)" @remove="removeWord(entry.word)" />
            <button v-else type="button" class="chip" :aria-label="`Edit ${entry.word}`" @click="toggleForm(entry.word)">
              <strong>{{ entry.word }}</strong>
              <template v-if="showHints"><span v-for="hint in entry.hints" :key="hint">{{ hint }}</span></template>
            </button>
          </li>
        </ul>
        <p v-if="!editing.words.length" class="empty">With 20 or more words, rounds stay surprising.</p>
      </section>

      <ConfirmButton class="text-button delete" label="Delete category" confirm-label="Really delete it?" @confirm="removeCategory" />

      <footer class="actions">
        <button type="button" class="button primary" :disabled="disabled || !editing.words.length" @click="pick(editing)">Play this category</button>
      </footer>
    </div>
  </main>
</template>
