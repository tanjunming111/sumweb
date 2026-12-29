import { categories, covers, articles, escapeText as esc, markdown, save, read, notify } from './store.js'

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

export function writer(app,icon) {
  app.innerHTML = `<div class="page editor">
    <h1>作者工作台</h1>
    <p class="muted">草稿仅保存在当前浏览器。公开发布需要仓库写入权限。</p>
    <div class="row draft-tools">
      <button id="upload">${icon('up')}导入文章</button>
      <input type="file" accept=".md,.markdown,.txt" hidden id="file">
      <button id="reset">新建草稿</button>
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
      <div class="row exports"><button type="button" id="backup">${icon('down')}导出 Markdown</button><button class="primary">导出发布文件</button></div>
    </form>
    <details><summary>如何公开发布？</summary><p>导出发布文件会把当前草稿加入已加载的文章合集。先核对仓库最新版本，确保没有遗漏其他改动，再由仓库所有者将 articles.json 替换到 <a href="https://github.com/tanjunming111/sumweb/upload/main/docs" target="_blank" rel="noopener noreferrer">GitHub 的 docs 目录</a>并提交。导出本身不会更新网站。</p></details>
  </div>`
  const $ = selector => app.querySelector(selector)
  const form = $('#draft')
  const fields = form.elements
  const empty = {title:'',body:'',summary:'',category:categories[0],date:today(),cover:'type'}
  let draftId
  function values() {
    return {...Object.fromEntries(new FormData(form)),id:draftId}
  }
  function changed() {
    $('#count').textContent = fields.body.value.trim().length+' 字'
    $('#status').textContent = save('draft',values())?'已保存到本机':'保存失败，请导出备份'
    if (fields.body.hidden) mode(true)
  }
  function fill(draft) {
    draftId = draft.id || crypto.randomUUID()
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
  form.onsubmit = e=>{
    e.preventDefault()
    const post = values()
    post.title = post.title.trim()
    post.body = post.body.trim()
    if(!post.title || !post.body) return notify('请填写标题和正文')
    post.summary = post.summary.trim() || post.body.replace(/\s+/g,' ').slice(0,70)
    const collection = [post,...articles.filter(p=>p.id!==post.id)]
    download('articles.json',JSON.stringify(collection,null,2)+'\n')
    $('details').open = true
    notify('已导出文章合集，提交到仓库后才会公开')
  }
  fill(read('draft',empty))
}
