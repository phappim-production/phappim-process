import { useEffect, useState } from 'react'
import { signMockups } from './mockups'

export function useSignedPhotos(paths: readonly string[]): ReadonlyMap<string, string> {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map())
  const key = paths.join('|')
  useEffect(() => {
    let alive = true
    const list = key ? key.split('|') : []
    if (list.length) void signMockups(list).then(u => { if (alive) setUrls(u) })
    return () => { alive = false }
  }, [key])
  return urls
}
