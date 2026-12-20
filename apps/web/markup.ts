import { isLanguage, language, setLanguage, tr } from '@ra2remake/view/mods/language.js'

// Bind authored markup before the view adds player names or other runtime text.
// Updating text nodes in place preserves form state, icons and event handlers.
export function bindMarkup(root: ParentNode) {
  const refresh: (() => void)[] = []
  const visit = (element: Element) => {
    if (element.closest('script,style,[translate="no"]')) return
    for (const attr of ['title', 'aria-label', 'alt', 'placeholder', 'label']) {
      const key = element.getAttribute(attr)
      if (key && /\p{Script=Han}/u.test(key)) refresh.push(() => element.setAttribute(attr, tr(key)))
    }
    for (const child of element.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE) continue
      const source = child.textContent ?? ''
      if (!/\p{Script=Han}/u.test(source)) continue
      const key = source.trim().replace(/\s+/g, ' ')
      refresh.push(() => {
        child.textContent = source.replace(/\S[\s\S]*\S|\S/u, () => tr(key))
      })
    }
  }
  for (const element of root.querySelectorAll('*')) visit(element)
  const render = () => {
    document.documentElement.lang = language
    for (const update of refresh) update()
  }
  render()
  return render
}

export function standaloneLanguage() {
  const url = new URL(location.href)
  const query = url.searchParams.get('lang')
  if (isLanguage(query)) setLanguage(query)
  else {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('rts-lab.battle.settings.v1') ?? 'null')
        ?.options?.language
      if (isLanguage(saved)) setLanguage(saved)
    } catch {
      /* Local files may not have storage. */
    }
  }
  const translate = bindMarkup(document)
  const select = document.querySelector<HTMLSelectElement>('#language')
  if (select) {
    select.value = language
    select.onchange = () => {
      url.searchParams.set('lang', select.value)
      location.assign(url.href)
    }
  }
  return translate
}
