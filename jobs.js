import { trackProductEvent } from './telemetry.js'
// One active request per worker. Supersession terminates synchronous CPU work.
export function createQueue(start) {
  let worker,
    pending,
    serial = 0
  function stop(
    reason = new DOMException(
      'Cancelled. No pending changes applied.',
      'AbortError',
    ),
  ) {
    worker?.terminate()
    worker = null
    pending?.reject(reason)
    pending = null
  }
  function run(message, onProgress = () => {}) {
    if (pending) stop(new DOMException('Superseded', 'AbortError'))
    return new Promise((resolve, reject) => {
      worker ??= start()
      const job = { resolve, reject }
      pending = job
      worker.onerror = worker.onmessageerror = () => {
        if (pending === job) {
          trackProductEvent('worker_failed')
          stop(new Error('Worker unavailable. Retry or use a smaller file.'))
        }
      }
      worker.onmessage = ({ data }) => {
        if (pending !== job) return
        if (data.progress) {
          onProgress(data.progress)
          return
        }
        pending = null
        if (data.error) reject(new Error(data.error))
        else resolve(data.value)
      }
      try {
        worker.postMessage({ ...message, id: ++serial })
      } catch (error) {
        stop(error)
      }
    })
  }
  return {
    run,
    stop,
    cancelPending() {
      if (pending) stop(new DOMException('Superseded', 'AbortError'))
    },
  }
}

const queue = createQueue(
  () => new Worker('./cleaning-worker.js', { type: 'module' }),
)
let sequence = 0
export function dispose() {
  queue.stop()
}
export async function processLocal(state, action, options = {}) {
  if (action === 'load') cancelPending()
  const session = action === 'load' ? ++sequence : state.session
  const dialog = document.createElement('dialog')
  dialog.className = 'job-progress'
  dialog.setAttribute('aria-label', 'Local processing')
  dialog.innerHTML =
    '<p role="status">Processing locally…</p><small>Cancel to stop this task. Your approved data stays intact.</small><progress aria-label="Processing"></progress><button class="secondary-btn" id="cancel-job">Cancel</button>'
  const cancel = () => queue.stop()
  dialog.querySelector('button').onclick = cancel
  dialog.oncancel = cancel
  // Avoid a flash on brief actions. Search keeps focus while processing.
  const timer = setTimeout(() => {
    document.body.append(dialog)
    if (action === 'table') dialog.show()
    else dialog.showModal()
  }, 120)
  try {
    const value = await queue.run(
      {
        session,
        file: state.file,
        revision: state.data?.id ?? 0,
        operations: state.operations,
        action,
        ...options,
      },
      (label) => (dialog.querySelector('p').textContent = label + '…'),
    )
    return action === 'load' ? { ...value, session } : value
  } finally {
    clearTimeout(timer)
    dialog.close()
    dialog.remove()
  }
}
export function cancelPending() {
  queue.cancelPending()
}
