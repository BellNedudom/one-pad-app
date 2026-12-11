// Everything about locked notes and folders: setting a lock, unlocking, "forgot code", and the recovery key.
import { AnimatePresence, motion, useAnimationControls } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { HINT_MAX, hintGivesAway, PASSWORD_MIN, PIN_MAX, PIN_MIN } from '../../../shared/types'
import type { DeviceAuth, Folder, LockKind, LockOptions, LockStatus, Note, NoteLock, UnlockFailure, UnlockWay } from '../../../shared/types'
import { useEscape } from '../lib/escape'
import { useI18n, type Strings } from '../lib/i18n'
import { bouncy, snappy } from '../lib/motion'
import { cardText } from '../lib/text'
import { Segmented, Switch } from './Controls'
import { Dialog } from './Dialog'
import { CheckIcon, EyeIcon, KeyIcon, LockIcon, ShieldIcon } from './Icons'

const api = window.onepad

const deviceName = (device: DeviceAuth | null, t: Strings) =>
  device === 'touch-id' || (device === null && api.platform === 'darwin') ? t.touchId : 'Windows Hello'

const codeOk = (kind: LockKind, code: string) =>
  kind === 'pin' ? code.length >= PIN_MIN && code.length <= PIN_MAX : code.length >= PASSWORD_MIN

/** A glass panel in the middle of the window. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEscape(onClose)
  return (
    <motion.div
      className="scrim"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        className="lock-sheet glass-panel"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        initial={{ opacity: 0, y: 30, scale: 0.9 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 16, scale: 0.95, transition: { duration: 0.15 } }}
        transition={bouncy}
      >
        {children}
      </motion.div>
    </motion.div>
  )
}

/** The padlock at the top; its shackle springs open when the note unlocks. */
function Padlock({ open }: { open: boolean }) {
  return (
    <motion.div className={`padlock ${open ? 'open' : ''}`} animate={{ scale: open ? [1, 1.18, 1] : 1 }} transition={{ duration: 0.4 }}>
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <motion.path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" style={{ originX: 1, originY: 1 }} animate={open ? { y: -2, rotate: 22 } : { y: 0, rotate: 0 }} transition={bouncy} />
        <rect x="5" y="10.5" width="14" height="9.5" rx="2.8" fill="currentColor" stroke="none" />
      </svg>
    </motion.div>
  )
}

/** PIN or password input. PIN digits work even while a Thai keyboard layout is active. */
function CodeField({
  kind,
  value,
  onChange,
  onEnter,
  label,
  autoFocus,
  disabled
}: {
  kind: LockKind
  value: string
  onChange: (v: string) => void
  onEnter?: () => void
  label: string
  autoFocus?: boolean
  disabled?: boolean
}) {
  const { t } = useI18n()
  const [visible, setVisible] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!autoFocus || disabled) return
    const id = setTimeout(() => input.current?.focus(), 60)
    return () => clearTimeout(id)
  }, [autoFocus, disabled, kind])

  return (
    <div className={`code-field ${kind}`}>
      <input
        ref={input}
        type={visible ? 'text' : 'password'}
        inputMode={kind === 'pin' ? 'numeric' : undefined}
        maxLength={kind === 'pin' ? PIN_MAX : 200}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={label}
        aria-label={label}
        disabled={disabled}
        onChange={(e) => onChange(kind === 'pin' ? e.target.value.replace(/\D/g, '') : e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            return onEnter?.()
          }
          const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1]
          if (kind === 'pin' && digit && !/^\d$/.test(e.key) && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault()
            onChange((value + digit).slice(0, PIN_MAX))
          }
        }}
      />
      <button type="button" className={`eye ${visible ? 'on' : ''}`} aria-label={t.showCode} title={t.showCode} onClick={() => setVisible((v) => !v)} tabIndex={-1}>
        <EyeIcon size={17} />
      </button>
    </div>
  )
}

/** Choose PIN/password and type it twice. */
function NewCode({ onSubmit, children, submitLabel, onCancel, cancelLabel }: {
  onSubmit: (kind: LockKind, code: string, hint: string) => Promise<void>
  children?: ReactNode
  submitLabel: string
  onCancel: () => void
  cancelLabel: string
}) {
  const { t } = useI18n()
  const [kind, setKind] = useState<LockKind>('pin')
  const [code, setCode] = useState('')
  const [again, setAgain] = useState('')
  const [hint, setHint] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ready = codeOk(kind, code) && again.length > 0

  const submit = async () => {
    if (busy) return
    if (!codeOk(kind, code)) return setError(kind === 'pin' ? t.pinRule : t.passwordRule)
    if (code !== again) return setError(t.codesDiffer)
    if (hintGivesAway(hint, code)) return setError(t.hintHasCode)
    setBusy(true)
    setError(null)
    try {
      await onSubmit(kind, code, hint)
    } catch (e) {
      console.error(e)
      setError(t.actionFailed)
      setBusy(false)
    }
  }
  const change = (set: (v: string) => void) => (v: string) => {
    set(v)
    setError(null)
  }

  return (
    <>
      <Segmented
        label={t.lockKind}
        value={kind}
        onChange={(k) => {
          setKind(k)
          setCode('')
          setAgain('')
          setError(null)
        }}
        options={[
          { value: 'pin', label: 'PIN' },
          { value: 'password', label: t.password }
        ]}
      />
      <div className="code-fields">
        <CodeField key={`${kind}1`} kind={kind} value={code} onChange={change(setCode)} onEnter={submit} label={kind === 'pin' ? t.newPin : t.newPassword} autoFocus />
        <CodeField key={`${kind}2`} kind={kind} value={again} onChange={change(setAgain)} onEnter={submit} label={t.codeAgain} />
        <input
          className="text-field hint"
          value={hint}
          maxLength={HINT_MAX}
          placeholder={t.hintPlaceholder}
          aria-label={t.hintPlaceholder}
          title={t.hintExplain}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => change(setHint)(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit()
          }}
        />
      </div>
      <p className={`lock-note ${error ? 'error' : ''}`}>{error ?? (hint ? t.hintExplain : kind === 'pin' ? t.pinHint : t.passwordHint)}</p>
      {children}
      <div className="dialog-actions">
        <button type="button" className="btn plain" onClick={onCancel}>
          {cancelLabel}
        </button>
        <button type="button" className="btn primary" onClick={() => void submit()} disabled={!ready || busy}>
          {busy ? t.working : submitLabel}
        </button>
      </div>
    </>
  )
}

// ---------- unlocking ----------

type LockInfo = Pick<NoteLock, 'kind' | 'hint' | 'device' | 'recovery'>

/** Something that can be unlocked: a note, or a folder. `T` is what it gives when it opens. */
export interface LockTarget<T> {
  name: string
  lock: LockInfo
  folder: boolean
  open: (way: UnlockWay) => Promise<{ ok: true; value: T } | UnlockFailure>
  relock: () => Promise<void>
  /** Returns the changed note, or nothing if what was opened is still right. */
  changeCode: (kind: LockKind, code: string, hint: string) => Promise<T | void>
}

export const noteTarget = (note: Note, t: Strings): LockTarget<Note> => ({
  name: cardText(note, t).title,
  lock: note.lock!,
  folder: false,
  open: async (way) => {
    const r = await api.unlockNote(note.id, way)
    return r.ok ? { ok: true, value: r.note } : r
  },
  relock: () => api.relockNote(note.id),
  changeCode: (kind, code, hint) => api.changeCode(note.id, kind, code, hint)
})

export const folderTarget = (folder: Folder, t: Strings): LockTarget<Note[]> => ({
  name: folder.name || t.folder,
  lock: folder.lock!,
  folder: true,
  open: async (way) => {
    const r = await api.unlockFolder(folder.id, way)
    return r.ok ? { ok: true, value: r.notes } : r
  },
  relock: () => api.relockFolder(folder.id),
  changeCode: (kind, code, hint) => api.changeFolderCode(folder.id, kind, code, hint)
})

export function UnlockSheet<T>({
  target,
  onUnlocked,
  onClose,
  closeOnUnlock
}: {
  target: LockTarget<T>
  /** Called with the readable note(s). The sheet has played its opening animation by then. */
  onUnlocked: (value: T) => void
  onClose: () => void
  /** Skip the "choose a new code" step (used when several notes are unlocked in a row). */
  closeOnUnlock?: boolean
}) {
  const { t } = useI18n()
  const [step, setStep] = useState<'code' | 'forgot' | 'new-code'>('code')
  const [code, setCode] = useState('')
  const [recovery, setRecovery] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [wait, setWait] = useState(0)
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState<{ value: T } | null>(null)
  const shake = useAnimationControls()
  const { lock } = target
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (wait <= 0) return
    const id = setTimeout(() => setWait((s) => s - 1), 1000)
    return () => clearTimeout(id)
  }, [wait])

  const finish = (value: T) => setTimeout(() => onUnlocked(value), 340)

  const attempt = async (way: UnlockWay, wrongText: string, viaForgot: boolean) => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    let result: { ok: true; value: T } | UnlockFailure
    try {
      result = await target.open(way)
    } catch (e) {
      console.error(e)
      result = { ok: false, reason: 'unavailable' }
    }
    if (!alive.current) {
      if (result.ok) void target.relock() // closed while waiting
      return
    }
    setBusy(false)
    if (result.ok) {
      setOpened({ value: result.value })
      if (viaForgot && !closeOnUnlock) setStep('new-code')
      else finish(result.value)
      return
    }
    if (result.reason === 'cancelled') return
    if (result.reason === 'wait') {
      setWait(result.seconds)
      setCode('')
    } else setMessage(result.reason === 'wrong' ? wrongText : t.deviceUnavailable)
    if (result.reason === 'wrong') setCode('')
    void shake.start({ x: [0, -12, 11, -8, 6, -3, 0], transition: { duration: 0.42 } })
  }

  const tryCode = () => {
    if (codeOk(lock.kind, code) && wait <= 0) void attempt({ code }, lock.kind === 'pin' ? t.wrongPin : t.wrongPassword, false)
  }
  // Unlocked through "forgot code" and then dismissed: it is open, so just show it.
  const close = () => (opened ? finish(opened.value) : onClose())

  return (
    <Sheet label={t.unlockTitle} onClose={close}>
      <motion.div animate={shake}>
        <Padlock open={opened !== null} />
        <h2>{step === 'new-code' ? t.setNewCode : step === 'forgot' ? t.forgotTitle : target.name}</h2>

        {step === 'code' && (
          <>
            <p className="lock-sub">{lock.kind === 'pin' ? t.enterPin(target.folder) : t.enterPassword(target.folder)}</p>
            <CodeField kind={lock.kind} value={code} onChange={setCode} onEnter={tryCode} label={lock.hint ?? (lock.kind === 'pin' ? 'PIN' : t.password)} autoFocus disabled={wait > 0 || opened !== null} />
            <p className="lock-note error" role="alert">
              {wait > 0 ? t.waitSeconds(wait) : message}
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn plain" onClick={close}>
                {t.cancel}
              </button>
              <button type="button" className="btn primary" onClick={tryCode} disabled={busy || wait > 0 || opened !== null || !codeOk(lock.kind, code)}>
                {busy ? t.working : t.unlock}
              </button>
            </div>
            <button
              type="button"
              className="link-btn center"
              onClick={() => {
                setMessage(null)
                setStep('forgot')
              }}
            >
              {t.forgotCode}
            </button>
          </>
        )}

        {step === 'forgot' && (
          <>
            {!lock.device && !lock.recovery && <p className="lock-warning">{t.cannotRecover}</p>}
            {lock.device && (
              <button
                type="button"
                className="btn primary wide"
                disabled={busy}
                onClick={() => void attempt({ device: true }, t.actionFailed, true)}
              >
                <ShieldIcon size={18} /> {busy ? t.working : t.confirmWith(deviceName(null, t))}
              </button>
            )}
            {lock.device && lock.recovery && <div className="or">{t.or}</div>}
            {lock.recovery && (
              <form
                className="recovery-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (recovery.trim()) void attempt({ recovery }, t.wrongRecovery, true)
                }}
              >
                <input
                  className="text-field mono"
                  value={recovery}
                  onChange={(e) => setRecovery(e.target.value)}
                  placeholder="XXXX-XXXX-XXXX-…"
                  aria-label="Recovery Key"
                  spellCheck={false}
                  autoComplete="off"
                />
                <button type="submit" className="btn plain wide" disabled={busy || !recovery.trim()}>
                  <KeyIcon size={17} /> {t.useRecoveryKey}
                </button>
              </form>
            )}
            <p className="lock-note error" role="alert">
              {message}
            </p>
            <button
              type="button"
              className="link-btn center"
              onClick={() => {
                setMessage(null)
                setStep('code')
              }}
            >
              {t.backToCode}
            </button>
          </>
        )}

        {step === 'new-code' && (
          <NewCode
            submitLabel={t.saveNewCode}
            cancelLabel={t.later}
            onCancel={close}
            onSubmit={async (kind, newCode, hint) => {
              const changed = await target.changeCode(kind, newCode, hint)
              finish(changed ?? opened!.value)
            }}
          />
        )}
      </motion.div>
    </Sheet>
  )
}

// ---------- setting up and changing a lock ----------

function ToggleRow({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className={`settings-row ${disabled ? 'disabled' : ''}`}>
      <div className="row-text">
        <span className="row-label">{label}</span>
        {hint && <span className="row-hint">{hint}</span>}
      </div>
      <Switch label={label} checked={checked && !disabled} onChange={(v) => !disabled && onChange(v)} />
    </div>
  )
}

function LockOptionRows({
  status,
  device,
  recovery,
  showTitle,
  onChange
}: {
  status: LockStatus | null
  device: boolean
  recovery: boolean
  /** Left out for a folder: its name is always readable. */
  showTitle?: boolean
  onChange: (patch: { device?: boolean; recovery?: boolean; showTitle?: boolean }) => void
}) {
  const { t } = useI18n()
  const name = deviceName(status?.device ?? null, t)
  const deviceOff = status !== null && status.device === null
  return (
    <>
      <div className="settings-group">
        <ToggleRow
          label={t.useDevice(name)}
          hint={status === null ? t.checking : deviceOff ? t.deviceNotSetUp(name) : t.deviceHint}
          checked={device}
          disabled={deviceOff}
          onChange={(v) => onChange({ device: v })}
        />
        <ToggleRow
          label={t.useRecovery}
          hint={status?.hasRecoveryKey ? t.recoveryHintExisting : t.recoveryHintNew}
          checked={recovery}
          onChange={(v) => onChange({ recovery: v })}
        />
        {showTitle !== undefined && <ToggleRow label={t.showTitleOnCard} hint={t.showTitleHint} checked={showTitle} onChange={(v) => onChange({ showTitle: v })} />}
      </div>
      <AnimatePresence>
        {(!device || deviceOff) && !recovery && (
          <motion.p className="lock-warning" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={snappy}>
            {t.noRecoveryWarning}
          </motion.p>
        )}
      </AnimatePresence>
    </>
  )
}

const useLockStatus = () => {
  const [status, setStatus] = useState<LockStatus | null>(null)
  useEffect(() => {
    let alive = true
    api.lockStatus().then((s) => alive && setStatus(s))
    return () => {
      alive = false
    }
  }, [])
  return status
}

export function SetLockSheet({
  folder = false,
  onSubmit,
  onClose
}: {
  folder?: boolean
  /** Does the locking. If it fails, the sheet stays open and says so. */
  onSubmit: (options: LockOptions) => Promise<void>
  onClose: () => void
}) {
  const { t } = useI18n()
  const status = useLockStatus()
  const [options, setOptions] = useState({ device: true, recovery: true, showTitle: true })
  const label = folder ? t.lockFolder : t.lockNote
  return (
    <Sheet label={label} onClose={onClose}>
      <Padlock open={false} />
      <h2>{label}</h2>
      <p className="lock-sub">{folder ? t.lockFolderIntro : t.lockIntro}</p>
      <NewCode
        submitLabel={label}
        cancelLabel={t.cancel}
        onCancel={onClose}
        onSubmit={(kind, code, hint) => onSubmit({ kind, code, hint, ...options })}
      >
        <LockOptionRows status={status} {...options} showTitle={folder ? undefined : options.showTitle} onChange={(p) => setOptions((o) => ({ ...o, ...p }))} />
      </NewCode>
    </Sheet>
  )
}

export function ManageLockSheet({
  lock,
  showTitle,
  folder = false,
  onUpdate,
  onChangeCode,
  onRemove,
  onLockNow,
  onClose
}: {
  lock: LockInfo
  /** Only for a note. */
  showTitle?: boolean
  folder?: boolean
  onUpdate: (patch: { device?: boolean; recovery?: boolean; showTitle?: boolean }) => Promise<void>
  onChangeCode: (kind: LockKind, code: string, hint: string) => Promise<void>
  onRemove: () => Promise<void>
  onLockNow: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const status = useLockStatus()
  const [changing, setChanging] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const run = async (job: () => Promise<void>) => {
    setMessage(null)
    try {
      await job()
    } catch (e) {
      console.error(e)
      setMessage({ text: t.actionFailed, error: true })
    }
  }

  if (changing) {
    return (
      <Sheet label={t.changeCode} onClose={() => setChanging(false)}>
        <Padlock open />
        <h2>{t.changeCode}</h2>
        <NewCode
          submitLabel={t.saveNewCode}
          cancelLabel={t.cancel}
          onCancel={() => setChanging(false)}
          onSubmit={async (kind, code, hint) => {
            await onChangeCode(kind, code, hint)
            setMessage({ text: t.codeChanged, error: false })
            setChanging(false)
          }}
        />
      </Sheet>
    )
  }

  return (
    <Sheet label={t.lockSettings} onClose={onClose}>
      <Padlock open />
      <h2>{t.lockSettings}</h2>
      <p className="lock-sub">{t.lockedWith(lock.kind === 'pin' ? 'PIN' : t.password, folder)}</p>
      <LockOptionRows
        status={status}
        device={lock.device}
        recovery={lock.recovery}
        showTitle={showTitle}
        onChange={(patch) => void run(() => onUpdate(patch))}
      />
      <p className={`lock-note ${message?.error ? 'error' : 'good'}`}>{message?.text}</p>
      <div className="dialog-actions">
        <button type="button" className="btn plain" onClick={() => setChanging(true)}>
          {t.changeCode}
        </button>
        <button type="button" className="btn danger" onClick={() => setConfirmRemove(true)}>
          {t.removeLock}
        </button>
        <button type="button" className="btn primary span" onClick={onLockNow}>
          <LockIcon size={16} /> {t.lockNow}
        </button>
      </div>
      <Dialog
        open={confirmRemove}
        title={t.removeLockTitle}
        body={folder ? t.removeFolderLockBody : t.removeLockBody}
        onDismiss={() => setConfirmRemove(false)}
        actions={[
          { label: t.cancel, onClick: () => setConfirmRemove(false) },
          {
            label: t.removeLock,
            kind: 'danger',
            onClick: () => {
              setConfirmRemove(false)
              void run(async () => {
                await onRemove()
                onClose()
              })
            }
          }
        ]}
      />
    </Sheet>
  )
}

// ---------- recovery key ----------

/** Shows a new recovery key. This is the only time it can be seen. */
export function RecoveryKeyDialog({ text, onDone }: { text: string | null; onDone: () => void }) {
  return <AnimatePresence>{text && <RecoveryKeyPanel key={text} text={text} onDone={onDone} />}</AnimatePresence>
}

function RecoveryKeyPanel({ text, onDone }: { text: string; onDone: () => void }) {
  const { t } = useI18n()
  const [kept, setKept] = useState<'copied' | 'saved' | null>(null)
  const [nudge, setNudge] = useState(false)
  return (
    <div className="recovery-layer">
      {/* Clicking outside or pressing Esc must not throw the key away by accident. */}
      <Sheet label="Recovery Key" onClose={() => setNudge(true)}>
        <div className="padlock key">
          <KeyIcon size={28} />
        </div>
        <h2>{t.recoveryTitle}</h2>
        <p className="lock-sub">{t.recoveryBody}</p>
        <code className="recovery-key">{text}</code>
        <div className="dialog-actions">
          <button type="button" className="btn plain" onClick={() => void api.copyText(text).then(() => setKept('copied'))}>
            {kept === 'copied' && <CheckIcon size={14} />} {kept === 'copied' ? t.copied : t.copy}
          </button>
          <button
            type="button"
            className="btn plain"
            onClick={() => void api.saveRecoveryFile(t.recoveryFile(text)).then((ok) => ok && setKept('saved'), () => setNudge(true))}
          >
            {kept === 'saved' && <CheckIcon size={14} />} {kept === 'saved' ? t.savedFile : t.saveAsFile}
          </button>
          <motion.button type="button" className="btn primary span" onClick={onDone} animate={nudge ? { scale: [1, 1.04, 1] } : {}}>
            {t.recoveryKept}
          </motion.button>
        </div>
        <p className="lock-note">{t.recoveryWhere}</p>
      </Sheet>
    </div>
  )
}
