import { openReply, replyContext } from './replies.js?v=12'
import { guide } from './submissions.js?v=12'
import { readerPage, exitReader } from './accounts.js?v=12'
import { profileId, profileInfo, updateProfile, audiences, readerName, signedIn, articles, loadArticles,
  react, reactions, categories, read, save, escapeText as esc, markdown, prettyDate, notify } from './store.js?v=12'
import { writer } from './writer.js?v=12'
import { faq } from './faq.js?v=12'

const $ = selector => document.querySelector(selector)
const app = $('#app')
const paths = {
  readers:'<circle cx="9" cy="8" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 10l2 2 4-5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  inbox:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  refresh:'<path d="M20 10a8 8 0 1 0 0 5M20 4v6h-6"/>',
  trash:'<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  file:'<path d="M14 3H5v18h14V8l-5-5ZM14 3v5h5M9 12h6m-6 4h6"/>',
  search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  moon:'<path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  arrow:'<path d="M3 12h17m-6-6 6 6-6 6"/>',
  heart:'<path d="M20.8 5.8a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8l8.8 8 8.8-8a5.5 5.5 0 0 0 0-7.8Z"/>',
  comment:'<path d="M21 11.5a9 8.5 0 0 1-9 8.5 10 10 0 0 1-4-.8L3 21l1.5-4.8A8 8 0 0 1 3 11.5a9 8.5 0 0 1 18 0Z"/>',
  close:'<path d="M6 6l12 12M18 6 6 18"/>',
  feather:'<path d="M3 21 16 8M6 18v-5L15 4a4 4 0 1 1 5 6l-3 3h-4l2 2-3 3Z"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/>',
  list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.7M3 12h.7M3 19h.7"/>',
  up:'<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
  down:'<path d="M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4"/>'
}
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24">${paths[name]}</svg>`
const url = post => '#/post/' + post.id
const link = post => `<a class="hit" href="${url(post)}">${esc(post.title)}</a>`
const cover = post => `<img src="assets/${post.cover}.webp" alt="">`
const authorLink = p => `<a class="profile-link" href="#/profile/${p.author_id || 'owner'}">${esc(p.author_name || '站长')}</a>`
const meta = post => `<div class="meta"><span>${esc(post.category)}</span><time datetime="${post.date}">${prettyDate(post.date)}</time><b class="byline">${authorLink(post)}</b>${post.visibility && post.visibility!=='public'?`<small class="visibility">${audiences[post.visibility]}</small>`:''}</div>`
let filter = '全部'
let layout = read('view','grid')
let first=true

function heart(post, detail = false) {
  const { liked, likes } = reactions(post.id)
  return `<button data-like="${post.id}" aria-label="${liked?'取消点赞':'点赞'}" aria-pressed="${liked}">${icon('heart')}${detail?(liked?'已点赞':'点赞'):''} ${likes}</button>`
}

function card(post) {
  return `<article class="card">
    <div class="thumb">${cover(post)}</div>
    <div class="info">${meta(post)}<h3>${link(post)}</h3>
      <p>${esc(post.summary)}</p>
      <div class="actions">${heart(post)}
        <a href="${url(post)}/comments" aria-label="查看评论">${icon('comment')} ${reactions(post.id).count}</a>
      </div>
    </div>
  </article>`
}

function showCards() {
  const items = filter === '全部' ? articles : articles.filter(p => p.category === filter)
  $('#cards').className = layout
  $('#cards').innerHTML = items.map(card).join('') || '<p class="muted">这个分类还没有文章。</p>'
  document.querySelectorAll('[data-filter],[data-layout]').forEach(b => {
    b.setAttribute('aria-pressed', b.dataset.filter === filter || b.dataset.layout === layout)
  })
}

function home() {
  const featured = articles.find(p => p.id === 'mountain') ?? articles[0]
  if (!featured) { app.innerHTML = '<p>还没有文章。</p>'; return }
  app.innerHTML = `<section class="hero">
    <div class="eyebrow">${icon('feather')}精选文章 · ${authorLink(featured)}</div>
    <h1>${link(featured)}</h1><p>${esc(featured.summary)}</p>
    <a class="primary" href="${url(featured)}">阅读全文 ${icon('arrow')}</a>
  </section>
  <section class="catalogue">
    <div class="bar"><h2>最新文章</h2>
      <div class="filters">${['全部',...categories].map(c=>`<button data-filter="${c}">${c}</button>`).join('')}</div>
      <div class="layouts">
        <button data-layout="grid" aria-label="网格视图">${icon('grid')}</button>
        <button data-layout="list" aria-label="列表视图">${icon('list')}</button>
      </div>
    </div>
    <div id="cards"></div>
  </section>`
  showCards()
}

function updateCounts() {
  for (const btn of app.querySelectorAll('[data-like]')) {
    const post=articles.find(p=>p.id===btn.dataset.like)
    if(!post || btn.disabled) continue
    const actions=btn.parentElement
    const detail=!!btn.closest('#interactions')
    btn.outerHTML=heart(post,detail)
    actions.querySelector('a').innerHTML=`${icon('comment')} ${detail?'评论 ':''}${reactions(post.id).count}`
  }
}
function interactions(post) {
  const area=$('#interactions')
  area.innerHTML = `<div class="actions">
    ${heart(post,true)}
    <a href="${url(post)}/comments">${icon('comment')} 评论 ${reactions(post.id).count}</a>
  </div>
  <section id="comments">
    <h2>评论 <small></small></h2>
    <p class="muted">留言对能阅读本文的人可见。${signedIn()?'站长可以管理所有评论。':readerName()?'登录同一账号即可撤回自己的评论。':'访客可在本浏览器撤回评论，也可以 <a href="#/account">登录读者账号</a>。'}</p>
    <form><textarea name="body" aria-label="评论内容" placeholder="写下你的想法…" maxlength="1000" required></textarea>
    <div class="row">${signedIn()?'<small>以站长身份留言</small>':readerName()?`<small>以 ${esc(readerName())} 身份留言</small>`:'<input name="nickname" placeholder="昵称（选填）" aria-label="昵称" maxlength="24">'}
    <button class="primary">发表评论</button></div></form>
    <div id="entries" aria-live="polite">正在读取评论…</div>
    <button id="more" hidden>加载更多评论</button>
  </section>`
  const form = $('#comments form')
  const entries=$('#entries')
  const more=$('#more')
  let busy=false
  const loaded=new Map()
  function setBusy(value) {
    if(value && busy) return false
    busy=value
    form.querySelector('button').disabled=more.disabled=value
    return true
  }
  function comment(c) {
    return `<article data-comment="${c.id}" class="comment${c.thread_id?' is-reply':''}">
      <div class="comment-meta">
        <strong>${esc(c.nickname)}</strong>${c.by_author?'<span class="owner-tag">作者</span>':c.member?'<span class="owner-tag">读者</span>':''}
        ${replyContext(c)}
        <small>${new Date(c.created_at).toLocaleString('zh-CN')}</small>
      </div>
      <p>${esc(c.body)}</p>
      <div class="comment-tools"><button data-reply>回复</button>${c.removable?'<button data-remove>删除</button>':''}</div>
    </article>`
  }
  function render(items,append=false) {
    if(!append) loaded.clear()
    const fresh=items.filter(c=>!loaded.has(c.id))
    for(const item of fresh) loaded.set(item.id,item)
    if(!append) entries.replaceChildren()
    entries.insertAdjacentHTML('beforeend',fresh.map(comment).join(''))
    if(!loaded.size) entries.innerHTML='<p class="muted">暂无评论，欢迎留下第一条。</p>'
    const {count}=reactions(post.id)
    area.querySelector('small').textContent=count
    more.hidden=loaded.size>=count || !items.length
    updateCounts()
  }
  async function refresh(action,options={},append=false) {
    if(!setBusy(true)) return
    try {
      const items=await react(action,post.id,options)
      if(!area.isConnected) return
      render(items,append)
      if(action==='comment') form.elements.body.value=''
    } catch(err) {
      if(!area.isConnected) return
      notify(err.message)
      if(action==='read' && !append) entries.innerHTML='<button id="retry">读取失败，点击重试</button>'
    } finally { setBusy(false) }
  }
  const leaveReply=()=>{
    const draft=entries.querySelector('.reply-form')
    if(!draft) return true
    if(draft.elements.body.value && !confirm('放弃正在编辑的回复？')) return false
    draft.remove()
    return true
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const message=form.elements.body.value.trim()
    if(!message) return notify('请先写下评论')
    if(!busy && leaveReply()) refresh('comment',{message,nick:form.elements.nickname?.value.trim() || ''})
  }
  entries.onclick=e=>{
    if(busy) return
    if(e.target.closest('#retry')) return refresh('read')
    const row=e.target.closest('[data-comment]')
    if(!row) return
    const c=loaded.get(row.dataset.comment)
    if(e.target.closest('[data-reply]')) {
      if(!row.querySelector('.reply-form') && !leaveReply()) return
      openReply({
        host:row,article:post.id,target:c.id,name:c.nickname,nickname:form.elements.nickname?.value,
        busy:setBusy,sent:items=>{
          const reply=items.filter(i=>i.parent_id===c.id && i.removable).at(-1)
          render(items)
          if(reply) entries.querySelector(`[data-comment="${reply.id}"]`)?.scrollIntoView({block:'nearest'})
        }
      })
    }
    if(e.target.closest('[data-remove]') && confirm('删除这条评论？其他人的回复将保留。') && leaveReply()) {
      refresh('remove',{target:c.id})
    }
  }
  more.onclick=()=>{
    const threads=new Set([...loaded.values()].map(c=>c.thread_id||c.id))
    refresh('read',{skip_rows:threads.size},true)
  }
  refresh('read')
}

function detail(post) {
  app.innerHTML = `<article class="page reading">
    <a class="back" href="#/">← 返回首页</a>
    ${meta(post)}<h1>${esc(post.title)}</h1>
    <div class="banner">${cover(post)}</div>
    <div class="prose">${markdown(post.body)}</div>
    <div id="interactions"></div>
  </article>`
  interactions(post)
}

function archive() {
  let year
  app.innerHTML = `<div class="page"><h1>文章归档</h1>
    ${articles.map(p => {
      const heading = year !== p.date.slice(0,4)
      year = p.date.slice(0,4)
      return `${heading?`<h2 class="year">${year}</h2>`:''}
        <div class="archive-row"><time>${p.date.slice(5)}</time><div>${link(p)}<small class="archive-author">${authorLink(p)}</small></div><small>${esc(p.category)}</small></div>`
    }).join('')}</div>`
}

async function profile(id) {
  app.innerHTML='<section class="page profile"><p class="muted">正在读取个人主页…</p></section>'
  const page=app.querySelector('.profile')
  let person
  try { person=await profileInfo(id) }
  catch(err) {page.textContent=err.message;return}
  if(!page.isConnected) return
  if(!person) {page.textContent='未找到这个用户。';return}
  const own=person.id===profileId()
  const owner=person.id==='owner'
  const posts=articles.filter(p=>(p.author_id || 'owner')===person.id)
  document.title=person.nickname+'的个人主页 · 山间来信'
  page.innerHTML=`<div class="profile-head">
      <div class="profile-name">
        <div class="profile-initial" aria-hidden="true">${owner?'<img src="assets/peak.svg" alt="">':esc(Array.from(person.nickname)[0])}</div>
        <div><small>${owner?'站长':'读者'} · 个人主页</small><h1>${esc(person.nickname)}</h1></div>
      </div>
      <p class="profile-bio"></p>
      ${own?`<div class="row profile-links">
        <button id="editBio">${icon('feather')}编辑介绍</button>
        <a href="#/write">工作台</a>
        ${owner?'':'<a href="#/account">账号设置</a><button id="readerExit">退出登录</button>'}
      </div>
      <form hidden><label>个人介绍<textarea name="bio" maxlength="500" placeholder="写几句关于自己的话…"></textarea></label>
        <div class="row"><small>公开显示，最多 500 字</small><button type="button">取消</button><button class="primary">保存介绍</button></div>
        <p role="status"></p></form>`:''}
    </div>
    <h2>发布的文章 <small>${posts.length} 篇</small></h2>
    <div class="list">${posts.map(card).join('') || '<p class="muted">暂无可见的文章。</p>'}</div>`
  const bio=page.querySelector('.profile-bio')
  function showBio(){
    bio.textContent=person.bio || (own?'还没有填写个人介绍。':'这位作者还没有填写介绍。')
    bio.classList.toggle('muted',!person.bio)
  }
  showBio()
  if(!own) return
  if(!owner) page.querySelector('#readerExit').onclick=exitReader
  const form=page.querySelector('form')
  const links=page.querySelector('.profile-links')
  const field=form.elements.bio
  const status=form.querySelector('[role=status]')
  function edit(open) {
    form.hidden=!open
    bio.hidden=links.hidden=open
    status.textContent=''
    if(open) {field.value=person.bio;field.focus()}
  }
  page.querySelector('#editBio').onclick=()=>edit(true)
  form.querySelector('button[type=button]').onclick=()=>edit(false)
  form.onsubmit=async e=>{
    e.preventDefault()
    const value=field.value.trim()
    form.inert=true
    try {
      await updateProfile('bio',value)
      person.bio=value
      showBio()
      edit(false)
    } catch(err) {status.textContent=err.message}
    finally {form.inert=false}
  }
}

function about() {
  app.innerHTML = `<div class="page"><h1>关于山间来信</h1>
    <div class="banner"><img src="assets/mountain.webp" alt="山雾中的一座红顶小屋"></div>
    <div class="prose"><p>你好，欢迎来读信。</p>
    <p>这里收着旅途中的见闻、书页边的笔记，还有散步时冒出来的念头。把它们写下来，寄给偶然路过这里的你。</p>
    <p>如果是第一次来，可以从<a href="#/archive">归档</a>挑一篇慢慢读，也可以看看<a href="#/profile/owner">站长的个人主页</a>。</p>
    </div><p class="muted">无需注册即可点赞和留言。昵称和留言内容会公开显示，请勿填写私人信息。</p></div>`
}

const finder = $('#finder')
function search() {
  const term = $('#finder input').value.trim().toLowerCase()
  const items = articles.filter(p => [p.title,p.summary,p.body,p.category,p.author_name || '站长'].some(s=>s.toLowerCase().includes(term)))
  $('#results').innerHTML = items.map(p => `<a href="${url(p)}"><span>${esc(p.title)}</span><small>${p.category}</small></a>`).join('') || '<p class="muted">没有找到相关文章，换个词试试。</p>'
}
function openSearch() {
  $('#finder input').value = ''
  search()
  finder.showModal()
  $('#finder input').focus()
}
$('#search').innerHTML = icon('search')
$('#search').onclick = openSearch
$('#finder input').oninput = search
$('#finder button').innerHTML = icon('close')
finder.onclick = e => {
  if (e.target === finder || e.target.closest('a,button')) finder.close()
}
document.addEventListener('keydown',e=>{
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k'){
    e.preventDefault()
    openSearch()
  }
})
function theme(dark) {
  document.documentElement.classList.toggle('dark',dark)
  const toggle = $('#theme')
  toggle.innerHTML = icon(dark?'sun':'moon')
  toggle.title = dark?'切换到浅色':'切换到深色'
  toggle.setAttribute('aria-label',toggle.title)
}
theme(read('dark',false))
$('#theme').onclick = () => {
  const dark = !document.documentElement.classList.contains('dark')
  theme(dark)
  save('dark',dark)
}
app.addEventListener('click',async e=>{
  const button = e.target.closest('button')
  if (!button) return
  const {like,filter:category,layout:view} = button.dataset
  if (like) {
    button.disabled=true
    try {
      await react(reactions(like).liked?'unlike':'like',like)
      button.disabled=false
      updateCounts()
    } catch(err) {
      button.disabled=false
      notify(err.message)
    }
  }
  if (category || view) {
    if(category) filter=category
    if(view) {layout=view; save('view',view)}
    showCards()
  }
})
function route() {
  const [,page='',id,part] = location.hash.split('/')
  const post = page==='post' && articles.find(p=>p.id===id)
  if(page==='submit') {
    location.replace(id==='edit' && part?'#/write/edit/'+part:'#/write/new')
    return
  }
  const title = post ? post.title : ({archive:'归档',about:'关于',write:'工作台',account:'读者账号',guide:'使用文档',faq:'FAQ'})[page]
  document.title = title ? title+' · 山间来信' : '山间来信'
  document.querySelectorAll('nav a').forEach(a=>{
    if (a.hash==='#/'+page) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  })
  if (finder.open) finder.close()
  if (page==='guide') guide(app,icon)
  else if (page==='profile') profile(id || profileId() || 'owner')
  else if (page==='faq') faq(app,icon)
  else if (page==='account') readerPage(app,id==='register',icon)
  else if (page==='write') writer(app,icon)
  else if (page==='archive') archive()
  else if (page==='about') about()
  else if (post && app.dataset.post!==id) detail(post)
  else if (!page) {home(); if(!first) react('stats').then(updateCounts).catch(()=>{})}
  else if (!post) app.innerHTML='<div class="page"><h1>文章不存在或无权访问</h1><a href="#/">返回首页</a> · <a href="#/account">读者登录</a> · <a href="#/write/owner">站长登录</a></div>'
  first=false
  app.dataset.post = post ? id : ''
  if (part==='comments' && post) {
    $('#comments').scrollIntoView()
    $('#comments textarea').focus({preventScroll:true})
  } else window.scrollTo(0,0)
}
if (/^#(access_token|error)=/.test(location.hash)) history.replaceState(null,'','#/write')
app.innerHTML='<div class="page muted">正在读取文章…</div>'
try {
  const initialStats=react('stats').catch(()=>null)
  await loadArticles()
  route()
  initialStats.then(updateCounts)
  window.addEventListener('hashchange',route)
  window.addEventListener('sessionexpired',()=>{
    app.dataset.post=''
    route()
  })
} catch(error) {
  console.error(error)
  app.innerHTML='<div class="page">暂时无法打开文章，请刷新重试。</div>'
}
