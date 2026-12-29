// Keep the public catalogue separate from per-browser preview data.
const prefix = 'sumweb:v1:'
export function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback
  } catch { return fallback }
}

export function save(key, value) {
  try {
    localStorage.setItem(prefix + key, JSON.stringify(value))
    return true
  } catch { return false }
}

export const categories = ['随笔', '旅行', '阅读', '思考']
export const covers = ['train', 'desk', 'dusk', 'path', 'lake', 'type', 'mountain']
export let articles = []
export async function loadArticles() {
  const response = await fetch('./articles.json', { cache: 'no-cache' })
  if (!response.ok) throw new Error('无法读取文章')
  articles = await response.json()
  articles.sort((a,b) => b.date.localeCompare(a.date))
}

export function reactions(id) {
  return read('article:' + id, { liked: false, comments: [] })
}

export function escapeText(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
}

export function markdown(body) {
  const html = window.marked.parse(body, {breaks: true})
  return window.DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p','strong','em','del','blockquote','code','pre','br','hr','a','ul','ol','li','h1','h2','h3','h4','h5','h6','table','thead','tbody','th','tr','td'],
    ALLOWED_ATTR: ['href','title','start'],
    ALLOW_DATA_ATTR: false
  })
}

export function prettyDate(date) {
  const [y,m,d] = date.split('-')
  return y+' 年 '+Number(m)+' 月 '+Number(d)+' 日'
}

let timer
export function notify(text) {
  const el = document.querySelector('#notice')
  el.textContent = text
  clearTimeout(timer)
  timer = setTimeout(() => el.textContent = '', 3200)
}
