import { authorMessages, managePosts, reactions, react, signedIn, login, logout, writePost, changePassword, categories, covers, articles, escapeText as esc, markdown, save, read, notify } from './store.js?v=3'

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
    <h1>作者登录</h1><p class="muted">仅限站长。读者无需登录即可点赞和评论。</p>
    <form><label>邮箱<input name="email" type="email" autocomplete="username" placeholder="站长邮箱" required></label>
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
      await login(form.elements.email.value.trim(),form.elements.password.value)
      if (form.isConnected) writer(app,icon)
      else await logout()
    } catch(error) {
      form.querySelector('[role=alert]').textContent=error.message
    } finally {button.disabled=false}
  }
}



const draftKey=id=>id?'edit:'+id:'draft'
const mobile=()=>matchMedia('(max-width: 820px)').matches

function migrateDraft() {
  const old=read('draft',null)
  if (old?.revision && !read(draftKey(old.id),null) && save(draftKey(old.id),old)) save('draft',null)
}

export function writer(app,icon) {
  if(!signedIn()) return signIn(app,icon)
  migrateDraft()
  const [,,section,part]=location.hash.split('/')
  const inbox=section==='messages'
  const editorLink=section==='edit'
  document.title=(inbox?'消息中心':'作者工作台')+' · 山间来信'
  app.innerHTML=`<div class="studio">
    <div class="studio-head">
      <h1>作者工作台</h1>
      <button id="account">修改密码</button><span></span><button id="exit">退出登录</button>
    </div>
    <div class="studio-tabs">
      <a href="#/write" ${inbox?'':'aria-current="page"'}>${icon('file')}文章管理</a>
      <a href="#/write/messages/likes" ${inbox?'aria-current="page"':''}>${icon('inbox')}消息中心</a>
      <button id="newPost" class="primary">${icon('plus')}写文章</button>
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
    const pending=logout()
    signIn(app,icon)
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
  if(inbox) {
    $('#newPost').onclick=()=>location.hash='#/write/new'
    return messages($('#panel'),icon,part==='comments'?'comments':'likes',signOutIfExpired)
  }
  const initial=editorLink?articles.find(p=>p.id===part):null
  if(editorLink || section==='new') history.replaceState(null,'','#/write')
  library($('#panel'),icon,initial,!!initial||section==='new',signOutIfExpired)
}

function library(panel,icon,initial,showEditor,checkLogin) {
  panel.innerHTML=`<aside class="shelf">
    <div class="shelf-tools">
      <label>${icon('search')}<input id="query" type="search" aria-label="搜索文章标题" placeholder="搜索文章标题"></label>
      <select id="category" aria-label="按分类筛选"><option value="">全部分类</option>${categories.map(c=>`<option>${c}</option>`).join('')}</select>
    </div>
    <div class="selection"><label><input type="checkbox" id="all">全选本页</label>
      <small id="total"></small><button id="clear" hidden>取消选择</button>
    </div>
    <div id="bulk" hidden>
      <button data-op="category">修改分类</button>
      <button class="danger" data-op="delete">${icon('trash')}批量删除</button>
    </div>
    <div id="posts"></div>
    <div class="pager" hidden><button id="prev">上一页</button><small></small><button id="next">下一页</button></div>
  </aside>
  <div class="edit-side">
    <button id="backList">← 文章列表</button>
    <div class="editor"></div>
  </div>
  <dialog id="confirmPosts" aria-labelledby="bulkTitle"></dialog>`
  const $=s=>panel.querySelector(s)
  const editor=$('.editor')
  const list=$('#posts')
  const selected=new Set()
  const size=12
  let page=initial?Math.max(0,Math.floor(articles.indexOf(initial)/size)):0,visible=[],active=null
  function draw() {
    const search=$('#query').value.trim().toLowerCase()
    const category=$('#category').value
    const filtered=articles.filter(p=>(!category||category===p.category) && p.title.toLowerCase().includes(search))
    const pages=Math.ceil(filtered.length/size)
    page=Math.min(page,Math.max(0,pages-1))
    visible=filtered.slice(page*size,(page+1)*size)
    $('.pager').hidden=pages<=1
    $('.pager small').textContent=(page+1)+' / '+pages
    $('#prev').disabled=page===0
    $('#next').disabled=page+1>=pages
    list.innerHTML=visible.map(p=>{
      const r=reactions(p.id)
      return `<div class="book" data-id="${p.id}">
        <input type="checkbox" aria-label="选择《${esc(p.title)}》" value="${p.id}" ${selected.has(p.id)?'checked':''}>
        <button class="open-post" title="编辑《${esc(p.title)}》" aria-pressed="${active===p.id}">
          <img src="assets/${p.cover}.webp" alt="">
          <span class="book-info"><b>${esc(p.title)}</b>
          <small><span>${esc(p.category)}</span>${p.date}<i>${icon('heart')}${r.likes}</i><i>${icon('comment')}${r.count}</i></small></span>
        </button></div>`
    }).join('') || '<p class="empty">暂无符合条件的文章</p>'
    list.dataset.total=filtered.length
    selection()
    markDrafts()
  }
  function markDrafts() {
    for (const el of list.children) {
      if(el.dataset.id) el.classList.toggle('has-draft',!!read(draftKey(el.dataset.id),null))
    }
  }
  function selection() {
    const count=visible.filter(p=>selected.has(p.id)).length
    $('#all').disabled=visible.length===0
    $('#all').checked=count>0 && count===visible.length
    $('#all').indeterminate=count>0 && count<visible.length
    $('#total').textContent=selected.size?'已选 '+selected.size+' 篇':'共 '+list.dataset.total+' 篇'
    $('#clear').hidden=$('#bulk').hidden=!selected.size
    for(const input of list.querySelectorAll('input')) input.checked=selected.has(input.value)
  }
  function open(post,navigate=true) {
    if(editor.dataset.unsaved==='true' && !confirm('草稿未能保存，离开将丢失修改。仍要离开吗？')) return
    active=post?.id || null
    for(const btn of list.querySelectorAll('button')) btn.setAttribute('aria-pressed',btn.parentNode.dataset.id===active)
    panel.classList.toggle('editing',navigate)
    editArticle(editor,icon,post,id=>{
      if(!signedIn()) return checkLogin()
      selected.clear()
      $('#query').value=$('#category').value=''
      page=Math.max(0,Math.floor(articles.findIndex(p=>p.id===id)/size))
      draw()
      open(articles.find(p=>p.id===id),!!id)
      refreshStats()
    })
    if(mobile() && navigate) panel.scrollIntoView()
  }
  function refreshStats() {
    react('stats').then(()=>{if(panel.isConnected)draw()}).catch(()=>notify('互动统计暂时无法更新'))
  }
  editor.addEventListener('draftchange',()=>{
    const item=list.querySelector('[aria-pressed=true]')
    if(item) item.closest('.book').classList.toggle('has-draft',editor.dataset.draft==='true')
  })
  panel.closest('.studio').querySelector('#newPost').onclick=()=>open(null)
  $('#backList').onclick=()=>{
    panel.classList.remove('editing')
    panel.scrollIntoView()
  }
  list.onclick=e=>{
    const button=e.target.closest('button')
    if(button) open(articles.find(p=>p.id===button.parentElement.dataset.id))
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
  $('#query').oninput=$('#category').onchange=()=>{selected.clear();page=0;draw()}
  $('#prev').onclick=()=>{page--;draw();list.scrollTop=0}
  $('#next').onclick=()=>{page++;draw();list.scrollTop=0}
  $('#bulk').onclick=e=>{
    const op=e.target.closest('button')?.dataset.op
    if(!op || !selected.size) return
    if(selected.size>500) return notify('每次最多管理 500 篇文章，请分批操作')
    if(editor.dataset.unsaved==='true') return notify('请先导出未保存的草稿')
    const batch=articles.filter(p=>selected.has(p.id))
    confirmBatch($('#confirmPosts'),batch,op,async category=>{
      const changes=await managePosts(batch,op,category)
      for(const p of batch) {
        const key=draftKey(p.id)
        const draft=read(key,null)
        if(!draft) continue
        if(op==='delete') save(key,null)
        else if(draft.revision===p.revision) save(key,{...draft,...changes.get(p.id)})
      }
      if(!panel.isConnected) return
      selected.clear()
      draw()
      if(changes.has(active)) open(articles.find(p=>p.id===active),false)
      notify('已'+(op==='delete'?'删除':'更新')+' '+batch.length+' 篇文章')
    },checkLogin)
  }
  draw()
  open(initial || (showEditor||read('draft',null)?null:articles[0]),showEditor)
  refreshStats()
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

function messages(panel,icon,kind,checkLogin) {
  const likes=kind==='likes'
  panel.innerHTML=`<div class="mailbox">
    <div class="feed-tools">
      <a href="#/write/messages/likes" ${likes?'aria-current="page"':''}>${icon('heart')}点赞 <span id="likesCount"></span></a>
      <a href="#/write/messages/comments" ${likes?'':'aria-current="page"'}>${icon('comment')}评论 <span id="commentsCount"></span></a>
      <button id="refresh">${icon('refresh')}刷新</button>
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
        <div class="event-line"><strong>${likes?'匿名读者':esc(c.nickname)}</strong>${likes?'赞了你的文章':'发表了评论'}${date}</div>
        ${likes?'':`<p>${esc(c.body)}</p>`}
        <div class="event-links">
          <a href="#/post/${c.post_id}${likes?'':'/comments'}">《${esc(c.title)}》</a>
          ${likes?'':`<button class="remove-comment" aria-label="删除评论">${icon('trash')}删除</button>`}
        </div>
      </div>
      <a href="#/write/edit/${c.post_id}" class="quick-edit" title="编辑文章">${icon('feather')}编辑</a>
      <a href="#/post/${c.post_id}" class="event-art" aria-label="阅读《${esc(c.title)}》"><img src="assets/${c.cover}.webp" alt=""></a>
    </article>`
  }
  async function load(append=false) {
    if(refresh.disabled) return
    more.disabled=refresh.disabled=true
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
      more.hidden=result.entries.length<=20
      state.textContent=list.children.length?'':likes?'还没有收到点赞':'还没有收到评论'
    } catch(err) {
      if(panel.isConnected) {state.textContent=err.message+'，请点击刷新';checkLogin()}
    } finally {more.disabled=refresh.disabled=false}
  }
  list.onclick=async e=>{
    const remove=e.target.closest('.remove-comment')
    if(!remove || refresh.disabled || !confirm('删除这条公开评论？此操作无法撤销。')) return
    const row=remove.closest('.event')
    refresh.disabled=more.disabled=remove.disabled=true
    try {
      await react('remove',row.dataset.post,{target:row.dataset.item})
      if(!panel.isConnected) return
      row.remove()
      $('#commentsCount').textContent=Number($('#commentsCount').textContent)-1
      if(!list.childElementCount && more.hidden) state.textContent='还没有收到评论'
      notify('评论已删除')
    } catch(err){ notify(err.message); checkLogin() }
    finally {refresh.disabled=more.disabled=remove.disabled=false}
  }
  more.onclick=()=>load(true)
  refresh.onclick=()=>load()
  load()
}

function editArticle(root,icon,post,onFinish) {
  const key = draftKey(post?.id)
  const local = read(key,null)
  const stale = post && local && local.revision!==post.revision
  root.innerHTML = `<div class="row draft-tools">
      <strong>${post?'编辑文章':'新文章'}</strong>
      ${post?`<a class="view-link" href="#/post/${post.id}">查看原文 ${icon('arrow')}</a>`:''}
      <button id="upload">${icon('up')}${post?'导入替换':'导入文章'}</button>
      <input type="file" accept=".md,.markdown,.txt" hidden id="file">
      <button id="reset">${post?'还原':'清空'}</button>
    </div>
    <p class="conflict" ${stale?'':'hidden'}>线上版本已更改。请先导出当前草稿，再点「还原」载入新版本。</p>
    <form id="draft">
      <input aria-label="文章标题" name="title" maxlength="60" placeholder="文章标题" required>
      <div class="row"><label>分类 <select name="category">${categories.map(c=>`<option>${c}</option>`).join('')}</select></label>
      <label>日期 <input name="date" type="date" required min="1900-01-01" max="9999-12-31"></label></div>
      <details class="art-picker"><summary>选择封面</summary><fieldset><legend hidden>选择封面</legend><div class="covers">${covers.map((c,i)=>`<label><input type="radio" name="cover" value="${c}"><img alt="${['海岸','读书','黄昏','森林','湖泊','写作','山间'][i]}" src="assets/${c}.webp"></label>`).join('')}</div></fieldset></details>
      <input name="summary" maxlength="120" aria-label="文章摘要" placeholder="文章摘要（选填，默认截取正文）">
      <div class="row modes"><button type="button" id="edit" aria-pressed="true">编辑</button><button type="button" id="preview" aria-pressed="false">预览</button><small id="count"></small></div>
      <textarea name="body" aria-label="文章正文" placeholder="从这里开始写作，支持 Markdown 排版。也可以导入 UTF-8 编码的 .md 或 .txt 文件。" required></textarea>
      <div id="render" class="prose" hidden></div>
      <div class="row exports"><span id="status" role="status"></span><button type="button" id="backup">${icon('down')}导出 Markdown</button><button type="button" id="deletePost" hidden>删除文章</button><button id="publish" class="primary">发布文章</button></div>
    </form>
  `
  const $ = selector => root.querySelector(selector)
  const form = $('#draft')
  const fields = form.elements
  const empty = {title:'',body:'',summary:'',category:categories[0],date:today(),cover:'type'}
  let draftId,revision
  function values() {
    return {...Object.fromEntries(new FormData(form)),id:draftId,revision}
  }
  function changed() {
    $('#count').textContent = fields.body.value.trim().length+' 字'
    const saved=save(key,values())
    $('#status').textContent = saved?'草稿已存本机':'保存失败，请先导出'
    root.dataset.unsaved=String(!saved)
    root.dataset.draft=String(saved)
    if (fields.body.hidden) mode(true)
    root.dispatchEvent(new Event('draftchange'))
  }
  function fill(draft) {
    draftId = draft.id || crypto.randomUUID()
    revision = draft.revision
    $('#deletePost').hidden=!revision
    $('#publish').textContent=revision?'更新文章':'发布文章'
    for (const key of Object.keys(empty)) fields[key].value = draft[key] ?? empty[key]
    $('#count').textContent=fields.body.value.trim().length+' 字'
    $('#status').textContent=read(key,null)?'本机草稿':''
    root.dataset.unsaved='false'
    mode(false)
  }
  function mode(preview) {
    fields.body.hidden = preview
    $('#render').hidden = !preview
    $('#preview').setAttribute('aria-pressed',preview)
    $('#edit').setAttribute('aria-pressed',!preview)
    if (preview) $('#render').innerHTML = `<h1>${esc(fields.title.value || '无标题')}</h1>${markdown(fields.body.value)}`
  }
  const replace = () => !(fields.title.value || fields.body.value || fields.summary.value) || confirm('这会覆盖当前草稿。已导出需要保留的内容吗？')

  form.oninput = changed
  $('#reset').onclick=()=>{
    if (!replace()) return
    save(key,null)
    root.dataset.draft='false'
    fill(post || empty)
    $('.conflict').hidden=true
    root.dispatchEvent(new Event('draftchange'))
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
  $('#edit').onclick = ()=> mode(false)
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
    if (!confirm(revision?'确认更新这篇公开文章？':'确认公开发布这篇文章？')) return
    await submit(post,false)
  }
  $('#deletePost').onclick=async ()=>{
    if(!revision || !confirm('永久删除这篇文章及全部评论和点赞？此操作无法撤销。')) return
    await submit(values(),true)
  }

  async function submit(postData,remove) {
    if(!$('.conflict').hidden) return notify('线上版本已更改，请先备份草稿并还原')
    const studio=root.closest('.studio')
    studio.inert=true
    try {
      const result=await writePost(postData,remove)
      save(key,null)
      if (form.isConnected) onFinish(remove?null:result.id)
      notify(remove?'文章已删除':post?'文章已更新':'文章已发布')
    } catch(err) {
      notify(err.message)
      if(!signedIn() && form.isConnected) onFinish()
    } finally {studio.inert=false}
  }
  fill(local || post || empty)
}
