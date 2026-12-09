// App settings, laid out like grouped iOS settings lists.
import { AnimatePresence, motion } from 'motion/react'
import { FONT_SIZE_MAX, FONT_SIZE_MIN } from '../../../shared/types'
import type { AppInfo, FontId, Settings } from '../../../shared/types'
import { useEscape } from '../lib/escape'
import { FONTS } from '../lib/fonts'
import { useI18n } from '../lib/i18n'
import { bouncy } from '../lib/motion'
import { shortcut } from '../lib/platform'
import { IconButton, Segmented, Stepper, Switch } from './Controls'
import { CheckIcon, FolderIcon, XIcon } from './Icons'

export function SettingsSheet({
  open,
  settings,
  info,
  lineSeedReady,
  onChange,
  onClose
}: {
  open: boolean
  settings: Settings
  info: AppInfo | null
  lineSeedReady: boolean
  onChange: (patch: Partial<Settings>) => void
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
                        missing={f.id === 'line-seed-sans-th' && !lineSeedReady}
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
                  <span className="row-hint">{t.dataHint}</span>
                  {info && <code className="data-path">{info.dataDir}</code>}
                  <motion.button type="button" className="btn plain small" whileTap={{ scale: 0.95 }} onClick={() => window.onepad.openDataFolder()}>
                    <FolderIcon size={16} /> {t.openDataFolder}
                  </motion.button>
                </div>
              </Section>

              {info && <p className="version">OnePad · {t.version(info.version)}</p>}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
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
  missing,
  onSelect
}: {
  id: FontId
  label: string
  css: string
  selected: boolean
  missing: boolean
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
      {missing && <span className="font-tile-missing">{t.fontMissing}</span>}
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
