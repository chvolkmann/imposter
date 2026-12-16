<script setup lang="ts">
import type { WordEntry } from '#shared/types/game'

const props = defineProps<{
  /** The word to change. Leave out to add a new one. */
  entry?: WordEntry
  error: string
  save: (entry: WordEntry) => boolean
}>()
const emit = defineEmits<{ close: [], remove: [] }>()

const wordInput = useTemplateRef<HTMLInputElement>('wordInput')
const word = ref(props.entry?.word ?? '')
const hints = ref(props.entry ? [...props.entry.hints] : [''])
const hintInputs = useTemplateRef<HTMLInputElement[]>('hintInputs')
onMounted(() => wordInput.value?.focus())

function submit() {
  if (!props.save({ word: word.value.trim(), hints: hints.value.map(h => h.trim()).filter(Boolean) }) || props.entry) return
  word.value = ''
  hints.value = ['']
  wordInput.value?.focus()
}

async function addHint() {
  hints.value.push('')
  await nextTick()
  hintInputs.value?.at(-1)?.focus()
}
</script>

<template>
  <form class="word-form" @submit.prevent="submit" @keydown.esc.prevent.stop="emit('close')">
    <label>
      Word
      <input ref="wordInput" v-model="word" type="text" :maxlength="MAX_WORD_LENGTH" autocomplete="off" autocapitalize="sentences" enterkeyhint="next">
    </label>
    <fieldset class="hints">
      <legend>{{ hints.length > 1 ? 'Hints (each spy gets one at random)' : 'Hint for the spy' }}</legend>
      <div v-for="(_, i) in hints" :key="i" class="hint-row">
        <input
          ref="hintInputs" v-model="hints[i]" type="text" :aria-label="`Hint ${i + 1}`" :maxlength="MAX_HINT_LENGTH"
          autocomplete="off" autocapitalize="sentences" enterkeyhint="done"
        >
        <button v-if="hints.length > 1" type="button" class="hint-remove" :aria-label="`Remove hint ${i + 1}`" @click="hints.splice(i, 1)">×</button>
      </div>
      <button v-if="hints.length < MAX_HINTS_PER_WORD" type="button" class="text-button" @click="addHint">+ Add another hint</button>
    </fieldset>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="word-form-actions">
      <button v-if="entry" type="button" class="text-button delete" @click="emit('remove')">Remove</button>
      <button type="button" class="text-button" @click="emit('close')">{{ entry ? 'Cancel' : 'Done' }}</button>
      <button type="submit" class="button primary">{{ entry ? 'Save' : 'Add' }}</button>
    </div>
  </form>
</template>
