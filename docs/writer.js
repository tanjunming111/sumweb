import { signedIn, login, logout, writePost, changePassword, categories, covers, articles, escapeText as esc, markdown, save, read, notify } from './store.js?v=2'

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
    } catch(error) {
      form.querySelector('[role=alert]').textContent=error.message
    } finally {button.disabled=false}
  }
}

export function writer(app,icon) {
  if(!signedIn()) return signIn(app,icon)
  app.innerHTML = `<div class="page editor">
    <div class="row"><h1>作者工作台</h1><button id="exit">退出登录</button></div>
    <details><summary>修改密码</summary><form id="passwordForm" class="row"><input type="password" name="password" autocomplete="new-password" aria-label="新密码" minlength="12" placeholder="新密码，至少 12 位" required>
    <input type="password" name="repeat" autocomplete="new-password" aria-label="再次输入密码" placeholder="再次输入密码" required>
    <button class="primary">保存新密码</button></form></details>
    <p class="muted">草稿自动保存在本机，发布后所有人可见。刷新页面后需要重新登录。</p>
    <div class="row draft-tools">
      <button id="upload">${icon('up')}导入文章</button>
      <input type="file" accept=".md,.markdown,.txt" hidden id="file">
      <button id="reset">新建草稿</button>
      <select id="manage" aria-label="编辑已发布文章"><option value="">编辑已发布文章</option>${articles.map(p=>`<option value="${p.id}">${esc(p.title)}</option>`).join('')}</select>
      <span id="status" role="status"></span>
    </div>
    <form id="draft">
      <input aria-label="文章标题" name="title" maxlength="60" placeholder="文章标题" required>
      <div class="row"><label>分类 <select name="category">${categories.map(c=>`<option>${c}</option>`).join('')}</select></label>
      <label>日期 <input name="date" type="date" required min="1900-01-01" max="9999-12-31"></label></div>
      <fieldset><legend>选择封面</legend><div class="covers">${covers.map((c,i)=>`<label><input type="radio" name="cover" value="${c}"><img alt="${['海岸','读书','黄昏','森林','湖泊','写作','山间'][i]}" src="assets/${c}.webp"></label>`).join('')}</div></fieldset>
      <input name="summary" maxlength="120" aria-label="文章摘要" placeholder="文章摘要（选填，默认截取正文）">
      <div class="row modes"><button type="button" id="edit" aria-pressed="true">编辑</button><button type="button" id="preview" aria-pressed="false">预览</button><small id="count"></small></div>
      <textarea name="body" aria-label="文章正文" placeholder="从这里开始写作，支持 Markdown 排版。也可以导入 UTF-8 编码的 .md 或 .txt 文件。" required></textarea>
      <div id="render" class="prose" hidden></div>
      <div class="row exports"><button type="button" id="backup">${icon('down')}导出 Markdown</button><button type="button" id="deletePost" hidden>删除文章</button><button id="publish" class="primary">发布文章</button></div>
    </form>

  </div>`
  const $ = selector => app.querySelector(selector)
  const form = $('#draft')
  const fields = form.elements
  const empty = {title:'',body:'',summary:'',category:categories[0],date:today(),cover:'type'}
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
      account.reset()
      account.closest('details').open=false
      notify('密码已更新，请妥善保存新密码')
    } catch(err) { notify(err.message) }
    finally {button.disabled=false}
  }
  let draftId, revision
  function values() {
    return {...Object.fromEntries(new FormData(form)),id:draftId,revision}
  }
  function changed() {
    $('#count').textContent = fields.body.value.trim().length+' 字'
    $('#status').textContent = save('draft',values())?'已保存到本机':'保存失败，请导出备份'
    if (fields.body.hidden) mode(true)
  }
  function fill(draft) {
    draftId = draft.id || crypto.randomUUID()
    revision = draft.revision
    $('#deletePost').hidden=!revision
    $('#publish').textContent=revision?'更新文章':'发布文章'
    for (const key of Object.keys(empty)) fields[key].value = draft[key] ?? empty[key]
    mode(false)
    changed()
  }
  function mode(preview) {
    fields.body.hidden = preview
    $('#render').hidden = !preview
    $('#preview').setAttribute('aria-pressed',preview)
    $('#edit').setAttribute('aria-pressed',!preview)
    if (preview) $('#render').innerHTML = `<h1>${esc(fields.title.value || '无标题')}</h1>${markdown(fields.body.value)}`
  }
  const replace = () => !(fields.title.value || fields.body.value || fields.summary.value) || confirm('这会覆盖当前草稿。已导出需要保留的内容吗？')
  $('#manage').onchange=e=>{
    const existing=articles.find(p=>p.id===e.target.value)
    e.target.value=''
    if (existing && replace()) fill(existing)
  }
  form.oninput = changed
  $('#reset').onclick = ()=> {if (replace()) fill(empty)}
  $('#upload').onclick = ()=> $('#file').click()
  $('#file').onchange = async e => {
    const file = e.target.files[0]
    if (!file) return
    e.target.value=''
    if (!/\.(md|markdown|txt)$/i.test(file.name) || file.size > 1024*1024) return notify('请使用 1 MB 以内的 Markdown 或纯文本文件')
    try {
      const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).trim()
      if(!text) return notify('文件内容为空')
      const heading = text.match(/^#\s+([^\n]+)\r?\n/)
      if (replace()) {
        fill({...empty,title:(heading?.[1] || file.name.replace(/\.[^.]+$/,'')).trim().slice(0,60),body:text.slice(heading?.[0].length||0).trim()})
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
  async function submit(post,remove) {
    const buttons=app.querySelectorAll('button,input,select,textarea')
    buttons.forEach(b=>b.disabled=true)
    try {
      const result=await writePost(post,remove)
      if(form.isConnected) {
        save('draft',null)
        location.hash=remove?'#/':'#/post/'+result.id
      }
      notify(remove?'文章已删除':'文章已发布')
    } catch(err) {
      notify(err.message)
      if(!signedIn() && form.isConnected) signIn(app,icon)
    } finally {buttons.forEach(b=>b.disabled=false)}
  }
  fill(read('draft',empty))
}
