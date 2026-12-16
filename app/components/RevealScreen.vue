<script setup lang="ts">
import type { LobbyAction, LobbyView, RevealView } from '#shared/types/game'

const props = defineProps<{ view: LobbyView, reveal: RevealView, isOwner: boolean, busy: boolean }>()
const emit = defineEmits<{ act: [action: LobbyAction] }>()

const ownerName = computed(() => props.view.players.find(p => p.id === props.view.ownerId)?.name)
const tooFew = computed(() => props.view.players.length < MIN_PLAYERS)
</script>

<template>
  <main class="screen reveal">
    <p class="note">{{ reveal.endedBy === 'timer' ? 'Time is up' : 'The host ended the round' }}</p>

    <section>
      <h1>{{ reveal.spies.length === 1 ? 'The spy was' : 'The spies were' }}</h1>
      <div v-for="spy in reveal.spies" :key="spy.name" class="spy">
        <p class="big">{{ spy.name }}</p>
        <p class="hint">Hint: {{ spy.hint }}</p>
      </div>
    </section>

    <section>
      <h2>The word was</h2>
      <p class="big">{{ reveal.word }}</p>
    </section>

    <footer class="actions">
      <template v-if="isOwner">
        <p v-if="tooFew" class="note">You need at least {{ MIN_PLAYERS }} players for another round</p>
        <button type="button" class="button primary" :disabled="busy || tooFew" @click="emit('act', { type: 'start' })">New round</button>
        <button type="button" class="button quiet" :disabled="busy" @click="emit('act', { type: 'toLobby' })">Back to lobby</button>
      </template>
      <p v-else class="note">Waiting for {{ ownerName }} to continue</p>
    </footer>
  </main>
</template>
