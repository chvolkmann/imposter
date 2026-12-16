<script setup lang="ts">
import type { CategoryChoice, LobbyAction, LobbyView } from '#shared/types/game'

const props = defineProps<{ view: LobbyView, isOwner: boolean, busy: boolean, chooseCategory: (category: CategoryChoice) => Promise<boolean> }>()
const emit = defineEmits<{ act: [action: LobbyAction] }>()

const missing = computed(() => Math.max(0, MIN_PLAYERS - props.view.players.length))
const ownerName = computed(() => props.view.players.find(p => p.id === props.view.ownerId)?.name)

// Long lists start shortened, so they do not bury the rest of the lobby.
const WORDS_SHOWN = 30
const showAll = ref(false)
watch(() => props.view.category.id, () => { showAll.value = false })
const words = computed(() => props.view.possibleWords ?? [])
const shownWords = computed(() => showAll.value ? words.value : words.value.slice(0, WORDS_SHOWN))

const picker = useTemplateRef<{ open: () => void }>('picker')

const copyLabel = ref('Copy invite link')
let copyTimer: ReturnType<typeof setTimeout>

async function copyInvite() {
  const copied = await copyText(`${location.origin}/lobby/${props.view.code}`)
  copyLabel.value = copied ? 'Link copied' : 'Could not copy. Share the code instead'
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => { copyLabel.value = 'Copy invite link' }, 2500)
}
onBeforeUnmount(() => clearTimeout(copyTimer))

function change(settings: Partial<LobbyView['settings']>) {
  emit('act', { type: 'settings', ...props.view.settings, ...settings })
}
</script>

<template>
  <main class="screen">
    <section class="code-block">
      <h1>Lobby code</h1>
      <p class="code" :aria-label="view.code.split('').join(' ')">{{ view.code }}</p>
      <button type="button" class="button quiet" aria-live="polite" @click="copyInvite">{{ copyLabel }}</button>
    </section>

    <section>
      <h2>Players <span class="count">{{ view.players.length }}</span></h2>
      <ul class="players">
        <li v-for="player in view.players" :key="player.id" :class="{ away: !player.connected }">
          <span class="player-name">{{ player.name }}</span>
          <span v-if="player.id === view.you" class="tag">You</span>
          <span v-if="player.id === view.ownerId" class="tag solid">Host</span>
          <span v-if="!player.connected" class="tag">Offline</span>
          <ConfirmButton
            v-if="isOwner && player.id !== view.you"
            class="text-button" label="Remove" confirm-label="Really?"
            :aria-label="`Remove ${player.name}`" :disabled="busy"
            @confirm="emit('act', { type: 'remove', playerId: player.id })"
          />
        </li>
      </ul>
    </section>

    <section class="settings">
      <NumberStepper
        label="Round length" unit="min" :value="view.settings.minutes" :min="MIN_MINUTES" :max="MAX_MINUTES"
        :editable="isOwner" :disabled="busy" @change="minutes => change({ minutes })"
      />
      <NumberStepper
        label="Spies" :value="view.settings.spies" :min="1" :max="view.maxSpies"
        :editable="isOwner" :disabled="busy" @change="spies => change({ spies })"
      />
      <div class="stepper">
        <span>Category</span>
        <span class="category-summary">
          {{ view.category.name }}
          <button v-if="isOwner" type="button" class="text-button" aria-label="Change category" @click="picker?.open()">Change</button>
        </span>
      </div>
    </section>

    <section>
      <h2>Possible words <span class="count">{{ words.length }}</span></h2>
      <ul class="chips small">
        <li v-for="word in shownWords" :key="word" class="chip">{{ word }}</li>
      </ul>
      <button v-if="shownWords.length < words.length" type="button" class="text-button" @click="showAll = true">
        Show all {{ words.length }} words
      </button>
    </section>

    <CategoryPicker v-if="isOwner" ref="picker" :current="view.category.id" :disabled="busy" :choose="chooseCategory" />

    <footer class="actions">
      <p v-if="missing" class="note">
        {{ missing === 1 ? '1 more player needed' : `${missing} more players needed` }}
      </p>
      <p v-else-if="!isOwner" class="note">Waiting for {{ ownerName }} to start</p>
      <button v-if="isOwner" type="button" class="button primary" :disabled="busy || missing > 0" @click="emit('act', { type: 'start' })">
        Start round
      </button>
    </footer>
  </main>
</template>
