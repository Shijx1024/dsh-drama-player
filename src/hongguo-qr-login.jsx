import React, { useEffect, useState } from 'react'
import { ICheck, IRefresh } from './hghub-icons.jsx'

const active = new Set(['waiting', 'scanned'])
const messages = {
  loading: 'hongguoQrLoading', waiting: 'hongguoQrWaiting', scanned: 'hongguoQrScanned',
  expired: 'hongguoQrExpired', cancelled: 'hongguoQrCancelled', failed: 'hongguoQrRejected',
}

export function HongguoQrLogin({ account, onLogin, t }) {
  const [generation, setGeneration] = useState(0)
  const [view, setView] = useState({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    let id
    let timer
    const cancel = () => {
      if (id) {
        void account({ operation: 'account-qr-cancel', id }).catch(() => {})
        id = undefined
      }
    }

    function update(result) {
      if (controller.signal.aborted) return
      if (result.status === 'confirmed') {
        id = undefined
        onLogin(result.account)
        return
      }
      setView(previous => ({
        status: result.status,
        image: result.status === 'waiting' ? result.imageDataUrl ?? previous.image : previous.image,
      }))
      if (active.has(result.status)) {
        timer = setTimeout(poll, result.pollAfterMs)
      } else {
        id = undefined
      }
    }

    function failed(error) {
      cancel()
      if (!controller.signal.aborted) setView({ status: 'failed', error: error.message })
    }

    async function poll() {
      try { update(await account({ operation: 'account-qr-status', id }, controller.signal)) }
      catch (error) { failed(error) }
    }

    setView({ status: 'loading' })
    // Let creation return its ID even if the panel closes before the reply.
    account({ operation: 'account-qr-start' }).then(result => {
      id = result.id
      if (controller.signal.aborted) cancel()
      else update(result)
    }, failed)
    return () => {
      controller.abort()
      clearTimeout(timer)
      cancel()
    }
  }, [account, generation, onLogin])

  return <div className="djp-qr-login">
    <div className="djp-qr-frame" data-state={view.status}>
      {view.status === 'waiting' && view.image ? <img className="djp-qr-code" src={view.image}
        alt={t('hongguoQrImage')} draggable={false} /> :
        <span className="djp-qr-placeholder" aria-hidden="true">{view.status === 'scanned' ? <ICheck size={30} /> : <IRefresh size={24} />}</span>}
    </div>
    <p className={view.error ? 'djp-history-feedback' : 'djp-account-notice djp-status'}
      role={view.error ? 'alert' : 'status'}>{t(view.error || messages[view.status])}</p>
    {view.status !== 'loading' && <button type="button" className="djp-text-button"
      onClick={() => setGeneration(value => value + 1)}><IRefresh size={15} />{t('hongguoQrRefresh')}</button>}
  </div>
}
