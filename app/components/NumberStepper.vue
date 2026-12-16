<script setup lang="ts">
const props = defineProps<{ label: string, value: number, min: number, max: number, unit?: string, editable: boolean, disabled?: boolean }>()
const emit = defineEmits<{ change: [value: number] }>()
const step = (by: number) => emit('change', props.value + by)
</script>

<template>
  <div class="stepper" role="group" :aria-label="label">
    <span>{{ label }}</span>
    <div class="stepper-control">
      <button v-if="editable" type="button" :aria-label="`Fewer: ${label}`" :disabled="disabled || value <= min" @click="step(-1)">−</button>
      <output>{{ value }}<small v-if="unit">{{ unit }}</small></output>
      <button v-if="editable" type="button" :aria-label="`More: ${label}`" :disabled="disabled || value >= max" @click="step(1)">+</button>
    </div>
  </div>
</template>
