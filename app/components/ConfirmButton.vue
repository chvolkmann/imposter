<script setup lang="ts">
defineProps<{ label: string, confirmLabel: string, disabled?: boolean }>()
const emit = defineEmits<{ confirm: [] }>()

const armed = ref(false)
let timer: ReturnType<typeof setTimeout>

function tap() {
  clearTimeout(timer)
  if (armed.value) {
    armed.value = false
    emit('confirm')
    return
  }
  armed.value = true
  timer = setTimeout(() => { armed.value = false }, 3000)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <button type="button" :class="{ armed }" :disabled="disabled" @click="tap">
    {{ armed ? confirmLabel : label }}
  </button>
</template>
