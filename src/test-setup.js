import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// jsdom implements neither; the gallery's infinite scroll and scroll
// restoration only need them to exist.
globalThis.IntersectionObserver = class {
  observe() {}
  disconnect() {}
}
window.scrollTo = () => {}
window.scrollBy = () => {}
// jsdom lays nothing out, and the gallery divides by the height of its pages.
Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { value: 1000 })

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})
