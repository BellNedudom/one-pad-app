// Dragging cards on the overview, like icons on a phone:
//  - hold (or just pull with the mouse) to pick a card up
//  - hover near the edge of another card to swap places
//  - drop on the middle of another card to put both in a folder
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { isPinned, type Item } from './library'

const HOLD_MS = 280
const MOUSE_DISTANCE = 7
const DWELL_MS = 110
/** Cards are still gliding to their new place right after a swap; wait before looking again. */
const SETTLE_MS = 260

export interface DragState {
  item: Item
  width: number
  height: number
  /** Live order of ids while dragging. */
  order: string[]
  /** Card that will become (or already is) the folder if dropped now. */
  combineId: string | null
  /** Over the "take out of folder" area. */
  overOut: boolean
}

interface Options {
  items: Item[]
  enabled: boolean
  /** Dropping a note on a card makes (or fills) a folder. Not inside a folder: there are no sub-folders. */
  canCombine: boolean
  /** Cards side by side ('x') or stacked in a list ('y'). */
  axis: 'x' | 'y'
  onReorder: (ids: string[]) => void
  onCombine: (noteId: string, targetId: string) => void
  onMoveOut: (noteId: string) => void
}

export function useCardDrag(options: Options) {
  const opts = useRef(options)
  opts.current = options
  const [drag, setDragState] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const justDragged = useRef(false)
  const stop = useRef<(() => void) | null>(null)

  const setDrag = useCallback((d: DragState | null) => {
    dragRef.current = d
    setDragState(d)
  }, [])

  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>, item: Item) => {
      justDragged.current = false
      if (!opts.current.enabled || e.button !== 0 || stop.current) return
      if ((e.target as HTMLElement).closest('.card-actions')) return
      const card = e.currentTarget
      const start = { x: e.clientX, y: e.clientY }
      const pointer = { ...start }
      const touch = e.pointerType === 'touch'
      const grab = { x: 0, y: 0 }
      let frame = 0
      let candidate = ''
      let candidateSince = 0
      let settleUntil = 0
      let travelled = 0

      const place = () => {
        const g = ghostRef.current
        if (g) g.style.transform = `translate3d(${pointer.x - grab.x}px, ${pointer.y - grab.y}px, 0)`
      }

      const begin = () => {
        clearTimeout(hold)
        const r = card.getBoundingClientRect()
        // The card is slightly enlarged under the mouse; the lifted copy has its real size.
        grab.x = ((start.x - r.left) / r.width) * card.offsetWidth
        grab.y = ((start.y - r.top) / r.height) * card.offsetHeight
        setDrag({ item, width: card.offsetWidth, height: card.offsetHeight, order: opts.current.items.map((i) => i.id), combineId: null, overOut: false })
        document.documentElement.classList.add('dragging')
        frame = requestAnimationFrame(tick)
      }

      /** Looks at what is under the pointer and updates the order or the folder target. */
      const tick = () => {
        frame = requestAnimationFrame(tick)
        const d = dragRef.current
        if (!d) return
        place()
        const scroller = document.querySelector<HTMLElement>('.home .scroll-area')
        if (scroller) {
          const r = scroller.getBoundingClientRect()
          if (pointer.y < r.top + 50) scroller.scrollTop -= 8
          else if (pointer.y > r.bottom - 60) scroller.scrollTop += 8
        }

        const now = performance.now()
        if (now < settleUntil) return
        const stack = document.elementsFromPoint(pointer.x, pointer.y)
        const isNote = d.item.kind === 'note'
        const overOut = isNote && stack.some((el) => el.closest('[data-drop-out]'))
        const el = stack.map((x) => x.closest<HTMLElement>('[data-item-id]')).find(Boolean)
        const target = el && opts.current.items.find((i) => i.id === el.dataset.itemId)

        let zone = ''
        if (!overOut && el && target && target.id !== d.item.id) {
          const r = el.getBoundingClientRect()
          const at = opts.current.axis === 'x' ? (pointer.x - r.left) / r.width : (pointer.y - r.top) / r.height
          zone = isNote && opts.current.canCombine && at > 0.27 && at < 0.73 ? 'on' : at < 0.5 ? 'before' : 'after'
        }
        const key = zone ? `${target!.id}:${zone}` : ''
        if (key !== candidate) {
          candidate = key
          candidateSince = now
        }
        const combineId = zone === 'on' ? target!.id : null
        if (combineId !== d.combineId || overOut !== d.overOut) {
          setDrag({ ...d, combineId, overOut })
          return
        }
        if ((zone === 'before' || zone === 'after') && now - candidateSince > DWELL_MS && isPinned(target!) === isPinned(d.item)) {
          const order = d.order.filter((id) => id !== d.item.id)
          order.splice(order.indexOf(target!.id) + (zone === 'after' ? 1 : 0), 0, d.item.id)
          candidate = ''
          if (order.join() !== d.order.join()) {
            settleUntil = now + SETTLE_MS
            setDrag({ ...d, order })
          }
        }
      }

      const finish = (drop: boolean) => {
        clearTimeout(hold)
        cancelAnimationFrame(frame)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        window.removeEventListener('blur', onCancel)
        window.removeEventListener('keydown', onKey, true)
        window.removeEventListener('touchmove', onTouchMove)
        document.documentElement.classList.remove('dragging')
        stop.current = null
        const d = dragRef.current
        if (!d) return
        // A slow click without moving still opens the note.
        justDragged.current = travelled > 4
        setDrag(null)
        if (!drop || travelled <= 4) return
        const o = opts.current
        if (d.overOut) o.onMoveOut(d.item.id)
        else if (d.combineId) o.onCombine(d.item.id, d.combineId)
        else if (d.order.join() !== o.items.map((i) => i.id).join()) o.onReorder(d.order)
      }

      const onMove = (ev: PointerEvent) => {
        pointer.x = ev.clientX
        pointer.y = ev.clientY
        travelled = Math.max(travelled, Math.hypot(pointer.x - start.x, pointer.y - start.y))
        if (dragRef.current || travelled <= MOUSE_DISTANCE) return
        if (touch) finish(false) // moving a finger before the hold is up means scrolling
        else begin()
      }
      const onUp = () => finish(true)
      const onCancel = () => finish(false)
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape' && dragRef.current) {
          ev.preventDefault()
          ev.stopPropagation()
          finish(false)
        }
      }
      const onTouchMove = (ev: TouchEvent) => dragRef.current && ev.preventDefault()

      const hold = setTimeout(begin, HOLD_MS)
      stop.current = () => finish(false)
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
      window.addEventListener('blur', onCancel)
      window.addEventListener('keydown', onKey, true)
      window.addEventListener('touchmove', onTouchMove, { passive: false })
    },
    [setDrag]
  )

  /** Swallows the click the browser sends right after a drop, so the note does not open. */
  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (!justDragged.current) return
    justDragged.current = false
    e.preventDefault()
    e.stopPropagation()
  }, [])

  return { drag, ghostRef, onPointerDown, onClickCapture }
}
