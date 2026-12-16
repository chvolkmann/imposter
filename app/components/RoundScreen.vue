<script setup lang="ts">
import type { LobbyAction, LobbyView, RoundView } from '#shared/types/game'

const props = defineProps<{ view: LobbyView, round: RoundView, isOwner: boolean, busy: boolean, now: number }>()
const emit = defineEmits<{ act: [action: LobbyAction] }>()

// Hidden by default: phones lie on the table where neighbours can see them.
const shown = ref(false)

const secondsLeft = computed(() => {
  const left = Math.ceil((props.round.endsAt - props.now) / 1000)
  // Never show more than the full round while the clocks settle.
  return Math.min(Math.max(0, left), props.view.settings.minutes * 60)
})
const clock = computed(() => {
  const s = secondsLeft.value
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
})
const spyText = computed(() =>
  `${props.round.spyCount === 1 ? '1 spy' : `${props.round.spyCount} spies`} among ${props.round.playerCount} players`)
</script>

<template>
  <main class="screen round">
    <section class="timer" :class="{ urgent: secondsLeft <= 30 }" role="timer" :aria-label="`${clock} left`">
      <span v-for="(char, i) in clock" :key="i" :class="{ colon: char === ':' }" aria-hidden="true">{{ char }}</span>
    </section>

    <div v-if="round.role.kind === 'spectator'" class="card">
      <p class="card-title">Round in progress</p>
      <p class="card-body">You joined after the words were dealt. You are in from the next round.</p>
    </div>
    <!-- Both roles use the same card so its look gives nothing away across the table. -->
    <button v-else type="button" class="card" :class="{ shown }" :aria-expanded="shown" @click="shown = !shown">
      <template v-if="!shown">
        <span class="card-title">Your role</span>
        <span class="card-body">Tap to look. Keep it to yourself.</span>
      </template>
      <template v-else-if="round.role.kind === 'spy'">
        <span class="card-label">You are</span>
        <span class="card-title">the spy</span>
        <span class="card-body">Hint: {{ round.role.hint }}</span>
        <span class="card-foot">Tap to hide</span>
      </template>
      <template v-else>
        <span class="card-label">The word is</span>
        <span class="card-title">{{ round.role.word }}</span>
        <span class="card-body">You are not the spy</span>
        <span class="card-foot">Tap to hide</span>
      </template>
    </button>

    <section class="round-info">
      <p>Category: <strong>{{ view.category.name }}</strong></p>
      <p><strong>{{ round.starterName }}</strong> goes first</p>
      <p>{{ spyText }}</p>
    </section>

    <!-- On every phone, not just the spy's, so it gives nobody away. -->
    <PossibleWords v-if="view.possibleWords" :words="view.possibleWords" />

    <footer v-if="isOwner" class="actions">
      <ConfirmButton
        class="button quiet" label="End round" confirm-label="Tap again to reveal the spy"
        :disabled="busy" @confirm="emit('act', { type: 'stop' })"
      />
    </footer>
  </main>
</template>
