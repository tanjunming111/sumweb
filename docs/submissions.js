import { signedIn, readerName, readerDrafts, mySubmissions, reviewSubmissions,
  categories, covers, escapeText as esc, markdown, notify } from './store.js?v=11'

const lengthOf=s=>Array.from(s.trim()).length
const dateOf=s=>new Date(s).toLocaleString('zh-CN',{hour12:false})
const states={pending:'待审核',approved:'已通过',rejected:'未通过'}

export function guide(app,icon) {
  app.innerHTML=`<article class="page guide">
    <a class="back" href="#/">← 返回首页</a>
    <h1>使用文档</h1>
    <div class="rule-card">
      <h2>普通用户投稿规则</h2>
      <p>每篇正文最多 <b>500 字</b>，每个账号每天最多提交 <b>3 次</b>。每天北京时间 00:00 重置。</p>
      <a class="primary" href="#/submit">进入投稿页 ${icon('arrow')}</a>
    </div>
    <div class="prose">
      <h2>怎样向作者提问？</h2>
      <p>打开<a href="#/faq">FAQ</a> 可查看已公开的问答。点击「提交问题」，填写昵称和问题后点击「确认提交」。登录后会自动使用账号昵称。审核通过后，昵称、问题和作者回复会一起公开，请勿填写私人信息。</p>
      <h2>怎样开始投稿？</h2>
      <p>先用用户名、邮箱和密码<a href="#/account/register">注册</a>。审核通过后，只需用户名和密码即可<a href="#/account">登录</a>。未登录也能阅读公开文章、点赞、评论和回复。</p>
      <h2>怎样编辑个人主页和账号？</h2>
      <p>点击顶部用户名进入个人主页，可以编辑公开介绍，查看自己发布的文章。点击文章署名可访问作者主页。读者可在「账号设置」修改用户名和密码，每项每天各限一次，北京时间零点重置。改名后请用新用户名登录。</p>
      <p>在顶部点击「投稿」，选择「写文章」。可以直接编辑，也可以导入 1 MB 以内的 UTF-8 纯文本或 Markdown 文件。首行用「# 标题」时会自动提取标题。选择分类和封面，点击「预览」检查排版。</p>
      <h2>如何计算字数和次数？</h2>
      <p>正文去掉首尾空白后按字符计数，标点、正文中的空格、换行和 Markdown 标记都算。标题最多 60 字，标题和审核资料不占正文字数。超出上限时请手动精简，导入不会截断正文。</p>
      <p>每次成功送审占用一次额度，包括修改后重新提交。等待审核或未通过的稿件也计入当天额度。编辑、导入和预览不占次数。离开页面前可导出正文，刷新页面或退出账号会清除未提交的草稿。</p>
      <h2>哪些信息会公开？</h2>
      <p>文章用账号昵称署名。投稿需填写电话或邮箱，另可给站长留 300 字以内的备注。联系方式和备注仅供站长审核，不会随文章发布。请勿把私人信息写入公开的标题和正文。</p>
      <h2>提交后怎样修改？</h2>
      <p>在<a href="#/submit">我的投稿</a>查看审核状态。站长通过后，文章会显示在首页。未通过的稿件可以修改后再提交。修改待审稿会替换上次送审的版本，修改已发布文章则保留原文，直到新版通过审核。原有点赞和评论会保留。</p>
    </div>
  </article>`
}

export async function contributor(app,icon,section,id) {
  if(signedIn() || !readerName()) {
    app.innerHTML=`<section class="page signin"><h1>文章投稿</h1>
      <p>${signedIn()?'你已登录站长账号，可以在工作台直接发布文章。':'请先登录已通过审核的读者账号，再来编辑和提交文章。'}</p>
      <div class="reader-links">${signedIn()?'<a href="#/write/new">去工作台写文章 →</a>':'<a href="#/account">读者登录</a><a href="#/account/register">注册账号</a>'}
      <a href="#/guide">使用文档</a></div></section>`
    return
  }
  app.innerHTML='<div class="studio submissions"><p class="muted">正在读取投稿…</p></div>'
  const root=app.querySelector('.studio')
  if(section==='new'||section==='edit') {
    try {
      const result=await mySubmissions(0,section==='edit'?id:null)
      if(!root.isConnected) return
      const post=section==='edit' && result.entries.find(p=>p.id===id)
      if(section==='edit' && !post) throw new Error('稿件已更新，请返回列表重新打开')
      editor(root,icon,post,result.used)
    } catch(err) {
      root.innerHTML=`<p>${esc(err.message)}</p><a href="#/submit">← 返回我的投稿</a>`
    }
    return
  }
  root.innerHTML=`<div class="studio-head"><h1>我的投稿</h1>
      <a href="#/guide">使用文档</a><a class="primary" href="#/submit/new">${icon('plus')}${readerDrafts.has('new')?'继续写作':'写文章'}</a>
    </div>
    <div class="quota-bar"><span></span><button id="refresh">${icon('refresh')}刷新</button></div>
    <section class="mailbox"></section>`
  queue(root,false,false,()=>{},()=>{})
}

export function articleReview(panel,icon,history,checkLogin,sync) {
  panel.innerHTML=`<section class="mailbox">
    <div class="feed-tools">
      <a href="#/write/review" ${history?'':'aria-current="page"'}>待审核</a>
      <a href="#/write/review/history" ${history?'aria-current="page"':''}>已处理</a>
      <button id="refresh">${icon('refresh')}刷新</button>
    </div>
  </section>`
  queue(panel,true,history,checkLogin,sync)
}

function queue(root,review,history,checkLogin,sync) {
  const $=s=>root.querySelector(s)
  $('.mailbox').insertAdjacentHTML('beforeend',`<div class="manuscripts"></div><p class="feed-state" role="status"></p>
    <div class="pager" hidden><button>上一页</button><span></span><button>下一页</button></div>`)
  const list=$('.manuscripts'), state=$('.feed-state'), refresh=$('#refresh')
  const [prev,next]=root.querySelectorAll('.pager button')
  let current=0
  function card(item) {
    const pending=review && !history
    return `<article class="manuscript" data-version="${item.id}">
      <div class="submission-top"><h2>${esc(item.title)}</h2><span class="decision">${states[item.status]}</span></div>
      <div class="event-line">${review?`<strong>${esc(item.nickname)}</strong>·`:''}
        ${esc(item.category)} · ${lengthOf(item.body)} 字 · ${item.reviewed_at?'处理':'投稿'}于 ${dateOf(item.reviewed_at || item.created_at)}
      </div>
      ${pending?`<div class="private-note"><strong>仅审核可见</strong>
        <p>联系方式　${esc(item.contact)}</p><p>投稿备注　${esc(item.note || '无')}</p></div>`:''}
      ${review?`<details class="review-copy" ${pending?'open':''}><summary>查看稿件</summary>
        <img src="assets/${item.cover}.webp" alt="所选封面">
        <div class="prose">${markdown(item.body)}</div></details>`:''}
      <div class="row review-controls">
        ${item.published?`<a href="#/post/${item.published}">查看线上版本</a>`:''}
        ${!review?`<a class="primary" href="#/submit/edit/${item.id}">${readerDrafts.has(item.id)?'继续编辑':'编辑稿件'}</a>`:''}
        ${pending?'<button data-verdict="rejected">不通过</button><button class="primary" data-verdict="approved">通过并发布</button>':''}
      </div>
    </article>`
  }
  async function load(page=0,id=null,decision=null) {
    if(refresh.disabled) return
    refresh.disabled=true
    list.inert=true
    state.textContent=id?'正在处理…':'正在读取…'
    try {
      let result=review?await reviewSubmissions(history,page,id,decision):await mySubmissions(page)
      if(!root.isConnected) return
      if(id) notify(decision==='approved'?'审核通过，已发布到首页':'已标为未通过')
      if(review) sync()
      if(!result.entries.length && page>0) {
        page=0
        result=review?await reviewSubmissions(history,page):await mySubmissions()
      }
      if(!review) $('.quota-bar span').textContent='今日已投 '+result.used+' / 3 次 · 每篇最多 500 字'
      current=page
      list.innerHTML=result.entries.slice(0,20).map(card).join('')
      state.textContent=result.entries.length?'':!review?'还没有投稿，点击「写文章」开始创作。':history?'暂无审核记录':'暂无待审核的文章'
      $('.pager').hidden=!page && result.entries.length<=20
      $('.pager span').textContent='第 '+(page+1)+' 页'
      prev.disabled=!page
      next.disabled=result.entries.length<=20
    } catch(err) {
      state.textContent=err.message
      notify(err.message)
      checkLogin()
    } finally {refresh.disabled=false;list.inert=false}
  }
  list.onclick=e=>{
    const button=e.target.closest('[data-verdict]')
    if(!button || !review) return
    const row=button.closest('.manuscript')
    const title=row.querySelector('h2').textContent
    const msg=button.dataset.verdict==='approved'?'通过并公开发布《'+title+'》？':'确认不通过《'+title+'》？'
    if(confirm(msg)) load(current,row.dataset.version,button.dataset.verdict)
  }
  prev.onclick=()=>load(current-1)
  next.onclick=()=>load(current+1)
  refresh.onclick=()=>load()
  load()
}

function editor(root,icon,post,used) {
  const key=post?.id || 'new'
  const cached=readerDrafts.get(key)
  document.title=(post?'编辑稿件':'写文章')+' · 山间来信'
  root.classList.add('editor')
  root.innerHTML=`<div class="writing-bar">
      <a id="backList" href="#/submit">← 我的投稿</a>
      <h1>${post?'编辑稿件':'写文章'}</h1><span id="status" role="status"></span>
      <button id="publish" class="primary" form="draft">提交审核</button>
    </div>
    <form id="draft">
      <input aria-label="文章标题" name="title" maxlength="60" placeholder="文章标题" required>
      <div class="row meta-fields">
        <span class="signature">署名　<b>${esc(readerName())}</b></span>
        <label>分类 <select name="category">${categories.map(c=>`<option>${c}</option>`).join('')}</select></label>
        <span>今日已投 ${used} / 3 次</span>
      </div>
      <details class="art-picker">
        <summary>选择封面</summary>
        <fieldset><legend hidden>选择封面</legend><div class="covers">${covers.map((c,i)=>`<label><input type="radio" name="cover" value="${c}"><img alt="${['海岸','读书','黄昏','森林','湖泊','写作','山间'][i]}" src="assets/${c}.webp"></label>`).join('')}</div></fieldset>
      </details>
      <div class="row modes">
        <button type="button" id="edit" aria-pressed="true">编辑</button>
        <button type="button" id="preview" aria-pressed="false">预览</button>
        <button type="button" id="upload">${icon('up')}导入文章</button>
        <input type="file" accept=".md,.markdown,.txt" hidden id="file">
        <small id="count" aria-live="polite"></small>
      </div>
      <textarea name="body" aria-label="文章正文" placeholder="写下你的文章，支持 Markdown 排版。最多 500 字。" required></textarea>
      <div id="render" class="prose" hidden></div>
      <div class="private-fields">
        <h2>审核资料</h2>
        <p class="muted">仅供站长审核，不会随文章发布。</p>
        <label>联系方式<input name="contact" autocomplete="off" placeholder="电话号码或邮箱" maxlength="254" required></label>
        <label>给站长的备注（选填）<textarea name="note" rows="3" maxlength="300" placeholder="最多 300 字"></textarea></label>
        <p class="muted">每次提交占用一次额度。${post?'本次修改需要重新审核。':''}草稿仅在当前页面临时保存，刷新或退出会清除。</p>
      </div>
    </form>
    <div class="row draft-tools"><button id="backup">${icon('down')}导出 Markdown</button>
      <a class="view-link" href="#/guide">使用文档</a></div>`
  const $=s=>root.querySelector(s)
  const form=$('#draft'),fields=form.elements
  const draft=()=>Object.fromEntries(new FormData(form))
  const initial=cached || post || {category:categories[0],cover:'type'}
  for(const field of ['title','body','category','cover','contact','note']) fields[field].value=initial[field] || ''
  function count() {
    const n=lengthOf(fields.body.value)
    $('#count').textContent=n+' / 500 字'
    $('#count').classList.toggle('over',n>500)
    fields.body.setCustomValidity(n>500?'正文超出 '+(n-500)+' 字，请精简后提交':'')
  }
  function change() {
    count()
    readerDrafts.set(key,draft())
    $('#status').textContent='草稿暂存中'
  }
  function mode(preview) {
    fields.body.hidden=preview
    $('#render').hidden=!preview
    $('#preview').setAttribute('aria-pressed',preview)
    $('#edit').setAttribute('aria-pressed',!preview)
    if(preview) $('#render').innerHTML=markdown(fields.body.value) || '<p class="muted">正文为空</p>'
  }
  count()
  if(cached) $('#status').textContent='已恢复草稿'
  form.oninput=change
  fields.body.oninvalid=()=>mode(false)
  $('#edit').onclick=()=>{mode(false);fields.body.focus({preventScroll:true})}
  $('#preview').onclick=()=>mode(true)
  $('#upload').onclick=()=>$('#file').click()
  $('#file').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(!file) return
    if(!/\.(md|markdown|txt)$/i.test(file.name) || file.size>1024*1024) return notify('请使用 1 MB 以内的 Markdown 或纯文本文件')
    try {
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).trim()
      if(!form.isConnected) return
      if(!text) return notify('文件内容为空')
      if((fields.title.value || fields.body.value) && !confirm('导入会替换正在编辑的标题和正文，是否继续？')) return
      const heading=text.match(/^#\s+([^\n]+)\r?\n/)
      fields.title.value=Array.from((heading?.[1] || file.name.replace(/\.[^.]+$/,'')).trim()).slice(0,60).join('')
      fields.body.value=text.slice(heading?.[0].length || 0).trim()
      mode(false)
      change()
      notify(lengthOf(fields.body.value)>500?'已导入全文，请精简到 500 字以内':'文章已导入')
    } catch {notify('无法读取文件，请使用 UTF-8 编码')}
  }
  $('#backup').onclick=()=>{
    const link=document.createElement('a')
    link.download=(fields.title.value.trim() || '草稿')+'.md'
    link.href=URL.createObjectURL(new Blob(['# '+fields.title.value+'\n\n'+fields.body.value],{type:'text/plain;charset=utf-8'}))
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    const data=draft()
    for(const field of ['body','title','contact','note']) data[field]=data[field].trim()
    if(!data.title || !data.body || lengthOf(data.body)>500) return notify('请填写标题和 500 字以内的正文')
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.contact) &&
      !(/^\+?[0-9() -]+$/.test(data.contact) && /^\d{7,15}$/.test(data.contact.replace(/\D/g,'')))) {
      fields.contact.focus()
      return notify('请填写正确的电话号码或邮箱')
    }
    if(!confirm('将《'+data.title+'》提交站长审核？本次将占用 1 次投稿额度。')) return
    root.inert=true
    try {
      await mySubmissions(0,post?.id || null,data)
      readerDrafts.delete(key)
      if(form.isConnected) location.replace('#/submit')
      notify('稿件已提交，请等待站长审核')
    } catch(err) {notify(err.message)}
    finally {root.inert=false}
  }
}
