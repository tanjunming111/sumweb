import { articleReview, contributor } from './submissions.js?v=12'
import { faqReview } from './faq.js?v=12'
import { readerPage, requests } from './accounts.js?v=12'
import { openReply, replyContext } from './replies.js?v=12'
import { inboxStatus, authorMessages, managePosts, reactions, react, signedIn, login, logout, writePost,
  changePassword, audiences, readerName, categories, covers, articles, escapeText as esc, markdown, save, read, notify } from './store.js?v=12'

function today() {
  const d = new Date()
  return new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10)
}
function download(name, content) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content],{type:'text/plain;charset=utf-8'}))
  link.download = name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}

function signIn(app,icon) {
  app.innerHTML=`<section class="page signin">
    <h1>登录工作台</h1>
    <div class="reader-links login-switch"><a href="#/write">← 读者登录</a><strong>站长登录</strong></div>
    <form method="post">
    <label>密码<input name="password" type="password" autocomplete="current-password" required></label>
    <p role="alert"></p>
    <button class="primary">登录工作台 ${icon('arrow')}</button></form>
    <a class="back" href="#/">← 返回首页</a>
  </section>`
  const form=app.querySelector('form')
  form.onsubmit=async e=>{
    e.preventDefault()
    const button=form.querySelector('button')
    button.disabled=true
    form.querySelector('[role=alert]').textContent='正在验证…'
    try {
      await login(form.elements.password.value,form)
      if (!form.isConnected) return
      if(location.hash==='#/write/owner') location.replace('#/write')
      else writer(app,icon)
    } catch(error) {
      form.querySelector('[role=alert]').textContent=error.message
    } finally {button.disabled=false}
  }
}

const draftKey=id=>id?'edit:'+id:'draft'
const listState={query:'',category:'',page:0,selected:new Set()}
const inMemoryDrafts=new Map()
function getDraft(key) {
  return inMemoryDrafts.get(key) ?? read(key,null)
}
function storeDraft(key,value) {
  const ok=save(key,value)
  if(ok || !value) inMemoryDrafts.delete(key)
  else inMemoryDrafts.set(key,value)
  return ok
}

function migrateDraft() {
  const old=read('draft',null)
  if (old?.revision && !read(draftKey(old.id),null) && save(draftKey(old.id),old)) save('draft',null)
}

export function writer(app,icon) {
  const [,,section,part]=location.hash.split('/')
  if(!signedIn()) {
    const adminPage=['owner','messages','requests','review','faq'].includes(section)
    if(readerName()) {
      if(adminPage) return location.replace('#/write')
      return contributor(app,icon,section,part)
    }
    if(adminPage) return signIn(app,icon)
    return readerPage(app,false,icon,()=>writer(app,icon))
  }
  migrateDraft()
  const inbox=section==='messages'
  const reviewing=section==='requests'
  const moderating=section==='review'
  const questions=section==='faq'
  if(section==='edit'||section==='new') {
    const post=section==='edit'?articles.find(p=>p.id===part):null
    if(section==='edit' && !post) {
      app.innerHTML='<div class="page"><h1>未找到文章</h1><a href="#/write">← 返回文章管理</a></div>'
      return
    }
    document.title=(post?'编辑文章':'写文章')+' · 山间来信'
    app.innerHTML='<div class="studio editor"></div>'
    editArticle(app.querySelector('.editor'),icon,post,id=>{
      if(!signedIn()) return signIn(app,icon)
      if(post) listState.selected.delete(post.id)
      if(!id) location.replace('#/write')
      else if(!post) location.replace('#/write/edit/'+id)
      else writer(app,icon)
    })
    return
  }
  document.title=(questions?'FAQ 审核':moderating?'文章审核':reviewing?'注册请求':inbox?'消息中心':'工作台')+' · 山间来信'
  app.innerHTML=`<div class="studio">
    <div class="studio-head">
      <h1>工作台</h1>
      <button id="account">修改密码</button><span></span><button id="exit">退出登录</button>
    </div>
    <div class="studio-tabs">
      <a href="#/write" ${inbox||reviewing||moderating||questions?'':'aria-current="page"'}>${icon('file')}文章管理</a>
      <a id="inboxLink" href="#/write/messages/likes" ${inbox?'aria-current="page"':''}>${icon('inbox')}消息中心<b class="unread" data-unread="total" hidden></b></a>
      <a id="requestsLink" href="#/write/requests" ${reviewing?'aria-current="page"':''}>${icon('readers')}注册请求<b class="unread" data-unread="pending" hidden></b></a>
      <a id="reviewLink" href="#/write/review" ${moderating?'aria-current="page"':''}>${icon('list')}文章审核<b class="unread" data-unread="submissions" hidden></b></a>
      <a id="faqLink" href="#/write/faq/pending" ${questions?'aria-current="page"':''}>${icon('comment')}FAQ 审核<b class="unread" data-unread="faq" hidden></b></a>
      <a id="newPost" class="primary" href="#/write/new">${icon('plus')}${getDraft('draft')?'继续写作':'写文章'}</a>
    </div>
    <section id="panel"></section>
    <dialog id="accountBox" aria-label="修改密码">
      <div class="row"><h2>修改密码</h2><button aria-label="关闭">${icon('close')}</button></div>
      <form id="passwordForm"><input type="password" name="password" autocomplete="new-password" aria-label="新密码" minlength="12" placeholder="新密码，至少 12 位" required>
      <input type="password" name="repeat" autocomplete="new-password" aria-label="再次输入密码" placeholder="再次输入密码" required>
      <button class="primary">保存新密码</button></form>
    </dialog>
  </div>`
  const $=s=>app.querySelector(s)
  const box=$('#accountBox')
  $('#account').onclick=()=>box.showModal()
  box.querySelector('.row button').onclick=()=>box.close()
  box.onclose=()=>box.querySelector('form').reset()
  $('#exit').onclick=async ()=>{
    listState.query=listState.category=''
    listState.page=0
    listState.selected.clear()
    inMemoryDrafts.clear()
    const pending=logout()
    if(location.hash==='#/write') writer(app,icon)
    else location.replace('#/write')
    try {await pending} catch {notify('本机已退出，远程会话注销未确认')}
  }
  $('#passwordForm').onsubmit=async e=>{
    e.preventDefault()
    const account=e.currentTarget
    if(account.elements.password.value!==account.elements.repeat.value) return notify('两次输入不一致')
    const button=account.querySelector('button')
    button.disabled=true
    try {
      await changePassword(account.elements.password.value)
      box.close()
      notify('密码已更新，请妥善保存新密码')
    } catch(err) { box.close(); notify(err.message) }
    finally {button.disabled=false}
  }
  const signOutIfExpired=()=>{ if(!signedIn() && box.isConnected) signIn(app,icon) }
  const sync=watchInbox(app.querySelector('.studio'),signOutIfExpired)
  if(questions) return faqReview($('#panel'),icon,part,signOutIfExpired,sync)
  if(moderating) return articleReview($('#panel'),icon,part==='history',signOutIfExpired,sync)
  if(reviewing) return requests($('#panel'),icon,part==='history',signOutIfExpired,sync)
  if(inbox) return messages($('#panel'),icon,part==='comments'?'comments':'likes',signOutIfExpired,sync)
  sync()
  library($('#panel'),icon,signOutIfExpired)
}

function library(panel,icon,checkLogin) {
  panel.innerHTML=`<section class="library" aria-label="文章列表">
    <div class="library-tools">
      <label class="title-search">${icon('search')}<input id="query" type="search" aria-label="搜索文章标题" placeholder="搜索文章标题"></label>
      <select id="category" aria-label="按分类筛选"><option value="">全部分类</option>${categories.map(c=>`<option>${c}</option>`).join('')}</select>
      <small id="total" aria-live="polite"></small>
    </div>
    <div class="selection">
      <label><input type="checkbox" id="all">全选本页</label>
      <span id="chosen" aria-live="polite"></span><button id="clear" hidden>取消选择</button>
      <div id="bulk">
        <button data-op="category" disabled>${icon('list')}批量修改分类</button>
        <button class="danger" data-op="delete" disabled>${icon('trash')}批量删除</button>
      </div>
    </div>
    <div class="columns" aria-hidden="true">
      <span>文章标题</span><span>分类</span><span>发布日期</span><span>点赞</span><span>评论</span><span>操作</span>
    </div>
    <ul id="posts"></ul>
    <div class="pager" hidden><button id="prev">上一页</button><small></small><button id="next">下一页</button></div>
  </section>
  <dialog id="confirmPosts" aria-labelledby="bulkTitle"></dialog>`
  const $=s=>panel.querySelector(s)
  const list=$('#posts')
  const {selected}=listState
  const size=12
  let visible=[]
  $('#query').value=listState.query
  $('#category').value=listState.category
  function draw() {
    const search=listState.query.trim().toLowerCase()
    const category=listState.category
    const filtered=articles.filter(p=>(!category||category===p.category) && p.title.toLowerCase().includes(search))
    const pages=Math.ceil(filtered.length/size)
    const page=listState.page=Math.min(listState.page,Math.max(0,pages-1))
    visible=filtered.slice(page*size,(page+1)*size)
    $('.pager').hidden=pages<=1
    $('.pager small').textContent=(page+1)+' / '+pages
    $('#prev').disabled=page===0
    $('#next').disabled=page+1>=pages
    $('#total').textContent='共 '+filtered.length+' 篇'
    list.innerHTML=visible.map(p=>{
      const r=reactions(p.id)
      return `<li class="book" data-id="${p.id}">
        <input type="checkbox" aria-label="选择《${esc(p.title)}》" value="${p.id}">
        <a class="article-title" href="#/post/${p.id}" title="查看《${esc(p.title)}》">
          <img src="assets/${p.cover}.webp" alt=""><b>${esc(p.title)}${p.author_name && p.author_name!=='站长'?' · '+esc(p.author_name):''}${p.visibility && p.visibility!=='public'?` <small>${audiences[p.visibility]}</small>`:''}</b>
          ${getDraft(draftKey(p.id))?'<small>草稿</small>':''}
        </a>
        <span class="book-category">${esc(p.category)}</span>
        <time datetime="${p.date}">${p.date}</time>
        <span class="stat" aria-label="点赞 ${r.likes}">${icon('heart')}${r.likes}</span>
        <span class="stat" aria-label="评论 ${r.count}">${icon('comment')}${r.count}</span>
        <a class="open-post" href="#/write/edit/${p.id}" aria-label="编辑《${esc(p.title)}》">${icon('feather')}编辑</a>
      </li>`
    }).join('') || '<li class="empty">暂无符合条件的文章</li>'
    selection()
  }
  function selection() {
    const count=visible.filter(p=>selected.has(p.id)).length
    $('#all').disabled=visible.length===0
    $('#all').checked=count>0 && count===visible.length
    $('#all').indeterminate=count>0 && count<visible.length
    $('#chosen').textContent='已选 '+selected.size+' 篇'
    $('#clear').hidden=!selected.size
    for(const button of panel.querySelectorAll('#bulk button')) button.disabled=!selected.size
    for(const input of list.querySelectorAll('input')) input.checked=selected.has(input.value)
  }
  function changePage(delta) {
    listState.page+=delta
    draw()
    panel.scrollIntoView({block:'start'})
  }
  list.onchange=e=>{
    const {value,checked}=e.target
    checked?selected.add(value):selected.delete(value)
    selection()
  }
  $('#all').onchange=e=>{
    for(const p of visible) e.target.checked?selected.add(p.id):selected.delete(p.id)
    selection()
  }
  $('#clear').onclick=()=>{selected.clear();selection()}
  $('#query').oninput=$('#category').onchange=()=>{
    selected.clear()
    listState.page=0
    listState.query=$('#query').value
    listState.category=$('#category').value
    draw()
  }
  $('#prev').onclick=()=>changePage(-1)
  $('#next').onclick=()=>changePage(1)
  $('#bulk').onclick=e=>{
    const op=e.target.closest('button')?.dataset.op
    if(!op || !selected.size) return
    if(selected.size>500) return notify('每次最多管理 500 篇文章，请分批操作')
    const batch=articles.filter(p=>selected.has(p.id))
    confirmBatch($('#confirmPosts'),batch,op,async category=>{
      const changes=await managePosts(batch,op,category)
      for(const p of batch) {
        const key=draftKey(p.id)
        const draft=getDraft(key)
        if(!draft) continue
        if(op==='delete') storeDraft(key,null)
        else if(draft.revision===p.revision) storeDraft(key,{...draft,...changes.get(p.id)})
      }
      if(!panel.isConnected) return
      selected.clear()
      draw()
      notify('已'+(op==='delete'?'删除':'更新')+' '+batch.length+' 篇文章')
    },checkLogin)
  }
  draw()
  react('stats').then(()=>{if(panel.isConnected)draw()}).catch(()=>notify('互动统计暂时无法更新'))
}

function confirmBatch(dialog,posts,operation,apply,checkLogin) {
  const remove=operation==='delete'
  dialog.innerHTML=`<h2 id="bulkTitle">${remove?'删除':'修改分类'} · ${posts.length} 篇</h2>
    <ul>${posts.map(p=>`<li>${esc(p.title)}</li>`).join('')}</ul>
    ${remove?'<p class="danger">将永久删除以上文章、关联的点赞和评论，以及本机对应的编辑草稿。此操作无法撤销。</p>':
      `<label>移至分类 <select required><option value="">请选择</option>${categories.map(c=>`<option>${c}</option>`).join('')}</select></label>`}
    <p role="alert"></p>
    <div class="row"><button class="cancel">取消</button><button class="primary ${remove?'destructive':''}">${remove?'确认永久删除':'确认修改'}</button></div>`
  const ok=dialog.querySelector('.primary')
  const select=dialog.querySelector('select')
  dialog.querySelector('.cancel').onclick=()=>dialog.close()
  dialog.oncancel=e=>{ if(ok.disabled)e.preventDefault() }
  ok.onclick=async()=>{
    if(select && !select.reportValidity()) return
    dialog.inert=ok.disabled=true
    try {
      await apply(select?.value)
      dialog.close()
    } catch(err) {
      dialog.querySelector('[role=alert]').textContent=err.message
      if(!signedIn()){dialog.close();checkLogin()}
    } finally {dialog.inert=ok.disabled=false}
  }
  dialog.showModal()
}

function watchInbox(studio,checkLogin) {
  let sequence=0
  async function sync(kind=null,ids=[],all=false) {
    const request=++sequence
    try {
      const counts=await inboxStatus(kind,ids,all)
      if(!studio.isConnected || request!==sequence) return
      counts.total=counts.likes+counts.comments
      for(const badge of studio.querySelectorAll('[data-unread]')) {
        const n=counts[badge.dataset.unread] || 0
        badge.hidden=n===0
        badge.textContent=n>99?'99+':String(n)
        const labels={faq:' 条待审核问题',submissions:' 篇待审核稿件',pending:' 条注册申请'}
        badge.setAttribute('aria-label',n+(labels[badge.dataset.unread] || ' 条未读消息'))
      }
      const markAll=studio.querySelector('#markAll')
      if(markAll) markAll.hidden=counts.total===0
      else studio.querySelector('#inboxLink').href='#/write/messages/'+(counts.comments&&!counts.likes?'comments':'likes')
      if(all) notify('已标记全部消息为已读')
    } catch(err) {
      if(!studio.isConnected) return
      if(!signedIn()) checkLogin()
      else if(ids.length || all) notify('已读状态未同步，请刷新重试')
    }
  }
  // Only poll counts while the authenticated workspace is visible.
  function stop() {
    clearInterval(timer)
    document.removeEventListener('visibilitychange',poll)
    window.removeEventListener('hashchange',stop)
  }
  function poll() {
    if(!studio.isConnected || !signedIn()) return stop()
    if(!document.hidden) sync()
  }
  const timer=setInterval(poll,45000)
  window.addEventListener('hashchange',stop,{once:true})
  document.addEventListener('visibilitychange',poll)
  return sync
}

function messages(panel,icon,kind,checkLogin,sync) {
  const likes=kind==='likes'
  panel.innerHTML=`<div class="mailbox">
    <div class="feed-tools">
      <a href="#/write/messages/likes" ${likes?'aria-current="page"':''}>${icon('heart')}点赞 <span id="likesCount"></span><b class="unread" data-unread="likes" hidden></b></a>
      <a href="#/write/messages/comments" ${likes?'':'aria-current="page"'}>${icon('comment')}评论 <span id="commentsCount"></span><b class="unread" data-unread="comments" hidden></b></a>
      <button id="markAll" hidden>全部已读</button><button id="refresh">${icon('refresh')}刷新</button>
    </div>
    <div class="events"></div><p class="feed-state" role="status"></p>
    <button class="load-more" hidden>加载更多</button>
  </div>`
  const $=s=>panel.querySelector(s)
  const list=$('.events')
  const more=$('.load-more')
  const state=$('.feed-state')
  const refresh=$('#refresh')
  let cursor=null
  const formatter=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
  function entry(c) {
    const date=c.created_at?`<time datetime="${esc(c.created_at)}">${formatter.format(new Date(c.created_at))}</time>`:'<span class="unknown">历史点赞 · 时间未知</span>'
    return `<article class="event ${likes?'like-event':''}" data-item="${c.id}" data-post="${c.post_id}">
      <div class="stamp">${icon(likes?'heart':'comment')}</div>
      <div class="event-text">
        <div class="event-line"><strong>${c.by_author?'站长':esc(c.nickname || '匿名读者')}</strong>${c.by_author?'<span class="owner-tag">作者</span>':c.member || (likes && c.nickname)?'<span class="owner-tag">读者</span>':''}${likes?'赞了文章':c.thread_id?replyContext(c):'发表了评论'}${date}</div>
        ${likes?'':`<p>${esc(c.body)}</p>`}
        <div class="event-links">
          <a href="#/post/${c.post_id}${likes?'':'/comments'}">《${esc(c.title)}》</a>
          ${likes?'':`<button data-reply>${c.replied?'再次回复':'回复'}</button><button class="remove-comment" aria-label="删除评论">${icon('trash')}删除</button>`}
        </div>
      </div>
      <a href="#/write/edit/${c.post_id}" class="quick-edit" title="编辑文章">${icon('feather')}编辑</a>
      <a href="#/post/${c.post_id}" class="event-art" aria-label="阅读《${esc(c.title)}》"><img src="assets/${c.cover}.webp" alt=""></a>
    </article>`
  }
  function setBusy(value) {
    if(value && refresh.disabled) return false
    $('#markAll').disabled=more.disabled=refresh.disabled=value
    return true
  }
  async function load(append=false) {
    if(refresh.disabled) return
    if(!append && [...list.querySelectorAll('.reply-form textarea')].some(el=>el.value) && !confirm('刷新会清空正在输入的回复，继续吗？')) return
    setBusy(true)
    state.textContent='正在读取消息…'
    try {
      const result=await authorMessages(kind,append?cursor:null)
      if(!panel.isConnected) return
      $('#likesCount').textContent=result.likes
      $('#commentsCount').textContent=result.comments
      const page=result.entries.slice(0,20)
      if(!append) list.replaceChildren()
      list.insertAdjacentHTML('beforeend',page.map(entry).join(''))
      cursor=page.at(-1)
      sync(kind,page.filter(c=>c.unread).map(c=>c.id))
      more.hidden=result.entries.length<=20
      state.textContent=list.children.length?'':likes?'还没有收到点赞':'还没有收到评论'
    } catch(err) {
      if(panel.isConnected) {state.textContent=err.message+'，请点击刷新';checkLogin()}
    } finally {setBusy(false)}
  }
  list.onclick=async e=>{
    const row=e.target.closest('.event')
    if(!row || refresh.disabled) return
    if(e.target.closest('[data-reply]')) {
      openReply({
        host:row.querySelector('.event-text'),article:row.dataset.post,target:row.dataset.item,
        name:row.querySelector('strong').textContent,busy:setBusy,
        sent:items=>{
          row.querySelector('[data-reply]').textContent='再次回复'
          const reply=items.filter(c=>c.by_author && c.parent_id===row.dataset.item).at(-1)
          if(reply) {
            list.insertAdjacentHTML('afterbegin',entry({...reply,post_id:row.dataset.post,
              title:articles.find(p=>p.id===row.dataset.post)?.title || '',
              cover:articles.find(p=>p.id===row.dataset.post)?.cover || 'mountain'}))
            $('#commentsCount').textContent=Number($('#commentsCount').textContent)+1
          }
        }
      })
      return
    }
    const remove=e.target.closest('.remove-comment')
    if(!remove || !confirm('删除这条公开评论？其他人的回复将保留。')) return
    setBusy(true)
    remove.disabled=true
    try {
      await react('remove',row.dataset.post,{target:row.dataset.item})
      if(!panel.isConnected) return
      row.remove()
      $('#commentsCount').textContent=Number($('#commentsCount').textContent)-1
      if(!list.childElementCount && more.hidden) state.textContent='还没有收到评论'
      sync()
      notify('评论已删除')
    } catch(err){ notify(err.message); checkLogin() }
    finally {setBusy(false);remove.disabled=false}
  }
  $('#markAll').onclick=async()=>{
    if(!setBusy(true)) return
    try {await sync(null,[],true)} finally {setBusy(false)}
  }
  more.onclick=()=>load(true)
  refresh.onclick=()=>load()
  load()
}

function editArticle(root,icon,post,onFinish) {
  const key = draftKey(post?.id)
  const local = getDraft(key)
  const stale = post && local && local.revision!==post.revision
  root.innerHTML = `<div class="writing-bar">
      <a id="backList" href="#/write">← 文章管理</a>
      <h1>${post?'编辑文章':'写文章'}</h1>
      <span id="status" role="status"></span>
      <button id="publish" class="primary" type="submit" form="draft">发布文章</button>
    </div>
    <p class="conflict" ${stale?'':'hidden'}>线上版本已更改。请先导出当前草稿，再点「还原」载入新版本。</p>
    <form id="draft">
      <input aria-label="文章标题" name="title" maxlength="60" placeholder="文章标题" required>
      <div class="row meta-fields">
        <label>分类 <select name="category">${categories.map(c=>`<option>${c}</option>`).join('')}</select></label>
        <label>日期 <input name="date" type="date" required min="1900-01-01" max="9999-12-31"></label>
        <label>可见范围 <select name="visibility" required>${Object.entries(audiences).filter(([key])=>key!=='self'||post?.author_id).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label>
        ${post?`<a class="view-link" href="#/post/${post.id}">查看原文 ${icon('arrow')}</a>`:''}
      </div>
      <details class="art-picker">
        <summary>摘要和封面</summary>
        <input name="summary" maxlength="120" aria-label="文章摘要" placeholder="文章摘要（选填，默认截取正文）">
        <fieldset><legend hidden>选择封面</legend><div class="covers">${covers.map((c,i)=>`<label><input type="radio" name="cover" value="${c}"><img alt="${['海岸','读书','黄昏','森林','湖泊','写作','山间'][i]}" src="assets/${c}.webp"></label>`).join('')}</div></fieldset>
      </details>
      <div class="row modes">
        <button type="button" id="edit" aria-pressed="true">编辑</button>
        <button type="button" id="preview" aria-pressed="false">预览</button>
        <button type="button" id="upload">${icon('up')}${post?'导入替换':'导入文章'}</button>
        <input type="file" accept=".md,.markdown,.txt" hidden id="file">
        <small id="count"></small>
      </div>
      <textarea name="body" aria-label="文章正文" placeholder="从这里开始写作，支持 Markdown 排版。" required></textarea>
      <div id="render" class="prose" hidden></div>
    </form>
    <div class="row draft-tools">
      <button id="backup">${icon('down')}导出 Markdown</button>
      <button id="reset">${post?'还原':'清空'}</button>
      <button id="deletePost" hidden>${icon('trash')}删除文章</button>
    </div>`
  const $ = selector => root.querySelector(selector)
  const form = $('#draft')
  const fields = form.elements
  const empty = {title:'',body:'',summary:'',category:categories[0],date:today(),cover:'type',visibility:post?.visibility ?? 'public'}
  let draftId,revision
  function values() {
    return {...Object.fromEntries(new FormData(form)),id:draftId,revision}
  }
  function changed() {
    $('#count').textContent = fields.body.value.trim().length+' 字'
    const saved=storeDraft(key,values())
    $('#status').textContent = saved?'草稿已存本机':'保存失败，请先导出'
    if (fields.body.hidden) mode(true)
  }
  function fill(draft) {
    draftId = draft.id || crypto.randomUUID()
    revision = draft.revision
    $('#deletePost').hidden=!revision
    $('#publish').textContent=revision?'更新文章':'发布文章'
    for (const key of Object.keys(empty)) fields[key].value = draft[key] ?? empty[key]
    $('#count').textContent=fields.body.value.trim().length+' 字'
    $('#status').textContent=inMemoryDrafts.has(key)?'未保存，请先导出':getDraft(key)?'已恢复本机草稿':''
    mode(false)
  }
  function mode(preview) {
    fields.body.hidden = preview
    $('#render').hidden = !preview
    $('#preview').setAttribute('aria-pressed',preview)
    $('#edit').setAttribute('aria-pressed',!preview)
    if (preview) $('#render').innerHTML=markdown(fields.body.value) || '<p class="muted">正文为空</p>'
  }
  const replace = () => !(fields.title.value || fields.body.value || fields.summary.value) || confirm('这会覆盖当前草稿。已导出需要保留的内容吗？')

  form.oninput = changed
  $('#reset').onclick=()=>{
    if (!replace()) return
    storeDraft(key,null)
    fill(post || empty)
    $('.conflict').hidden=true
  }
  $('#upload').onclick = ()=> $('#file').click()
  $('#file').onchange = async e => {
    const file = e.target.files[0]
    if (!file) return
    e.target.value=''
    if (!/\.(md|markdown|txt)$/i.test(file.name) || file.size > 1024*1024) return notify('请使用 1 MB 以内的 Markdown 或纯文本文件')
    try {
      const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).trim()
      if(!form.isConnected) return
      if(!text) return notify('文件内容为空')
      const heading = text.match(/^#\s+([^\n]+)\r?\n/)
      if (post?confirm('将文件导入《'+post.title+'》的编辑草稿并覆盖本机修改？如需新建文章，请先点击「写文章」。'):replace()) {
        fill({...values(),summary:'',title:(heading?.[1] || file.name.replace(/\.[^.]+$/,'')).trim().slice(0,60),body:text.slice(heading?.[0].length||0).trim()})
        changed()
        notify('已导入本地草稿')
      }
    } catch { notify('无法读取文件，请使用 UTF-8 编码') }
  }
  $('#edit').onclick = ()=> {mode(false);fields.body.focus({preventScroll:true})}
  $('#preview').onclick = ()=> mode(true)
  $('#backup').onclick = ()=> {
    const {title,body} = values()
    download((title||'草稿')+'.md','# '+title+'\n\n'+body)
  }
  fields.body.oninvalid = ()=> mode(false)
  form.onsubmit = async e=>{
    e.preventDefault()
    const post = values()
    post.title = post.title.trim()
    post.body = post.body.trim()
    if(!post.title || !post.body) return notify('请填写标题和正文')
    post.summary = post.summary.trim() || post.body.replace(/\s+/g,' ').slice(0,70)
    if (!confirm(`确认${revision?'更新':'发布'}文章？\n可见范围为「${audiences[post.visibility]}」。`)) return
    await submit(post,false)
  }
  $('#deletePost').onclick=async ()=>{
    if(!revision || !confirm('永久删除这篇文章及全部评论和点赞？此操作无法撤销。')) return
    await submit(values(),true)
  }

  async function submit(postData,remove) {
    if(!$('.conflict').hidden) return notify('线上版本已更改，请先备份草稿并还原')
    root.inert=true
    try {
      const result=await writePost(postData,remove)
      storeDraft(key,null)
      if (form.isConnected) onFinish(remove?null:result.id)
      notify(remove?'文章已删除':post?'文章已更新':'文章已发布')
    } catch(err) {
      notify(err.message)
      if(!signedIn() && form.isConnected) onFinish()
    } finally {root.inert=false}
  }
  fill(local || post || empty)
}
