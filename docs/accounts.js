import { clearExpiredReader, signedIn, readerName, readerAccess, readerLogout, reviewReaders, escapeText as esc, notify } from './store.js?v=9'

export function readerPage(app,register,icon) {
  if(signedIn()) {
    app.innerHTML='<section class="page signin"><h1>已登录站长账号</h1><a href="#/write">返回工作台</a></section>'
    return
  }
  clearExpiredReader()
  if(readerName()) {
    app.innerHTML=`<section class="page signin"><h1>${esc(readerName())}</h1>
      <p>已登录读者账号。你的点赞和评论会跟随账号。</p>
      <a class="view-link" href="#/submit">查看我的投稿或写文章 →</a><button class="primary">退出登录</button><a class="back" href="#/">← 返回首页</a></section>`
    app.querySelector('button').onclick=()=>{
      readerLogout().catch(()=>notify('本机已退出，远程会话注销未确认'))
      location.hash='#/'
    }
    return
  }
  app.innerHTML=`<section class="page signin reader-form">
    <h1>${register?'注册读者账号':'读者登录'}</h1>
    <p class="muted">${register?'站长审核通过后即可登录。昵称会公开显示，邮箱仅用于登录和站长审核。':'使用注册时的昵称、邮箱和密码登录。已通过审核的账号无需再次申请。'}</p>
    <form method="post">
      <label>昵称<input required name="nickname" autocomplete="nickname" maxlength="24" placeholder="公开显示的昵称"></label>
      <label>邮箱<input required name="email" type="email" autocomplete="username" maxlength="254" placeholder="你的邮箱地址"></label>
      <label>密码<input required name="password" type="password" minlength="8" maxlength="72"
        autocomplete="${register?'new':'current'}-password" placeholder="至少 8 位"></label>
      <p role="alert"></p>
      <button class="primary">${register?'提交注册申请':'登录'} ${icon('arrow')}</button>
    </form>
    <div class="reader-links">${register?'<a href="#/account">已有账号，去登录</a>':'<a href="#/account/register">注册读者账号</a>'}
      <a href="#/write">站长登录</a></div>
  </section>`
  const form=app.querySelector('form')
  form.onsubmit=async e=>{
    e.preventDefault()
    const button=form.querySelector('button')
    const alert=form.querySelector('[role=alert]')
    const nick=form.elements.nickname.value.trim()
    const mail=form.elements.email.value.trim()
    const pass=form.elements.password.value
    if(!nick || ['站长','作者','匿名读者'].includes(nick)) return alert.textContent='请填写有效的读者昵称'
    if(new TextEncoder().encode(pass).length>72) return alert.textContent='密码最多 72 字节，一个汉字通常占 3 字节'
    button.disabled=true
    alert.textContent=''
    button.textContent=register?'正在提交…':'正在登录…'
    try {
      const status=await readerAccess(register?'register':'login',nick,mail,pass,form)
      if(!form.isConnected) return
      if(register && status==='pending') {
        app.innerHTML=`<section class="page signin"><h1>已提交注册申请</h1>
          <p>请等待站长审核。你可以在登录时查看审核结果，期间仍可作为访客阅读和留言。</p>
          <div class="reader-links"><a href="#/">返回首页</a><a href="#/account">去登录</a></div></section>`
      } else if(status==='approved') {
        notify('欢迎回来，'+readerName())
        location.hash='#/'
      } else {
        alert.textContent=({
          pending:'申请正在等待站长审核，通过后即可登录。',
          rejected:'本次申请未通过站长审核。你可以重新提交注册申请。',
          duplicate:'昵称或邮箱已被使用。如已提交过申请，请直接登录查看审核结果。',
          limited:'操作过于频繁，请 5 分钟后重试。'
        })[status] || (register?'请检查昵称、邮箱和密码格式。':'昵称、邮箱或密码不正确。')
      }
    } catch(err) {alert.textContent=err.message}
    finally {button.disabled=false;button.textContent=register?'提交注册申请':'登录'}
  }
}

export function requests(panel,icon,history,checkLogin,sync) {
  panel.innerHTML=`<div class="mailbox requests">
    <div class="feed-tools">
      <a href="#/write/requests" ${history?'':'aria-current="page"'}>待审核</a>
      <a href="#/write/requests/history" ${history?'aria-current="page"':''}>已处理</a>
      <button id="refresh">${icon('refresh')}刷新</button>
    </div>
    <p class="muted">邮箱由申请人填写，未经验证。通过后可登录读者账号。</p>
    <div class="events"></div><p class="feed-state" role="status"></p>
    <div class="pager" hidden><button>上一页</button><span></span><button>下一页</button></div>
  </div>`
  const $=s=>panel.querySelector(s)
  const list=$('.events')
  const refresh=$('#refresh')
  const [prev,next]=panel.querySelectorAll('.pager button')
  let current=0
  function entry(item) {
    const time=new Date(item.reviewed_at || item.created_at).toLocaleString('zh-CN')
    return `<article class="event" data-id="${esc(item.id)}">
      <div class="event-text"><div class="event-line"><strong>${esc(item.nickname)}</strong>
        <time>${history?'处理':'申请'}时间 · ${time}</time></div>
        <div class="request-mail">${esc(item.email)}</div>
      </div>
      ${history?`<span class="decision">${item.status==='approved'?'已通过':'未通过'}</span>`:
      '<div class="row"><button data-choice="rejected">不通过</button><button class="primary" data-choice="approved">通过</button></div>'}
    </article>`
  }
  async function load(page=0,id=null,decision=null) {
    if(refresh.disabled) return
    refresh.disabled=true
    list.inert=true
    $('.feed-state').textContent=id?'正在处理…':'正在读取…'
    try {
      let items=await reviewReaders(history?'history':'pending',page,id,decision)
      if(!panel.isConnected) return
      if(id) notify(decision==='approved'?'已通过注册申请':'已拒绝注册申请')
      sync()
      if(!items.length && page>0) {
        page=0
        items=await reviewReaders(history?'history':'pending',page)
      }
      current=page
      list.innerHTML=items.slice(0,20).map(entry).join('')
      $('.feed-state').textContent=items.length?'':history?'暂无审核记录':'暂无待审核的注册申请'
      $('.pager').hidden=!page && items.length<=20
      $('.pager span').textContent='第 '+(page+1)+' 页'
      prev.disabled=page===0
      next.disabled=items.length<=20
    } catch(err) {
      $('.feed-state').textContent=err.message
      checkLogin()
    } finally {refresh.disabled=false;list.inert=false}
  }
  list.onclick=e=>{
    const choice=e.target.closest('[data-choice]')
    if(!choice) return
    const row=choice.closest('article')
    const verb=choice.dataset.choice==='approved'?'通过':'拒绝'
    if(confirm('确认'+verb+'「'+row.querySelector('strong').textContent+'」的注册申请？')) {
      load(current,row.dataset.id,choice.dataset.choice)
    }
  }
  prev.onclick=()=>load(current-1)
  next.onclick=()=>load(current+1)
  refresh.onclick=()=>load()
  load()
}
