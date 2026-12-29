import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useDocumentVisibility, useStorage, type StorageLike } from '@vueuse/core'

export function useReportMusic(soundtrack: Ref<HTMLAudioElement | undefined>, url: string, storage?: StorageLike) {
  const visibility = useDocumentVisibility()
  const paused = useStorage('chatlab:web-wasm:report-music-paused', false, storage, {
    writeDefaults: false,
    flush: 'sync',
  })

  // Only the music button changes the saved preference. Restored URLs start silent.
  const active = ref(false)
  const music = computed({
    get: () => active.value,
    set(enabled: boolean) {
      paused.value = !enabled
      active.value = enabled
    },
  })

  function startMusic() {
    active.value = !paused.value
  }
  function stopMusic() {
    active.value = false
    if (soundtrack.value?.src) soundtrack.value.currentTime = 0
  }
  function syncMusic() {
    const audio = soundtrack.value
    if (!audio) return
    if (!active.value || visibility.value !== 'visible') {
      audio.pause()
      return
    }
    if (!audio.src) {
      audio.volume = 0.35
      audio.src = url
    }
    void audio.play().catch(() => {
      // Playback may be interrupted by a pause or blocked until the next tap.
      if (audio.paused && visibility.value === 'visible') active.value = false
    })
  }
  watch([active, visibility], syncMusic, { flush: 'sync' })
  onScopeDispose(() => soundtrack.value?.pause())

  return { music, startMusic, stopMusic }
}
