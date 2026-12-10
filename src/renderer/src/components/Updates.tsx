// "A new version is ready": the small banner on the overview and the section in Settings.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { Settings, UpdateStatus } from '../../../shared/types'
import { useI18n } from '../lib/i18n'
import { bouncy } from '../lib/motion'
import { Switch } from './Controls'
import { DownloadIcon, XIcon } from './Icons'

const api = window.onepad

export function useUpdateStatus(): UpdateStatus {
  const [status, setStatus] = useState<UpdateStatus>({ state: 'idle' })
  useEffect(() => {
    void api.updateStatus().then(setStatus)
    return api.onUpdateStatus(setStatus)
  }, [])
  return status
}

export function UpdateBanner({ status, onInstall }: { status: UpdateStatus; onInstall: () => void }) {
  const { t } = useI18n()
  // "Later" hides the banner until the next step (or until OnePad starts again).
  const [hidden, setHidden] = useState('')
  const show = (status.state === 'available' || status.state === 'downloading' || status.state === 'ready') && hidden !== status.state
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="update-banner"
          role="status"
          initial={{ opacity: 0, height: 0, marginBottom: 0 }}
          animate={{ opacity: 1, height: 46, marginBottom: 12 }}
          exit={{ opacity: 0, height: 0, marginBottom: 0 }}
          transition={bouncy}
        >
          <DownloadIcon size={17} />
          <span>{status.state === 'ready' ? t.updateReady(status.version) : status.state === 'downloading' ? t.updateDownloading(status.percent) : t.updateAvailable(status.version)}</span>
          {status.state === 'available' && (
            <button type="button" className="btn primary small" onClick={() => void api.downloadUpdate()}>
              {status.manual ? t.openDownloadPage : t.updateNow}
            </button>
          )}
          {status.state === 'ready' && (
            <button type="button" className="btn primary small" onClick={onInstall}>
              {t.restartToUpdate}
            </button>
          )}
          <button type="button" className="icon-btn" aria-label={t.later} title={t.later} onClick={() => setHidden(status.state)}>
            <XIcon size={12} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function UpdateRows({
  status,
  settings,
  version,
  onChange,
  onInstall
}: {
  status: UpdateStatus
  settings: Settings
  version: string
  onChange: (patch: Partial<Settings>) => void
  onInstall: () => void
}) {
  const { t } = useI18n()
  const text = {
    unsupported: t.updateUnsupported,
    idle: '',
    checking: t.checkingUpdate,
    none: t.upToDate,
    available: status.state === 'available' ? t.updateAvailable(status.version) : '',
    downloading: status.state === 'downloading' ? t.updateDownloading(status.percent) : '',
    ready: status.state === 'ready' ? t.updateReady(status.version) : '',
    error: status.state === 'error' && status.during === 'download' ? t.updateDownloadFailed : t.updateCheckFailed
  }[status.state]

  return (
    <>
      <div className="settings-row">
        <div className="row-text">
          <span className="row-label">{t.version(version)}</span>
          <span className={`row-hint ${status.state === 'error' ? 'bad' : ''}`}>{text}</span>
        </div>
        {status.state === 'available' ? (
          <button type="button" className="btn primary small" onClick={() => void api.downloadUpdate()}>
            {status.manual ? t.openDownloadPage : t.updateNow}
          </button>
        ) : status.state === 'ready' ? (
          <button type="button" className="btn primary small" onClick={onInstall}>
            {t.restartToUpdate}
          </button>
        ) : (
          <button
            type="button"
            className="btn plain small"
            disabled={status.state === 'checking' || status.state === 'downloading' || status.state === 'unsupported'}
            onClick={() => void api.checkForUpdate()}
          >
            {t.checkUpdate}
          </button>
        )}
      </div>
      <div className="settings-row">
        <div className="row-text">
          <span className="row-label">{t.autoUpdate}</span>
          <span className="row-hint">{t.autoUpdateHint}</span>
        </div>
        <Switch label={t.autoUpdate} checked={settings.autoUpdate} onChange={(autoUpdate) => onChange({ autoUpdate })} />
      </div>
      <div className="settings-row">
        <span className="row-label">{t.whatsNew}</span>
        <button type="button" className="btn plain small" onClick={() => void api.openReleases()}>
          {t.openItem}
        </button>
      </div>
    </>
  )
}
