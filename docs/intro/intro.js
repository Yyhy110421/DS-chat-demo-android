;(() => {
  const sources = {
    light: 'assets/light.webp',
    dark: 'assets/dark.webp',
    compress: 'assets/compress.webp',
    attach: 'assets/attach.webp',
    history: 'assets/history.webp?v=2.0.1',
    settings: 'assets/settings.webp',
  }
  const descriptions = {
    compress: '压缩范围选择界面，选中第 9 轮并保留最近 3 轮',
    attach: '附件菜单提供拍照、相册和文件入口',
    history: '会话侧栏的搜索、置顶和多选功能',
    settings: '设置中的应用、语音、API Key 和数据管理入口',
  }
  const theme = document.querySelector('#theme')
  const root = document.documentElement
  const hero = document.querySelector('.hero-device img')
  theme.addEventListener('click', () => {
    const dark = root.dataset.theme !== 'dark'
    root.dataset.theme = dark ? 'dark' : 'light'
    theme.setAttribute('aria-pressed', String(dark))
    theme.setAttribute('aria-label', dark ? '切换到浅色外观' : '切换到深色外观')
    hero.src = dark ? sources.dark : sources.light
  })

  const tabs = Array.from(document.querySelectorAll('[data-screen]'))
  const picture = document.querySelector('.frame img')
  const counter = document.querySelector('.screen-info span')
  const gallery = document.querySelector('.gallery')
  const pad = (number) => String(number).padStart(2, '0')
  let current = 0
  function show(index) {
    current = (index + tabs.length) % tabs.length
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-expanded', String(i === current))
      tab.parentElement.classList.toggle('active', i === current)
      document.getElementById(tab.getAttribute('aria-controls')).hidden = i !== current
    })
    const name = tabs[current].dataset.screen
    picture.alt = descriptions[name]
    picture.src = sources[name]
    counter.textContent = `${pad(current + 1)} / ${pad(tabs.length)}`
    counter.setAttribute(
      'aria-label',
      `${tabs[current].dataset.tab}，第 ${current + 1} 个界面，共 ${tabs.length} 个`
    )
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && picture.animate) {
      picture.getAnimations().forEach((animation) => animation.cancel())
      picture.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: 200 })
    }
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => show(i))
    tab.addEventListener('keydown', (event) => {
      const moves = {
        ArrowRight: i + 1,
        ArrowDown: i + 1,
        ArrowLeft: i - 1,
        ArrowUp: i - 1,
        Home: 0,
        End: tabs.length - 1,
      }
      if (!Object.hasOwn(moves, event.key)) {
        return
      }
      event.preventDefault()
      show(moves[event.key])
      tabs[current].focus({ preventScroll: true })
    })
  })
  document.querySelector('.prev').addEventListener('click', () => show(current - 1))
  document.querySelector('.next').addEventListener('click', () => show(current + 1))
  let start
  gallery.addEventListener('pointerdown', (event) => {
    start =
      event.isPrimary && !event.target.closest('button') ? [event.clientX, event.clientY] : null
  })
  gallery.addEventListener('pointercancel', () => {
    start = null
  })
  gallery.addEventListener('pointerup', (event) => {
    if (!start) {
      return
    }
    const dx = event.clientX - start[0]
    const dy = event.clientY - start[1]
    start = null
    if (Math.abs(dx) > Math.max(50, Math.abs(dy) * 1.6)) {
      show(current + (dx < 0 ? 1 : -1))
    }
  })

  const checksum = document.querySelector('.verify code')
  const copy = document.querySelector('#checksum')
  const label = copy.querySelector('span')
  label.setAttribute('aria-live', 'polite')
  let reset
  copy.addEventListener('click', async () => {
    let copied = false
    try {
      await navigator.clipboard.writeText(checksum.textContent)
      copied = true
    } catch {
      const range = document.createRange()
      range.selectNodeContents(checksum)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      try {
        copied = document.execCommand('copy')
      } catch {
        // Keep the value selected so it can still be copied manually.
      }
      if (copied) {
        selection.removeAllRanges()
      }
    }
    label.textContent = copied ? '已复制' : '请手动复制选中的校验值'
    clearTimeout(reset)
    reset = setTimeout(() => {
      label.textContent = '复制校验值'
    }, 3000)
  })
})()
