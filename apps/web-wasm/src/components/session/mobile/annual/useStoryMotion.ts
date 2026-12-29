import { nextTick, onBeforeUnmount, ref, type Ref } from 'vue'

// Lock the first deliberate movement so paging through the plot never changes the hour.
export function useHourDrag(selected: Ref<number>) {
  let anchor: { id: number; x: number; y: number; horizontal: boolean } | undefined
  function start(e: PointerEvent) {
    anchor =
      e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: false } : undefined
  }
  function follow(e: PointerEvent) {
    if (!anchor || anchor.id !== e.pointerId || !(e.buttons & 1)) return
    if (!anchor.horizontal) {
      const dx = Math.abs(e.clientX - anchor.x),
        dy = Math.abs(e.clientY - anchor.y)
      if (Math.max(dx, dy) < 6) return
      if (dx <= dy) {
        anchor = undefined
        return
      }
      anchor.horizontal = true
    }
    const { left, width } = (e.currentTarget as HTMLElement).getBoundingClientRect()
    selected.value = Math.max(0, Math.min(23, Math.floor(((e.clientX - left) * 24) / width)))
  }
  function end() {
    anchor = undefined
  }
  return { start, follow, end }
}

export function useStoryMotion(
  scenes: Ref<string[]>,
  paused: Ref<boolean>,
  motion: Ref<string>,
  onForward: () => void | Promise<void>
) {
  const story = ref<HTMLElement>()
  const page = ref(0)
  const outgoing = ref(-1)
  const duration = ref(0)
  let animations: Animation[] = []
  let touch: { x: number; y: number; scroll?: HTMLElement; top: number } | undefined
  let distance = 0,
    lastWheel = 0

  function finish() {
    for (const animation of animations) animation.cancel()
    animations = []
    outgoing.value = -1
  }
  function reset() {
    finish()
    page.value = 0
    touch = undefined
    distance = lastWheel = 0
  }
  onBeforeUnmount(finish)

  async function goTo(index: number) {
    const root = story.value
    const old = page.value
    if (!root || paused.value || outgoing.value !== -1 || !scenes.value[index] || old === index) return
    const forward = index > old
    const pending = forward && onForward()
    if (pending) {
      await pending
      if (root !== story.value || page.value !== old || outgoing.value !== -1 || paused.value) return
    }
    const chapterTurn = Math.min(old, index) > 1
    duration.value = motion.value === 'reduce' ? 0 : chapterTurn ? 1050 : 1250
    outgoing.value = old
    page.value = index
    await nextTick()
    if (root !== story.value || outgoing.value !== old || page.value !== index) return
    const before = root.children[old] as HTMLElement,
      after = root.children[index] as HTMLElement
    after.focus({ preventScroll: true })
    if (!duration.value) return finish()
    const direction = forward ? 1 : -1
    const options: KeyframeAnimationOptions = { duration: duration.value, fill: 'both', easing: 'ease-in-out' }
    // Carry the real day's light across the dissolve only if that date was in view.
    const spark = forward && before.querySelector<HTMLElement>('.peak-flare, .date-stop')
    const sunrise = spark && spark.classList.contains('date-stop')
    const sun = spark && after.querySelector<HTMLElement>(sunrise ? '.orbital-sun' : '.date-stop')
    if (spark && sun) {
      const a = spark.getBoundingClientRect(),
        b = sun.getBoundingClientRect()
      const dx = a.left + a.width / 2 - b.left - b.width / 2,
        dy = a.top + a.height / 2 - b.top - b.height / 2
      const scale = b.width / a.width
      animations.push(
        spark.animate(
          [
            { transform: sunrise ? 'none' : 'scale(.3)', opacity: sunrise ? 1 : 0 },
            { transform: 'scale(1)', opacity: 1, offset: 0.12 },
            { transform: `translate(${-dx}px,${-dy}px) scale(${scale})`, opacity: 1 },
          ],
          options
        ),
        sun.animate(
          [{ transform: `translate(${dx}px,${dy}px) scale(${1 / scale})`, offset: 0.12 }, { transform: 'none' }],
          options
        )
      )
    }
    // Keep the first day's mark visible until the matching calendar dot takes over.
    const dot = before.querySelector<SVGCircleElement>('.day-dot')
    const day = dot && after.querySelector<HTMLElement>('.atlas [data-lit]')
    if (day && dot.ownerSVGElement) {
      const source = dot.getBoundingClientRect()
      const target = day.getBoundingClientRect()
      const dx = target.x - source.x + (target.width - source.width) / 2
      const dy = target.y - source.y + (target.height - source.height) / 2
      const scale = target.width / source.width
      animations.push(
        dot.ownerSVGElement.animate(
          [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${scale})` }],
          { duration: 850, easing: 'cubic-bezier(.55,0,.2,1)', fill: 'both' }
        )
      )
    }
    // Calendar cells and seasonal rays use the same chronological day order, including gaps.
    const wheel = forward && after.querySelector<HTMLElement>('.wheel')
    if (wheel) {
      const cells = before.querySelectorAll<HTMLElement>(
        `.atlas button:nth-child(n+${Number(wheel.dataset.start) + 1}) i`
      )
      const rays = wheel.querySelectorAll('line')
      const positions = Array.from(rays, (ray, i) => {
        if (!cells[i]?.hasAttribute('data-lit')) return
        const source = cells[i].getBoundingClientRect()
        const target = ray.getBoundingClientRect()
        return {
          cell: cells[i],
          x: target.x - source.x + (target.width - source.width) / 2,
          y: target.y - source.y + (target.height - source.height) / 2,
        }
      })
      for (const pos of positions) {
        if (!pos) continue
        animations.push(
          pos.cell.animate([{ transform: 'none' }, { transform: `translate(${pos.x}px,${pos.y}px)` }], {
            duration: 650,
            easing: 'cubic-bezier(.4,0,.2,1)',
            fill: 'both',
          })
        )
      }
    }
    // Let the illustrations carry the movement between chapters. Keep type at reading size.
    const leave = before.animate(
      day
        ? [
            { opacity: 1, offset: 0.72 },
            { opacity: 0, offset: 0.9 },
          ]
        : wheel
          ? [{ opacity: 1 }, { opacity: 0, offset: 0.76 }, { opacity: 0 }]
          : [
              { opacity: 1, transform: 'none' },
              {
                opacity: 0,
                transform: chapterTurn
                  ? `translateY(${-direction * 12}px)`
                  : `translateY(${-direction * 18}px) scale(1.04)`,
                offset: 0.46,
              },
              { opacity: 0 },
            ],
      options
    )
    const dissolve = after.animate(
      [
        { opacity: 0, transform: day || chapterTurn ? 'none' : `translateY(${direction * 20}px) scale(.97)` },
        { opacity: 0, offset: chapterTurn ? 0.31 : 0.42 },
        { opacity: 1, transform: 'none' },
      ],
      options
    )
    animations.push(leave, dissolve)
    dissolve.onfinish = () => {
      if (animations.includes(dissolve)) finish()
    }
  }
  const scrollBox = (e: Event) =>
    (e.target as HTMLElement).closest<HTMLElement>('.chapter-body, .caption, .print, .summary')
  function canScroll(box: HTMLElement | null | undefined, delta: number, top = box?.scrollTop ?? 0) {
    return box && (delta < 0 ? top > 1 : box.scrollHeight - box.clientHeight - top > 1)
  }
  function onTouchStart(e: TouchEvent) {
    const box = scrollBox(e)
    const p = e.touches[0]
    touch =
      e.touches.length === 1 && outgoing.value === -1 && !paused.value
        ? { x: p.clientX, y: p.clientY, scroll: box ?? undefined, top: box?.scrollTop ?? 0 }
        : undefined
  }
  function onTouchEnd(e: TouchEvent) {
    const start = touch
    touch = undefined
    if (!start || e.touches.length) return
    const p = e.changedTouches[0],
      delta = start.y - p.clientY
    if (
      Math.abs(delta) < 36 ||
      Math.abs(delta) < Math.abs(start.x - p.clientX) * 1.2 ||
      canScroll(start.scroll, delta, start.top)
    )
      return
    void goTo(page.value + Math.sign(delta))
  }
  function onWheel(e: WheelEvent) {
    if (e.ctrlKey || !e.deltaY || Math.abs(e.deltaY) < Math.abs(e.deltaX) || canScroll(scrollBox(e), e.deltaY)) return
    e.preventDefault()
    if (e.timeStamp - lastWheel > 170) distance = 0
    lastWheel = e.timeStamp
    if (outgoing.value !== -1 || !Number.isFinite(distance)) return
    distance += e.deltaY * (e.deltaMode === 1 ? 16 : 1)
    if (Math.abs(distance) >= 28) {
      void goTo(page.value + Math.sign(distance))
      distance = Infinity
    }
  }
  function onKey(e: KeyboardEvent) {
    if (
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target as HTMLElement).closest('input,select,textarea')
    )
      return
    const space = e.key === ' ' && !(e.target as HTMLElement).closest('button')
    const delta =
      space || ['ArrowDown', 'PageDown', 'ArrowRight'].includes(e.key)
        ? 1
        : ['ArrowUp', 'PageUp', 'ArrowLeft'].includes(e.key)
          ? -1
          : 0
    if (!delta || canScroll(scrollBox(e), delta)) return
    e.preventDefault()
    if (!e.repeat) void goTo(page.value + delta)
  }
  return { story, page, outgoing, duration, goTo, reset, onWheel, onTouchStart, onTouchEnd, onKey }
}
