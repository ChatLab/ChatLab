<script lang="ts">
// All levels of a series share a motif.
const motifs: [string, string, string][] = [
  ['G01 C157 C117 P061 H026 Y005', 'i-heroicons-fire-solid', 'orange'],
  ['G02 G31 Y001 Y010', 'i-heroicons-calendar-days-solid', 'mint'],
  ['C103 P014 P058', 'i-heroicons-check-badge-solid', 'gold'],
  ['P007 P054', 'i-heroicons-sun-solid', 'gold'],
  ['P008 P055', 'i-heroicons-moon-solid', 'violet'],
  ['P010 P042', 'i-heroicons-rocket-launch-solid', 'orange'],
  ['P009 P135', 'i-heroicons-bolt-solid', 'gold'],
  ['P013 P140', 'i-heroicons-device-phone-mobile-solid', 'blue'],
  ['G03 P019 P031 M014 P022 I001', 'i-heroicons-chat-bubble-left-right-solid', 'blue'],
  ['G04 P025 P068 G32 I010 Y011', 'i-heroicons-book-open-solid', 'violet'],
  ['G05 C056 C057 H032 Y009', 'i-heroicons-gift-solid', 'rose'],
  ['G06 G17 P011 P012 P254 I004', 'i-heroicons-bolt-solid', 'gold'],
  ['G07 C052 P015 M024 M155 I014', 'i-heroicons-clock-solid', 'violet'],
  ['P113', 'i-heroicons-chat-bubble-left-ellipsis-solid', 'rose'],
  ['G13 P255 I003', 'i-heroicons-megaphone-solid', 'orange'],
  ['G14 G15 H015 C071 I002', 'i-heroicons-paper-airplane-solid', 'blue'],
  ['G25 C048 C049 M023 P057 I005 I031 Y003', 'i-heroicons-moon-solid', 'violet'],
  ['P062 P253 M020 M022 I006 C051 M025', 'i-heroicons-sun-solid', 'gold'],
  ['P032 P040 P245 M019 C110 G44 I012 I032 H091', 'i-heroicons-face-smile-solid', 'gold'],
  ['P027 P039 P248 P250 P252 M050 H075 P119 I013', 'i-heroicons-question-mark-circle-solid', 'blue'],
  ['P036 P035 P038 P144 I030 M030', 'i-heroicons-heart-solid', 'rose'],
  ['P029 P150 I029 M012', 'i-heroicons-arrow-path-solid', 'mint'],
  ['P063 C108 M016 I007', 'i-heroicons-photo-solid', 'blue'],
  ['C066', 'i-heroicons-device-phone-mobile-solid', 'violet'],
  ['M156 M111 C160', 'i-heroicons-cake-solid', 'orange'],
  ['M157 M158', 'i-heroicons-play-solid', 'mint'],
  ['P026 P030 P065 M091', 'i-heroicons-pencil-solid', 'mint'],
  ['P037 P243 P244 P251', 'i-heroicons-hand-thumb-up-solid', 'blue'],
  ['P034 P246 P247 P249', 'i-heroicons-face-frown-solid', 'violet'],
  ['I015 H023', 'i-heroicons-microphone-solid', 'blue'],
]
const defaultMotifs: Record<string, [string, string]> = {
  C: ['i-heroicons-star-solid', 'gold'],
  P: ['i-heroicons-chat-bubble-oval-left-ellipsis-solid', 'rose'],
  M: ['i-heroicons-user-group-solid', 'mint'],
  H: ['i-heroicons-sparkles-solid', 'orange'],
  I: ['i-heroicons-trophy-solid', 'gold'],
  Y: ['i-heroicons-trophy-solid', 'rose'],
}
const byGroup = new Map(
  motifs.flatMap(([groups, icon, tone]) => groups.split(' ').map((group) => [group, [icon, tone]] as const))
)
</script>
<script setup lang="ts">
import { computed } from 'vue'
import { catalog } from './catalog'

const props = defineProps<{ id: string }>()
const motif = computed(() => byGroup.get(catalog[props.id][0]) ?? defaultMotifs[props.id[0]])
</script>
<template>
  <span class="medal" :class="motif[1]" aria-hidden="true">
    <span class="coin"><UIcon :name="motif[0]" class="glyph" /></span>
  </span>
</template>
<style scoped>
.medal {
  display: inline-grid;
  place-items: start center;
  position: relative;
  isolation: isolate;
  flex: none;
  font-size: var(--medal-size, 62px);
  width: 1em;
  height: 1.1em;
  filter: drop-shadow(0 0.045em 0.05em color-mix(in srgb, var(--deep) 19%, transparent));
}
.rose {
  --light: #ff91ac;
  --deep: #e92a6c;
}
.gold {
  --light: #ffd65b;
  --deep: #ed9007;
}
.mint {
  --light: #61ddca;
  --deep: #059d91;
}
.blue {
  --light: #80c8ff;
  --deep: #4277ea;
}
.violet {
  --light: #c1a2ff;
  --deep: #8153df;
}
.orange {
  --light: #ffb46d;
  --deep: #f25a35;
}
.medal::before {
  content: '';
  position: absolute;
  inset: 48% 9% 0;
  background: linear-gradient(105deg, var(--deep) 10%, var(--light) 50%, var(--deep) 90%);
  clip-path: polygon(20% 0, 80% 0, 100% 94%, 77% 80%, 62% 100%, 50% 49%, 38% 100%, 23% 80%, 0 94%);
}
.coin {
  position: relative;
  display: grid;
  place-items: center;
  width: 0.89em;
  aspect-ratio: 1;
  border-radius: 50%;
  background: linear-gradient(150deg, var(--light), var(--deep) 86%);
  box-shadow:
    inset 0 0.035em 0.02em #fff8,
    inset 0 -0.045em 0.04em #66234122,
    0 0.025em var(--deep);
}
.coin::before {
  content: '';
  position: absolute;
  inset: 9%;
  border: 1.5px solid #ffffff94;
  border-radius: 50%;
  box-shadow: 0 1px 2px #6916361c;
}
.coin .glyph {
  font-size: 0.47em;
  color: white;
  filter: drop-shadow(0 1px 1px #57233d35);
}
</style>
