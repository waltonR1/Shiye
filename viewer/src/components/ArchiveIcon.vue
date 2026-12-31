<script setup lang="ts">
import {textInk} from '../render/contrast.mts'
import {computed} from 'vue';
import {iconMap} from '../render/icon-map';

const props = withDefaults(defineProps<{name?:string; color?:string; size?:string} >(), {
  name: 'circle', color: 'default', size: 'md'
});
const pixels = computed(() => ({sm:14, md:16, lg:18, xl:20, '2xl':24, '3xl':32} as Record<string,number>)[props.size] || 16);
const component = computed(() => iconMap[props.name] || iconMap['help-circle']);
const color = computed(() => {
  const map: Record<string,string> = {
    default: 'currentColor', secondary: 'var(--muted, #5d5d5d)', success: '#008635', info: '#0285ff',
    warning: '#d97706', danger: '#dc2626'
  };
  if (/^#(?:fff|ffffff)$/i.test(props.color)) return 'currentColor';
  return textInk(map[props.color] || (/^#|^rgb|^hsl/i.test(props.color || '') ? props.color : 'currentColor'));
});
</script>

<template>
  <svg v-if="name==='circle'" class="archive-icon archive-icon-filled" :width="pixels" :height="pixels"
    viewBox="0 0 24 24" :style="{color}" aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="currentColor"/>
  </svg>
  <svg v-else-if="name==='check-circle-filled'" class="archive-icon archive-icon-filled" :width="pixels" :height="pixels"
    viewBox="0 0 24 24" :style="{color}" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="currentColor"/>
    <path d="m7.3 12.2 3.1 3.1 6.4-6.6" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
  <component :is="component" v-else :data-icon="name" :data-unmapped="!iconMap[name] || undefined" class="archive-icon" :size="pixels" :stroke-width="2" :style="{color}" aria-hidden="true"/>
</template>
