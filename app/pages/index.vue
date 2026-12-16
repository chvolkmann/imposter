<script setup lang="ts">
const { name, save } = usePlayerName()
const code = ref('')
const error = ref('')
const busy = ref(false)

async function enter(path: string, body: object = {}) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const lobby = await $fetch<{ code: string }>(path, { method: 'POST', body: { name: name.value, ...body } })
    save()
    await navigateTo(`/lobby/${lobby.code}`)
  }
  catch (e) {
    error.value = errorMessage(e)
  }
  finally {
    busy.value = false
  }
}

function join() {
  if (code.value.length !== CODE_LENGTH) {
    error.value = `Enter the ${CODE_LENGTH}-letter code from the host's screen.`
    return
  }
  enter(`/api/lobbies/${code.value}/join`)
}

function onCode(event: Event) {
  const input = event.target as HTMLInputElement
  code.value = normalizeCode(input.value)
  input.value = code.value
}
</script>

<template>
  <main class="screen home">
    <header>
      <h1 class="title">Imposter</h1>
      <p class="lead">Everyone knows the word. Except the spy.</p>
    </header>

    <form class="stack" @submit.prevent="join">
      <label>
        Your name
        <input v-model="name" type="text" name="name" :maxlength="MAX_NAME_LENGTH" autocomplete="given-name" autocapitalize="words" enterkeyhint="next">
      </label>
      <label>
        Lobby code
        <span class="join-row">
          <input
            class="code-input" type="text" name="code" :value="code" :maxlength="CODE_LENGTH"
            autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go"
            @input="onCode"
          >
          <button type="submit" class="button primary" :disabled="busy">Join</button>
        </span>
      </label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>

    <footer class="actions">
      <p class="note">No code yet?</p>
      <button type="button" class="button quiet" :disabled="busy" @click="enter('/api/lobbies', { category: lastCategory() })">Open a new lobby</button>
    </footer>
  </main>
</template>
