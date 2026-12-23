import { useState, type ReactNode } from 'react'
import { api, type ImagesResult } from '../../lib/api'
import { Button } from '../ui/Button'

const documents = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'document' : 'documents'}`

const images = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'image' : 'images'}`

type Entry = { path: string; note: string }

function Entries({ title, entries }: { title: string; entries: Entry[] }) {
  if (!entries.length) return null
  return (
    <div className="mt-3 text-text-muted">
      <p>{title}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {entries.map((item, index) => (
          <li key={index} className="break-words"><span className="text-text">{item.path}</span>: {item.note}</li>
        ))}
      </ul>
    </div>
  )
}

function MovedImages({ result }: { result: ImagesResult }) {
  return (
    <>
      <p className="mt-4 text-text">
        Moved {images(result.moved.length)}. Updated image links in {documents(result.written)}.
      </p>
      <Entries title="Moved:" entries={result.moved.map((item) => ({ path: item.from, note: item.to }))} />
      <Entries title="Image links left as before:" entries={result.skipped.map((item) => ({ path: item.path, note: item.reason }))} />
    </>
  )
}

/** A button that changes the whole workspace, and what it did. */
function Utility<Result>({ title, description, label, runningLabel, failure, run, children }: {
  title: string
  description: string
  label: string
  runningLabel: string
  failure: string
  run: () => Promise<Result>
  children: (result: Result) => ReactNode
}) {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')

  const start = async () => {
    setRunning(true)
    setResult(null)
    setError('')
    try {
      setResult(await run())
    } catch (err) {
      setError(err instanceof Error ? err.message : failure)
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="rounded-md border border-border bg-surface p-4">
      <h3 className="font-semibold text-text">{title}</h3>
      <p className="mt-1 text-sm text-text-muted">{description}</p>
      <Button variant="primary" className="mt-4" disabled={running} onClick={() => void start()}>
        {running ? runningLabel : label}
      </Button>
      <div role="status" className="text-sm">{result && children(result)}</div>
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
    </div>
  )
}

export function UtilsPanel() {
  return (
    <div className="space-y-4">
      <Utility
        title="Resave all documents"
        description="When clicked, images will be moved to attachments as below, and then all documents will be reformatted with the standard style and resaved. Pages without a title will get one from the file name, without the date it starts with. This will update the files themselves."
        label="Resave all documents"
        runningLabel="Resaving..."
        failure="Failed to resave documents"
        run={api.resaveAll}
      >
        {(result) => (
          <>
            <p className="mt-4 text-text">
              Resaved {documents(result.resaved)}. {documents(result.unchanged)} already had the standard style.
            </p>
            <Entries title={`Left ${documents(result.skipped.length)} as before:`} entries={result.skipped.map((item) => ({ path: item.path, note: item.reason }))} />
            <MovedImages result={result.images} />
          </>
        )}
      </Utility>
      <Utility
        title="Move images to attachments"
        description="When clicked, images that lie next to documents will be moved to the attachments of their pages, and the links to them will be updated. Links to uploaded images in the old format, /api/attachments/..., will become relative. New images are moved on their own a few seconds after they are added."
        label="Move images"
        runningLabel="Moving..."
        failure="Failed to move images"
        run={api.moveAllImages}
      >
        {(result) => <MovedImages result={result} />}
      </Utility>
    </div>
  )
}
