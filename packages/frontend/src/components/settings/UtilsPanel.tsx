import { useState } from 'react'
import { api, type ResaveResult } from '../../lib/api'
import { Button } from '../ui/Button'

const documents = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'document' : 'documents'}`

export function UtilsPanel() {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ResaveResult | null>(null)
  const [error, setError] = useState('')

  const resave = async () => {
    setRunning(true)
    setResult(null)
    setError('')
    try {
      setResult(await api.resaveAll())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resave documents')
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="rounded-md border border-border bg-surface p-4">
      <h3 className="font-semibold text-text">Resave all documents</h3>
      <p className="mt-1 text-sm text-text-muted">When clicked, all documents will be reformatted with the standard style and resaved. This will update the files themselves.</p>
      <Button variant="primary" className="mt-4" disabled={running} onClick={() => void resave()}>
        {running ? 'Resaving...' : 'Resave all documents'}
      </Button>

      <div role="status" className="text-sm">
        {result && (
          <p className="mt-4 text-text">
            Resaved {documents(result.resaved)}. {documents(result.unchanged)} already had the standard style.
          </p>
        )}
        {result && result.skipped.length > 0 && (
          <div className="mt-3 text-text-muted">
            <p>Left {documents(result.skipped.length)} as before:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {result.skipped.map((item) => (
                <li key={item.path} className="break-words"><span className="text-text">{item.path}</span>: {item.reason}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
    </div>
  )
}
