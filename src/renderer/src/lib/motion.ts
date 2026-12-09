// Spring presets used everywhere, so the whole app moves with one feel.
import type { Transition } from 'motion/react'

export const spring: Transition = { type: 'spring', stiffness: 420, damping: 34, mass: 0.9 }
export const softSpring: Transition = { type: 'spring', stiffness: 260, damping: 30 }
export const snappy: Transition = { type: 'spring', stiffness: 600, damping: 38 }
export const bouncy: Transition = { type: 'spring', stiffness: 520, damping: 24 }
