// Drag over the empty space between cards to draw a box and choose every note it touches.
import { useEffect, useRef, useState, type RefObject } from 'react'

const START_DISTANCE = 5
const EDGE = 40

interface Options {
  /** Any element inside the scrolling list. */
  gridRef: RefObject<HTMLElement | null>
  /** Called when the box is let go, with the ids of the cards it touches (never empty). */
  onSelect: (ids: string[]) => void
}

/** Ids the box touches right now, or null when no box is being drawn. */
export function useMarquee({ gridRef, onSelect }: Options): ReadonlySet<string> | null {
  const [hits, setHits] = useState<ReadonlySet<string> | null>(null)
  const select = useRef(onSelect)
  select.current = onSelect

  useEffect(() => {
    const grid = gridRef.current
    const area = grid?.closest<HTMLElement>('.scroll-area')
    if (!grid || !area) return
    let cancel = () => {}

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch') return
      if ((e.target as HTMLElement).closest('[data-item-id], button, input')) return
      const view = area.getBoundingClientRect()
      if (e.clientX > view.left + area.clientWidth) return // the scrollbar
      cancel()

      // The start is remembered as a place in the list, so scrolling makes the box longer.
      const startX = e.clientX
      const startY = e.clientY - view.top + area.scrollTop
      const pointer = { x: e.clientX, y: e.clientY }
      const found = new Set<string>()
      let box: HTMLDivElement | null = null
      let frame = 0

      const tick = () => {
        frame = requestAnimationFrame(tick)
        const v = area.getBoundingClientRect()
        if (pointer.y < v.top + EDGE) area.scrollTop -= Math.min(16, (v.top + EDGE - pointer.y) / 3)
        else if (pointer.y > v.bottom - EDGE) area.scrollTop += Math.min(16, (pointer.y - v.bottom + EDGE) / 3)

        const y0 = startY - area.scrollTop + v.top
        const left = Math.min(startX, pointer.x)
        const right = Math.max(startX, pointer.x)
        const top = Math.min(y0, pointer.y)
        const bottom = Math.max(y0, pointer.y)
        const shownTop = Math.max(top, v.top)
        const shownLeft = Math.max(left, v.left)
        box!.style.transform = `translate(${shownLeft}px, ${shownTop}px)`
        box!.style.width = `${Math.max(0, Math.min(right, v.right) - shownLeft)}px`
        box!.style.height = `${Math.max(0, Math.min(bottom, v.bottom) - shownTop)}px`

        let changed = false
        for (const el of grid.querySelectorAll<HTMLElement>('[data-item-id]')) {
          const r = el.getBoundingClientRect()
          const id = el.dataset.itemId!
          const hit = r.left < right && r.right > left && r.top < bottom && r.bottom > top
          if (hit === found.has(id)) continue
          changed = true
          if (hit) found.add(id)
          else found.delete(id)
        }
        if (changed) setHits(new Set(found))
      }

      const onMove = (ev: PointerEvent) => {
        pointer.x = ev.clientX
        pointer.y = ev.clientY
        if (box || Math.hypot(pointer.x - startX, pointer.y - e.clientY) < START_DISTANCE) return
        box = document.createElement('div')
        box.className = 'marquee'
        document.body.append(box)
        document.documentElement.classList.add('selecting')
        setHits(new Set())
        tick()
      }
      const finish = (choose: boolean) => {
        cancelAnimationFrame(frame)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        window.removeEventListener('blur', onCancel)
        window.removeEventListener('keydown', onKey, true)
        document.documentElement.classList.remove('selecting')
        cancel = () => {}
        if (!box) return
        box.remove()
        setHits(null)
        if (choose && found.size) select.current([...found])
      }
      const onUp = () => finish(true)
      const onCancel = () => finish(false)
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape' || !box) return
        ev.preventDefault()
        ev.stopPropagation()
        finish(false)
      }
      cancel = onCancel
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
      window.addEventListener('blur', onCancel)
      window.addEventListener('keydown', onKey, true)
    }

    area.addEventListener('pointerdown', onDown)
    return () => {
      cancel()
      area.removeEventListener('pointerdown', onDown)
    }
  }, [gridRef])

  return hits
}
