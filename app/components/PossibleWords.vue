<script setup lang="ts">
const props = defineProps<{ words: string[] }>()

// Long lists start shortened, so they do not bury the rest of the screen.
const WORDS_SHOWN = 30
const showAll = ref(false)
watch(() => props.words.join(), () => { showAll.value = false })
const shown = computed(() => showAll.value ? props.words : props.words.slice(0, WORDS_SHOWN))
</script>

<template>
  <section>
    <h2>Possible words <span class="count">{{ words.length }}</span></h2>
    <ul class="chips small">
      <li v-for="word in shown" :key="word" class="chip">{{ word }}</li>
    </ul>
    <button v-if="shown.length < words.length" type="button" class="text-button" @click="showAll = true">
      Show all {{ words.length }} words
    </button>
  </section>
</template>
