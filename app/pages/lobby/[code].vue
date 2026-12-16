<script setup lang="ts">
import type { CategoryChoice } from '#shared/types/game'

definePageMeta({
  // One page for all of these, so the connection to the lobby stays up. See useCategoryRoute.
  path: '/lobby/:code/:screen(category)?/:category?',
  key: route => String(route.params.code),
})

const code = normalizeCode(String(useRoute().params.code))
const { status, view, online, error, busy, clockOffset, refresh, act, leave } = useLobby(code)
const now = useServerNow(clockOffset)
const { name, save } = usePlayerName()

const isOwner = computed(() => view.value?.ownerId === view.value?.you)

// The category screens are only for the host, and only between rounds.
const { isOpen: choosingCategory, backToLobby } = useCategoryRoute(code)
watchEffect(() => {
  if (choosingCategory.value && view.value && !(isOwner.value && view.value.phase === 'lobby')) backToLobby()
})

async function chooseCategory(category: CategoryChoice) {
  const accepted = await act({ type: 'category', category })
  if (accepted) rememberCategory(category.id)
  return accepted
}

// Runs on every update, so the start page knows when this phone was last in the lobby.
watch(view, () => rememberLobby(code))

useWakeLock(() => view.value?.phase === 'playing')

// Each phase has its own background, so a glance at any phone tells you where the game is.
const phase = computed(() => status.value === 'live' ? view.value!.phase : 'lobby')
const themeColors = { lobby: '#f1f3f7', playing: '#14172b', reveal: '#2348e0' }
useHead({
  title: `Imposter · ${code}`,
  bodyAttrs: { class: () => `phase-${phase.value}` },
  meta: [{ name: 'theme-color', content: () => themeColors[phase.value] }],
})

const joinError = ref('')
const joining = ref(false)
async function join() {
  joining.value = true
  joinError.value = ''
  try {
    await $fetch(`/api/lobbies/${code}/join`, { method: 'POST', body: { name: name.value } })
    save()
    await refresh()
  }
  catch (e) {
    joinError.value = errorMessage(e)
  }
  finally {
    joining.value = false
  }
}
</script>

<template>
  <main v-if="status === 'loading'" class="screen centered">
    <p class="note">{{ online ? 'Finding the lobby' : error }}</p>
  </main>

  <main v-else-if="status === 'missing' || status === 'removed'" class="screen centered">
    <h1 class="message">{{ status === 'removed' ? 'You are no longer in this lobby' : `There is no lobby ${code}` }}</h1>
    <p class="lead">
      {{ status === 'removed' ? 'The host removed you, or you left on another screen.' : 'Check the code with the host. Lobbies close once everybody has left.' }}
    </p>
    <NuxtLink to="/" class="button primary">Back to start</NuxtLink>
  </main>

  <main v-else-if="status === 'join'" class="screen">
    <section class="code-block">
      <h1>Joining lobby</h1>
      <p class="code">{{ code }}</p>
    </section>
    <form class="stack" @submit.prevent="join">
      <label>
        Your name
        <input v-model="name" type="text" name="name" :maxlength="MAX_NAME_LENGTH" autocomplete="given-name" autocapitalize="words" enterkeyhint="go">
      </label>
      <p v-if="joinError" class="error" role="alert">{{ joinError }}</p>
      <button type="submit" class="button primary" :disabled="joining">Join</button>
    </form>
  </main>

  <div v-else-if="view" class="live">
    <header v-if="!choosingCategory" class="topbar">
      <span>{{ view.phase === 'lobby' ? 'Imposter' : `Lobby ${view.code}` }}</span>
      <ConfirmButton class="text-button" label="Leave" confirm-label="Really leave?" @confirm="leave" />
    </header>

    <p v-if="!online" class="banner" role="status">Connection lost. Reconnecting</p>
    <p v-else-if="error" class="banner" role="alert">{{ error }}</p>
    <div v-else-if="view.ownerAway && !isOwner" class="banner" role="status">
      <span>The host is offline</span>
      <button type="button" class="text-button" :disabled="busy" @click="act({ type: 'claimOwner' })">Become host</button>
    </div>

    <LobbyScreen v-if="view.phase === 'lobby'" :view="view" :is-owner="isOwner" :busy="busy" :choose-category="chooseCategory" @act="act" />
    <RoundScreen v-else-if="view.round" :key="view.round.number" :view="view" :round="view.round" :is-owner="isOwner" :busy="busy" :now="now" @act="act" />
    <RevealScreen v-else-if="view.reveal" :view="view" :reveal="view.reveal" :is-owner="isOwner" :busy="busy" @act="act" />
  </div>
</template>
