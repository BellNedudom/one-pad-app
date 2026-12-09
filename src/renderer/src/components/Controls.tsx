// Small reusable controls: iOS-style switch, segmented control, icon button, stepper.
import { motion } from 'motion/react'
import { useId, type ReactNode } from 'react'
import { snappy, spring } from '../lib/motion'
import { MinusIcon, PlusIcon } from './Icons'

export function Switch({
  checked,
  onChange,
  label
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <motion.span className="switch-knob" layout transition={snappy} />
    </button>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label
}: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (v: T) => void
  label: string
}) {
  const id = useId()
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.value === value && <motion.span layoutId={`seg-${id}`} className="segmented-thumb" transition={spring} />}
          <span className="segmented-label">{o.label}</span>
        </button>
      ))}
    </div>
  )
}

export function IconButton({
  label,
  onClick,
  children,
  disabled,
  active,
  danger,
  className = ''
}: {
  label: string
  onClick?: () => void
  children: ReactNode
  disabled?: boolean
  active?: boolean
  danger?: boolean
  className?: string
}) {
  return (
    <motion.button
      type="button"
      className={`icon-btn ${active ? 'active' : ''} ${danger ? 'danger' : ''} ${className}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      whileTap={disabled ? undefined : { scale: 0.86 }}
      transition={snappy}
    >
      {children}
    </motion.button>
  )
}

export function Stepper({
  value,
  min,
  max,
  onChange,
  label
}: {
  value: number
  min: number
  max: number
  onChange: (v: number) => void
  label: string
}) {
  return (
    <div className="stepper" aria-label={label}>
      <IconButton label="−" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min}>
        <MinusIcon size={14} />
      </IconButton>
      <motion.span key={value} className="stepper-value" initial={{ y: -6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={snappy}>
        {value}
      </motion.span>
      <IconButton label="+" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max}>
        <PlusIcon size={14} />
      </IconButton>
    </div>
  )
}
