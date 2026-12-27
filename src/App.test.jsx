import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App'
import * as env from './env'

// env.js reads the build variables when App imports it.
vi.hoisted(() => vi.stubEnv('VITE_SCORE_URLS', 'image=http://scores/image'))

// useStorage suffixes each key with the backend's name.
const SNAPSHOT = `snapshot:${env.backend.name}`

// The backend is the network boundary: `/env`, `/select`, the bookmark
// endpoint, the score source and its details answer from this state, and every
// `/select` and score request body is recorded.
let backend

function item(pid) {
  // Square pages make the masonry place item i in column i % cols.
  return [pid, `t${pid}`, 1, 'a', ['tag'], [[1, 1, 'img', `${pid}.jpg`]], '', 1]
}

beforeEach(() => {
  backend = {
    env: { switch_defaults: ['frozen'] },
    pids: [],
    selects: [],
    scores: {},
    score_asks: [],
    details: {},
    bookmark: () => new Response(),
  }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (url.endsWith('env')) return Response.json(backend.env)
    if (url.startsWith('http://scores/image/')) {
      const body = backend.details[url.slice(url.lastIndexOf('/') + 1)]
      return body ? Response.json(body) : new Response(null, { status: 404 })
    }
    if (url === 'http://scores/image') {
      backend.score_asks.push(JSON.parse(init.body))
      return Response.json(backend.scores)
    }
    if (url === 'http://bookmark') return backend.bookmark()
    backend.selects.push(JSON.parse(init.body))
    return Response.json({ items: backend.items ?? backend.pids.map(item) })
  })
})

// A reload: the App mounts afresh over the same localStorage.
async function load() {
  const view = render(<App />)
  const selects = backend.selects.length
  await waitFor(() => expect(backend.selects.length).toBe(selects + 1))
  await waitFor(() => expect(screen.queryByText('Loading..')).toBeNull())
  return view
}

// Reads the gallery back in array order by interleaving its columns.
function gallery_order() {
  const columns = []
  for (const img of document.querySelectorAll('img')) {
    const column = img.parentElement.parentElement
    let c = columns.find((x) => x.el === column)
    if (!c) {
      c = { el: column, pids: [] }
      columns.push(c)
    }
    c.pids.push(Number(img.alt.slice(1)))
  }
  const order = []
  const n = columns.length
  const total = columns.reduce((a, c) => a + c.pids.length, 0)
  for (let i = 0; i < total; ++i)
    order.push(columns[i % n].pids[Math.floor(i / n)])
  return order
}

function caption() {
  fireEvent.click(screen.getByLabelText('controls'))
  return screen.getByText(/pages from/).textContent
}

async function settle() {
  await act(async () => {})
}

describe('Freeze Order', () => {
  it('holds the first result order and membership across reloads', async () => {
    backend.pids = [1, 2, 3]
    let view = await load()
    await waitFor(() => expect(gallery_order()).toEqual([1, 2, 3]))
    view.unmount()

    backend.pids = [4, 3, 2, 1]
    view = await load()
    await waitFor(() => expect(gallery_order()).toEqual([1, 2, 3]))
    expect(caption()).not.toMatch(/missing/)
    view.unmount()
  })

  it('leaves an empty result unpinned', async () => {
    let view = await load()
    expect(localStorage.getItem(SNAPSHOT)).toBeNull()
    view.unmount()

    backend.pids = [5, 6]
    view = await load()
    await waitFor(() => expect(gallery_order()).toEqual([5, 6]))
    view.unmount()

    backend.pids = [7, 6, 5]
    view = await load()
    await waitFor(() => expect(gallery_order()).toEqual([5, 6]))
    view.unmount()
  })

  it('counts pinned illusts a result no longer contains', async () => {
    backend.pids = [1, 2, 3]
    let view = await load()
    view.unmount()

    backend.pids = [3, 1]
    view = await load()
    await waitFor(() => expect(gallery_order()).toEqual([1, 3]))
    expect(caption()).toMatch(/, 1 missing$/)
    view.unmount()
  })

  it('counts the illusts that arrived after the order was pinned', async () => {
    backend.pids = [1, 2, 3]
    let view = await load()
    expect(caption()).not.toMatch(/new/)
    view.unmount()

    backend.pids = [5, 4, 3, 1]
    view = await load()
    await waitFor(() => expect(gallery_order()).toEqual([1, 3]))
    expect(caption()).toMatch(/, 1 missing, 2 new$/)
    view.unmount()
  })

  it('follows the backend order while off', async () => {
    backend.env = {}
    backend.pids = [1, 2]
    let view = await load()
    view.unmount()

    backend.pids = [2, 1]
    view = await load()
    await waitFor(() => expect(gallery_order()).toEqual([2, 1]))
    view.unmount()
  })

  it('asks before a filter change discards the order', async () => {
    backend.env = { switch_defaults: ['frozen'], filter_defaults: ['$above:1'] }
    backend.pids = [1, 2]
    await load()
    await waitFor(() => expect(gallery_order()).toEqual([1, 2]))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)

    // Clicking a filter chip toggles it into ban_filters.
    fireEvent.click(screen.getByText('$above:1'))
    await settle()
    expect(confirm).toHaveBeenCalledOnce()
    expect(backend.selects.length).toBe(1)

    confirm.mockReturnValue(true)
    backend.pids = [2, 1]
    fireEvent.click(screen.getByText('$above:1'))
    await waitFor(() => expect(backend.selects.length).toBe(2))
    expect(backend.selects[1]).toEqual({
      filters: [],
      ban_filters: ['$above:1'],
    })
    await waitFor(() => expect(gallery_order()).toEqual([2, 1]))
  })

  it('asks before turning off discards the order', async () => {
    backend.pids = [1, 2]
    await load()
    await waitFor(() => expect(gallery_order()).toEqual([1, 2]))
    fireEvent.click(screen.getByLabelText('controls'))
    const toggle = screen.getByLabelText('Freeze Order')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)

    fireEvent.click(toggle)
    expect(confirm).toHaveBeenCalledOnce()
    expect(toggle.checked).toBe(true)
    expect(localStorage.getItem(SNAPSHOT)).not.toBeNull()

    confirm.mockReturnValue(true)
    fireEvent.click(toggle)
    expect(toggle.checked).toBe(false)
    expect(localStorage.getItem(SNAPSHOT)).toBe('null')
  })

  it('holds the switches that would reorder it or show handled illusts', async () => {
    const stored = {
      resorted: true,
      score_sorted: true,
      reversed: true,
      grouped: false,
      dim_bookmarked: false,
    }
    for (const [key, v] of Object.entries(stored))
      localStorage.setItem(`${key}:${env.backend.name}`, `${v}`)
    localStorage.setItem(`score_source:${env.backend.name}`, '"image"')
    backend.env = { ...backend.env, bookmark_url: 'http://bookmark' }
    const by = (pid, aid) => item(pid).with(2, aid)
    backend.items = [by(1, 1), by(3, 2), by(2, 1)]
    backend.scores = { 1: 1, 2: 2, 3: 3 }
    await load()
    await waitFor(() => expect(screen.getByText('+3.00')).not.toBeNull())
    expect(gallery_order()).toEqual([1, 2, 3])

    fireEvent.click(screen.getByLabelText('controls'))
    const switches = () =>
      [
        'Sort by Date',
        'Sort by Score',
        'Reversed',
        'Group by User',
        'Dim Bookmarked',
      ].map((label) => screen.getByLabelText(label))
    expect(switches().map((s) => s.checked)).toEqual([
      false,
      false,
      false,
      true,
      true,
    ])
    expect(switches().every((s) => s.disabled)).toBe(true)

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(screen.getByLabelText('Freeze Order'))
    expect(switches().map((s) => s.checked)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
    await waitFor(() => expect(gallery_order()).toEqual([1, 2, 3]))
    fireEvent.click(screen.getByLabelText('Reversed'))
    await waitFor(() => expect(gallery_order()).toEqual([3, 2, 1]))
  })

  it("keeps a user's group in place when its first illust is gone", async () => {
    const by = (pid, aid) => item(pid).with(2, aid)
    backend.items = [by(1, 1), by(2, 2), by(3, 1)]
    const view = await load()
    await waitFor(() => expect(gallery_order()).toEqual([1, 3, 2]))
    view.unmount()

    backend.items = [by(2, 2), by(3, 1)]
    await load()
    await waitFor(() => expect(gallery_order()).toEqual([3, 2]))
  })

  it('pins without asking while no order is stored', async () => {
    backend.env = { switch_defaults: ['frozen'], filter_defaults: ['$above:1'] }
    await load()
    const confirm = vi.spyOn(window, 'confirm')
    fireEvent.click(screen.getByText('$above:1'))
    await waitFor(() => expect(backend.selects.length).toBe(2))
    expect(confirm).not.toHaveBeenCalled()
  })
})

describe('Text tiles', () => {
  const viewer = () => document.querySelector('.react-images__view-image')
  const track = () => document.querySelectorAll('.react-images__view-image')

  beforeEach(() => {
    backend.env = { illust_prefix: 'https://posts/' }
    backend.items = [
      item(1),
      [2, 'words\nalone', 1, 'writer', [], [], '', 1],
      item(3),
    ]
  })

  for (const expanded of [false, true])
    it(`show an illust without pages as its title, linked, with Expanded ${expanded ? 'on' : 'off'}`, async () => {
      localStorage.setItem(`expanded:${env.backend.name}`, `${expanded}`)
      await load()
      const text = await screen.findByText(/words\s+alone/)
      expect(text.closest('a').href).toBe('https://posts/2')
      expect(screen.getByText('writer')).not.toBeNull()
      expect(document.querySelectorAll('img').length).toBe(2)
    })

  it('fill the columns by the length of their text', async () => {
    const text = (pid, title) => [pid, title, 1, 'a', [], [], '', 1]
    const long = 'あ'.repeat(3000)
    backend.items = [
      item(1),
      text(2, 'short'),
      item(3),
      text(4, long),
      item(5),
      item(6),
      item(7),
    ]
    await load()
    const column = (el) => el.closest('a, div').parentElement
    const photo = (pid) => column(screen.getByAltText(`t${pid}`))
    const right = column(await screen.findByText('short'))
    const left = photo(1)
    expect(right).not.toBe(left)
    // The columns are 1 and 0.1 times as high as they are wide, then 1 and 1.1.
    expect(photo(3)).toBe(right)
    // The long text makes them 2.2 and 1.1, so two photos in a row go right.
    expect(column(screen.getByText(long))).toBe(left)
    expect(photo(5)).toBe(right)
    expect(photo(6)).toBe(right)
    expect(photo(7)).toBe(left)
  })

  it('fill the columns anew when the window is resized', async () => {
    // Eight lines in a column of 150px, and three in one of 512px.
    const title = 'あ'.repeat(70)
    backend.items = [[1, title, 1, 'a', [], [], '', 1], item(2), item(3)]
    const column = (el) => el.closest('a, div').parentElement
    const text_and_last_share = () =>
      column(screen.getByText(title)) === column(screen.getByAltText('t3'))
    const wide = window.innerWidth
    try {
      window.innerWidth = 300
      await load()
      await screen.findByText(title)
      expect(text_and_last_share()).toBe(false)
      window.innerWidth = wide
      fireEvent(window, new Event('resize'))
      expect(text_and_last_share()).toBe(true)
    } finally {
      window.innerWidth = wide
    }
  })

  it('are left out of the viewer', async () => {
    await load()
    fireEvent.click(await screen.findByAltText('t3'))
    await waitFor(() => expect(viewer()).not.toBeNull())
    const shown = Array.from(track(), (img) => img.src)
    expect(shown.some((src) => src.endsWith('img/3/0'))).toBe(true)
    expect(shown.every((src) => /img\/[13]\/0$/.test(src))).toBe(true)
  })
})

describe('Refresh', () => {
  it('re-runs the query', async () => {
    backend.pids = [1, 2]
    await load()
    backend.pids = [3, 1, 2]
    fireEvent.click(screen.getByTestId('MenuIcon'))
    fireEvent.click(await screen.findByText('Refresh'))
    await waitFor(() => expect(backend.selects.length).toBe(2))
    // Frozen by the default switch, so the new illust stays out.
    await waitFor(() => expect(gallery_order()).toEqual([1, 2]))
  })
})

describe('Reading position', () => {
  // The one mounted page of the gallery is 1000px high below the header, so its
  // 50 illusts are 20px apart.
  const HEADER = 64
  const top_of = (index) => (index % 50) * 20
  const scroll = (y) => {
    window.scrollY = y
    fireEvent.scroll(window)
    return act(() => new Promise((f) => requestAnimationFrame(f)))
  }
  const range = (from, to) =>
    Array.from({ length: to - from }, (_, i) => from + i)

  beforeEach(() => {
    window.scrollY = 0
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      () => ({ top: HEADER - window.scrollY, height: 1000 }),
    )
    vi.spyOn(window, 'scrollTo').mockImplementation((_, y) => {
      window.scrollY = y
    })
    backend.pids = range(1, 121)
  })

  // Leaves illust 81 at the top of the screen and closes the page.
  async function leave_at_81() {
    localStorage.setItem(
      `position:${env.backend.name}`,
      JSON.stringify({ pid: 1, iid: 200 }),
    )
    const first = await load()
    // Pinning a new order starts it from the top.
    expect(window.scrollY).toBe(0)
    first.unmount()
    localStorage.setItem(
      `position:${env.backend.name}`,
      JSON.stringify({ pid: 61, iid: 61 * 200 }),
    )
    const second = await load()
    expect(window.scrollY).toBe(top_of(60))
    await scroll(top_of(80))
    second.unmount()
    window.scrollY = 0
  }

  it('resumes at the illust that was at the top of the screen', async () => {
    await leave_at_81()
    await load()
    expect(screen.queryByAltText('t1')).toBeNull()
    expect(screen.getByAltText('t81')).not.toBeNull()
    expect(window.scrollY).toBe(top_of(80))
  })

  it('resumes at the next illust when that one is gone', async () => {
    await leave_at_81()
    backend.pids = [...range(1, 81), ...range(83, 121)]
    await load()
    // Illust 83 takes index 80.
    expect(window.scrollY).toBe(top_of(80))
  })

  it('opens an empty result', async () => {
    await leave_at_81()
    backend.pids = []
    await load()
    expect(screen.getByLabelText('controls')).not.toBeNull()
  })

  it('starts a new order from the top', async () => {
    await leave_at_81()
    localStorage.setItem(`tags_curr:${env.backend.name}`, '["tag"]')
    const view = await load()
    expect(window.scrollY).toBe(0)
    expect(screen.getByAltText('t1')).not.toBeNull()
    view.unmount()
    await load()
    expect(window.scrollY).toBe(0)
  })

  it('is kept only under Freeze Order', async () => {
    await leave_at_81()
    localStorage.setItem(`frozen:${env.backend.name}`, 'false')
    await load()
    expect(window.scrollY).toBe(0)
    expect(screen.getByAltText('t1')).not.toBeNull()
  })
})

describe('Dim Bookmarked', () => {
  const image = (pid) => screen.getByAltText(`t${pid}`)
  const dim = (pid) => image(pid).style.opacity !== ''
  const heart = (pid) =>
    image(pid).parentElement.querySelector('.MuiIconButton-root')

  beforeEach(() => {
    backend.env = { bookmark_url: 'http://bookmark' }
    backend.pids = [1, 2]
    localStorage.setItem(`dim_bookmarked:${env.backend.name}`, 'true')
  })

  it('fades the image of a bookmarked illust in place, across reloads', async () => {
    const view = await load()
    expect(dim(1)).toBe(false)
    fireEvent.click(heart(1))
    await waitFor(() => expect(dim(1)).toBe(true))
    expect(dim(2)).toBe(false)
    expect(gallery_order()).toEqual([1, 2])
    view.unmount()

    await load()
    expect(dim(1)).toBe(true)
    expect(gallery_order()).toEqual([1, 2])

    fireEvent.click(screen.getByLabelText('controls'))
    fireEvent.click(screen.getByLabelText('Dim Bookmarked'))
    expect(dim(1)).toBe(false)
  })

  it('keeps the image of a failed bookmark', async () => {
    backend.bookmark = () => new Response('Rate Limit', { status: 500 })
    await load()
    fireEvent.click(heart(1))
    await screen.findByText(/Rate Limit/)
    expect(dim(1)).toBe(false)
  })

  it('has no switch on a backend without a bookmark endpoint', async () => {
    backend.env = {}
    await load()
    fireEvent.click(screen.getByLabelText('controls'))
    expect(screen.getByLabelText('Group by User')).not.toBeNull()
    expect(screen.queryByLabelText('Dim Bookmarked')).toBeNull()
  })
})

describe('Viewer', () => {
  const viewer = () => document.querySelector('.react-images__view-image')

  it('opens from the title bar under Go to Link', async () => {
    localStorage.setItem(`show_title:${env.backend.name}`, 'true')
    localStorage.setItem(`goto_link:${env.backend.name}`, 'true')
    backend.pids = [1]
    await load()
    expect(screen.getByAltText('t1').closest('a')).not.toBeNull()

    fireEvent.click(screen.getByText('t1'))
    await waitFor(() => expect(viewer()).not.toBeNull())
  })

  it('lets the text of a filter chip be selected', async () => {
    backend.env = { filter_defaults: ['$above:1'] }
    await load()
    const chip = screen.getByText('$above:1')

    // fireEvent returns false when a handler cancelled the default action.
    expect(fireEvent.mouseDown(chip)).toBe(true)
    window.getSelection().selectAllChildren(chip)
    fireEvent.click(chip)
    await settle()
    expect(window.getSelection().toString()).toBe('$above:1')
    expect(backend.selects.length).toBe(1)
  })

  it('keeps the viewer closed when title text was selected', async () => {
    localStorage.setItem(`show_title:${env.backend.name}`, 'true')
    backend.pids = [1]
    await load()

    const title = screen.getByText('t1')
    window.getSelection().selectAllChildren(title)
    fireEvent.click(title)
    await settle()
    expect(viewer()).toBeNull()
  })

  it('keeps a chip whose text was selected from filtering', async () => {
    backend.env = {}
    backend.pids = [1]
    await load()
    fireEvent.click(screen.getByAltText('t1'))
    await waitFor(() => expect(viewer()).not.toBeNull())

    const chip = screen.getByText('tag')
    window.getSelection().selectAllChildren(chip)
    fireEvent.click(chip)
    await settle()
    expect(viewer()).not.toBeNull()
    expect(backend.selects.length).toBe(1)

    window.getSelection().removeAllRanges()
    fireEvent.click(chip)
    await waitFor(() => expect(backend.selects.length).toBe(2))
    expect(backend.selects[1].filters).toEqual(['tag'])
  })
})

describe('Scores', () => {
  const pick = () =>
    localStorage.setItem(`score_source:${env.backend.name}`, '"image"')
  const toggle = (label) => {
    fireEvent.click(screen.getByLabelText('controls'))
    return screen.queryByLabelText(label)
  }

  it("shows the picked source's scores in the backend order", async () => {
    pick()
    backend.pids = [1, 2, 3]
    backend.scores = { 1: 0.5, 3: 2 }
    await load()
    await waitFor(() => expect(screen.getByText('+2.00')).not.toBeNull())
    expect(screen.getByText('+0.50')).not.toBeNull()
    expect(backend.score_asks).toEqual([[1, 2, 3]])
    expect(gallery_order()).toEqual([1, 2, 3])
  })

  it('sorts by score with unscored illusts at the tail', async () => {
    pick()
    backend.env = {}
    localStorage.setItem(`score_sorted:${env.backend.name}`, 'true')
    backend.pids = [1, 2, 3, 4]
    backend.scores = { 2: -1, 3: 2 }
    await load()
    await waitFor(() => expect(gallery_order()).toEqual([3, 2, 1, 4]))
  })

  it('hides Sort by Score until a source is picked', async () => {
    await load()
    expect(toggle('Sort by Score')).toBeNull()
    expect(backend.score_asks).toEqual([])
  })

  it('lets Sort by Date win and disables the other sort', async () => {
    pick()
    backend.env = {}
    localStorage.setItem(`score_sorted:${env.backend.name}`, 'true')
    localStorage.setItem(`resorted:${env.backend.name}`, 'true')
    backend.pids = [1, 2, 3]
    backend.scores = { 1: 2, 3: -1 }
    await load()
    await waitFor(() => expect(backend.score_asks.length).toBe(1))
    await settle()
    expect(gallery_order()).toEqual([3, 2, 1])
    expect(toggle('Sort by Score').disabled).toBe(true)

    fireEvent.click(screen.getByLabelText('Sort by Date'))
    await waitFor(() => expect(gallery_order()).toEqual([1, 3, 2]))
    expect(screen.getByLabelText('Sort by Date').disabled).toBe(true)
    expect(screen.getByLabelText('Sort by Score').disabled).toBe(false)
  })

  it("merges the score source's detail into the viewed illust", async () => {
    pick()
    // Freeze Order off, so a filter change needs no confirmation.
    backend.env = {}
    backend.pids = [1, 2]
    backend.scores = { 1: 0.5 }
    backend.details = {
      1: {
        tags: ['tag', 'sky'],
        meta: { score: 3, tag_notes: { sky: '0.62 (+0.10)', a: '(+1.00)' } },
      },
    }
    await load()
    fireEvent.click(screen.getByAltText('t1'))
    await waitFor(() => expect(screen.getByText('0.62 (+0.10)')).not.toBeNull())
    expect(screen.getByText('sky')).not.toBeNull()
    expect(screen.getByText('(+1.00)')).not.toBeNull()
    expect(screen.getAllByText('tag').length).toBe(1)
    expect(screen.getByText('+3.00')).not.toBeNull()

    fireEvent.click(screen.getByText('sky'))
    fireEvent.click(screen.getByText('tag'))
    await waitFor(() => expect(backend.selects.length).toBe(2))
    expect(backend.selects[1].filters).toEqual(['tag'])
  })
})
