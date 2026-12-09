// A stack of "what Esc should close". The top-most open layer (dialog, popover,
// editor) handles Esc; layers underneath are left alone.
import { useEffect, useRef } from 'react'

type Handler = () => void
const stack: { current: Handler }[] = []

export function useEscape(handler: Handler, active = true): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    if (!active) return
    const entry = ref
    stack.push(entry)
    return () => {
      const i = stack.lastIndexOf(entry)
      if (i >= 0) stack.splice(i, 1)
    }
  }, [active])
}

export function handleEscape(): boolean {
  const top = stack[stack.length - 1]
  if (!top) return false
  top.current()
  return true
}
