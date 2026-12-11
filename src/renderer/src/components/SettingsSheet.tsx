// App settings, laid out like grouped iOS settings lists.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { FONT_SIZE_MAX, FONT_SIZE_MIN, QUICK_SHORTCUTS, RELOCK_CHOICES } from '../../../shared/types'
import type { AppInfo, FontId, Settings, UpdateStatus } from '../../../shared/types'
import { useEscape } from '../lib/escape'
import { FONTS } from '../lib/fonts'
import { useI18n } from '../lib/i18n'
import { bouncy } from '../lib/motion'
import { acceleratorLabel, isWin, isMac, shortcut } from '../lib/platform'
import { IconButton, Segmented, Stepper, Switch } from './Controls'
import { Dialog } from './Dialog'
import { UpdateRows } from './Updates'
import { CheckIcon, FolderIcon, XIcon } from './Icons'

export function SettingsSheet({
  open,
  settings,
  info,
  onChange,
  onNewRecoveryKey,
  onBackup,
  onImport,
  update,
  onInstallUpdate,
  onClose
}: {
  open: boolean
  settings: Settings
  info: AppInfo | null
  onChange: (patch: Partial<Settings>) => void
  onNewRecoveryKey: () => void
  onBackup: () => void
  onImport: () => void
  update: UpdateStatus
  onInstallUpdate: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  useEscape(onClose, open)

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            className="settings-sheet glass-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t.settings}
            initial={{ opacity: 0, y: 40, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.96, transition: { duration: 0.18 } }}
            transition={bouncy}
          >
            <div className="sheet-header">
              <h2>{t.settings}</h2>
              <IconButton label={t.done} onClick={onClose}>
                <XIcon size={16} />
              </IconButton>
            </div>

            <div className="sheet-scroll">
              <Section title={t.appearance}>
                <Row label={t.language}>
                  <Segmented
                    label={t.language}
                    value={settings.language}
                    onChange={(language) => onChange({ language })}
                    options={[
                      { value: 'th', label: 'ไทย' },
                      { value: 'en', label: 'English' }
                    ]}
                  />
                </Row>
                <Row label={t.theme}>
                  <Segmented
                    label={t.theme}
                    value={settings.theme}
                    onChange={(theme) => onChange({ theme })}
                    options={[
                      { value: 'system', label: t.themeSystem },
                      { value: 'light', label: t.themeLight },
                      { value: 'dark', label: t.themeDark }
                    ]}
                  />
                </Row>
              </Section>

              <Section title={t.writing}>
                <div className="settings-row column">
                  <span className="row-label">{t.defaultFont}</span>
                  <div className="font-grid">
                    {FONTS.map((f) => (
                      <FontTile
                        key={f.id}
                        id={f.id}
                        label={f.label}
                        css={f.css}
                        selected={settings.fontFamily === f.id}
                        onSelect={(fontFamily) => onChange({ fontFamily })}
                      />
                    ))}
                  </div>
                </div>
                <Row label={t.defaultFontSize}>
                  <Stepper
                    label={t.defaultFontSize}
                    value={settings.fontSize}
                    min={FONT_SIZE_MIN}
                    max={FONT_SIZE_MAX}
                    onChange={(fontSize) => onChange({ fontSize })}
                  />
                </Row>
                <Row label={t.autoSave} hint={t.autoSaveHint(shortcut('S'))}>
                  <Switch label={t.autoSave} checked={settings.autoSave} onChange={(autoSave) => onChange({ autoSave })} />
                </Row>
              </Section>

              <Section title={t.security}>
                <div className="settings-row column">
                  <div className="row-text">
                    <span className="row-label">{t.relockAfter}</span>
                    <span className="row-hint">{settings.relockAfter ? t.relockHint : t.relockHintClose}</span>
                  </div>
                  <Segmented
                    label={t.relockAfter}
                    value={String(settings.relockAfter)}
                    onChange={(v) => onChange({ relockAfter: Number(v) })}
                    options={RELOCK_CHOICES.map((n) => ({ value: String(n), label: t.minutes(n) }))}
                  />
                </div>
                <RecoveryRow onNew={onNewRecoveryKey} />
              </Section>

              <Section title={t.quickNote}>
                <QuickShortcutRow settings={settings} onChange={onChange} />
                <Row label={t.keepInTray} hint={t.keepInTrayHint}>
                  <Switch label={t.keepInTray} checked={settings.keepInTray} onChange={(keepInTray) => onChange({ keepInTray })} />
                </Row>
                {(isWin || isMac) && (
                  <Row label={t.launchAtLogin}>
                    <Switch label={t.launchAtLogin} checked={settings.launchAtLogin} onChange={(launchAtLogin) => onChange({ launchAtLogin })} />
                  </Row>
                )}
              </Section>

              <Section title={t.window}>
                <Row label={t.alwaysOnTop} hint={t.alwaysOnTopHint}>
                  <Switch label={t.alwaysOnTop} checked={settings.alwaysOnTop} onChange={(alwaysOnTop) => onChange({ alwaysOnTop })} />
                </Row>
              </Section>

              <Section title={t.shortcuts}>
                <Shortcut label={t.shortcutNew} keys={shortcut('N')} />
                <Shortcut label={t.shortcutSave} keys={shortcut('S')} />
                <Shortcut label={t.shortcutFind} keys={shortcut('F')} />
                <Shortcut label={t.shortcutBack} keys="Esc" />
              </Section>

              <Section title={t.data}>
                <div className="settings-row column">
                  <span className="row-hint">{t.backupHint}</span>
                  <div className="button-row">
                    <button type="button" className="btn plain small" onClick={onBackup}>
                      {t.backupNow}
                    </button>
                    <button type="button" className="btn plain small" onClick={onImport}>
                      {t.importNow}
                    </button>
                  </div>
                </div>
                <div className="settings-row column">
                  <span className="row-hint">{t.dataHint}</span>
                  {info && <code className="data-path">{info.dataDir}</code>}
                  <motion.button type="button" className="btn plain small" whileTap={{ scale: 0.95 }} onClick={() => window.onepad.openDataFolder()}>
                    <FolderIcon size={16} /> {t.openDataFolder}
                  </motion.button>
                </div>
              </Section>

              {info && (
                <Section title={t.updates}>
                  <UpdateRows status={update} settings={settings} version={info.version} onChange={onChange} onInstall={onInstallUpdate} />
                </Section>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function QuickShortcutRow({ settings, onChange }: { settings: Settings; onChange: (patch: Partial<Settings>) => void }) {
  const { t } = useI18n()
  const [works, setWorks] = useState(true)
  useEffect(() => {
    // Ask a moment later: the main process registers the shortcut when the setting arrives.
    const id = setTimeout(() => void window.onepad.quickShortcutWorks().then(setWorks), 250)
    return () => clearTimeout(id)
  }, [settings.quickShortcut])
  return (
    <div className="settings-row column">
      <div className="row-text">
        <span className="row-label">{t.quickShortcut}</span>
        <span className={`row-hint ${works ? '' : 'bad'}`}>{!works ? t.quickShortcutTaken : settings.keepInTray ? t.quickShortcutHint : t.quickShortcutHintOpen}</span>
      </div>
      <Segmented
        label={t.quickShortcut}
        value={settings.quickShortcut}
        onChange={(quickShortcut) => onChange({ quickShortcut })}
        options={QUICK_SHORTCUTS.map((s) => ({ value: s, label: s ? acceleratorLabel(s) : t.off }))}
      />
    </div>
  )
}

function RecoveryRow({ onNew }: { onNew: () => void }) {
  const { t } = useI18n()
  const [exists, setExists] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    void window.onepad.lockStatus().then((s) => setExists(s.hasRecoveryKey))
  }, [])
  return (
    <Row label={t.recoveryRow} hint={exists ? t.recoveryRowHint : t.recoveryRowNone}>
      {exists && (
        <button type="button" className="btn plain small" onClick={() => setConfirm(true)}>
          {t.makeNewKey}
        </button>
      )}
      <Dialog
        open={confirm}
        title={t.newKeyTitle}
        body={t.newKeyBody}
        onDismiss={() => setConfirm(false)}
        actions={[
          { label: t.cancel, onClick: () => setConfirm(false) },
          {
            label: t.makeNewKey,
            kind: 'primary',
            onClick: () => {
              setConfirm(false)
              onNew()
            }
          }
        ]}
      />
    </Row>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      <div className="settings-group">{children}</div>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="settings-row">
      <div className="row-text">
        <span className="row-label">{label}</span>
        {hint && <span className="row-hint">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

function Shortcut({ label, keys }: { label: string; keys: string }) {
  return (
    <div className="settings-row">
      <span className="row-label">{label}</span>
      <kbd>{keys}</kbd>
    </div>
  )
}

function FontTile({
  id,
  label,
  css,
  selected,
  onSelect
}: {
  id: FontId
  label: string
  css: string
  selected: boolean
  onSelect: (id: FontId) => void
}) {
  const { t } = useI18n()
  return (
    <motion.button
      type="button"
      className={`font-tile ${selected ? 'selected' : ''}`}
      onClick={() => onSelect(id)}
      whileTap={{ scale: 0.96 }}
      style={{ fontFamily: css }}
    >
      <span className="font-tile-sample">กขค Aa</span>
      <span className="font-tile-name">{label}</span>
      <AnimatePresence>
        {selected && (
          <motion.span className="font-tile-check" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={bouncy}>
            <CheckIcon size={12} />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  )
}
