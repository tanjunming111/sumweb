import { signedIn, readerName, readerAccess, readerLogout, reviewReaders, profileId, updateProfile, escapeText as esc, notify } from './store.js?v=12'

export function readerPage(app,register,icon,onLogin) {
  if(signedIn()) {
    app.innerHTML='<section class="page signin"><h1>已登录站长账号</h1><a href="#/write">返回工作台</a></section>'
    return
  }
  if(readerName()) {
    return settings(app)
  }
  app.innerHTML=`<section class="page signin reader-form">
    <h1>${register?'注册读者账号':onLogin?'登录工作台':'读者登录'}</h1>
    ${onLogin?'<div class="reader-links login-switch"><strong>读者登录</strong><a href="#/write/owner">站长登录 →</a></div>':''}
    <p class="muted">${register?'站长审核通过后即可登录。用户名会公开显示，邮箱仅供注册和审核使用。':onLogin?'登录后可以写文章、管理自己的稿件和查看审核结果。':'使用用户名和密码登录，或查看注册审核结果。'}</p>
    <form method="post">
      <label>用户名<input required name="nickname" autocomplete="username" maxlength="24" placeholder="${register?'公开显示的昵称':'注册时填写的昵称'}"></label>
      ${register?'<label>邮箱<input required name="email" type="email" autocomplete="email" maxlength="254" placeholder="你的邮箱地址"></label>':''}
      <label>密码<input required name="password" type="password" minlength="8" maxlength="72"
        autocomplete="${register?'new':'current'}-password" placeholder="至少 8 位"></label>
      <p role="alert"></p>
      <button class="primary">${register?'提交注册申请':'登录'} ${icon('arrow')}</button>
    </form>
    <div class="reader-links">${register?'<a href="#/account">已有账号，去登录</a>':'<a href="#/account/register">注册读者账号</a>'}
      ${onLogin?'':'<a href="#/write/owner">站长登录</a>'}</div>
  </section>`
  const form=app.querySelector('form')
  form.onsubmit=async e=>{
    e.preventDefault()
    const button=form.querySelector('button')
    const alert=form.querySelector('[role=alert]')
    const nick=form.elements.nickname.value.trim()
    const mail=form.elements.email?.value.trim() ?? null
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
        if(onLogin) onLogin()
        else location.hash='#/'
      } else {
        alert.textContent=({
          pending:'申请正在等待站长审核，通过后即可登录。',
          rejected:'本次申请未通过站长审核。你可以重新提交注册申请。',
          duplicate:'昵称或邮箱已被使用。如已提交过申请，请直接登录查看审核结果。',
          limited:'操作过于频繁，请 5 分钟后重试。'
        })[status] || (register?'请检查用户名、邮箱和密码格式。':'用户名或密码不正确。')
      }
    } catch(err) {alert.textContent=err.message}
    finally {button.disabled=false;button.textContent=register?'提交注册申请':'登录'}
  }
}

export function exitReader() {
  readerLogout().catch(()=>notify('本机已退出，远程会话注销未确认'))
  location.hash='#/'
}

function settings(app) {
  app.innerHTML=`<section class="page account-settings">
    <a class="back" href="#/profile/${profileId()}">← 个人主页</a>
    <h1>账号设置</h1>
    <p class="muted">用户名和密码每天各可修改一次，北京时间 00:00 重置。</p>
    <form method="post" data-change="nickname">
      <h2>修改用户名</h2>
      <p class="muted">新用户名会用于登录和文章署名，个人主页链接不变。</p>
      <label>用户名<input name="nickname" value="${esc(readerName())}" maxlength="24" required autocomplete="username"></label>
      <button class="primary">保存用户名</button><p role="status"></p>
    </form>
    <form method="post" data-change="password">
      <h2>修改密码</h2>
      <p class="muted">至少 8 个字符，最多 72 字节。修改成功后，其他设备需要重新登录。</p>
      <label>当前密码<input name="current" type="password" autocomplete="current-password" required></label>
      <label>新密码<input name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="72"></label>
      <label>确认新密码<input name="repeat" type="password" autocomplete="new-password" required minlength="8" maxlength="72"></label>
      <button class="primary">保存新密码</button><p role="status"></p>
    </form>
    <button class="view-link" id="readerExit">退出登录</button>
  </section>`
  app.querySelector('#readerExit').onclick=exitReader
  for(const form of app.querySelectorAll('form')) form.onsubmit=async e=>{
    e.preventDefault()
    const operation=form.dataset.change
    const fields=form.elements
    const status=form.querySelector('[role=status]')
    const button=form.querySelector('button')
    const rename=operation==='nickname'
    const value=rename?fields.nickname.value.trim():fields.password.value
    if(rename && !value) return status.textContent='请填写用户名'
    if(!rename && fields.repeat.value!==value) return status.textContent='两次输入的新密码不一致'
    if(!rename && new TextEncoder().encode(value).length>72) return status.textContent='密码最多 72 字节'
    if(!confirm(`确认修改${rename?'用户名为「'+value+'」':'密码'}？今天将不能再次修改这一项。`)) return
    button.disabled=true
    status.textContent='正在保存…'
    try {
      await updateProfile(operation,value,fields.current?.value)
      if(rename) fields.nickname.value=value
      else form.reset()
      status.textContent=rename?'用户名已更新，下次请用新用户名登录。':'密码已更新。'
    } catch(err) { status.textContent=err.message }
    finally {button.disabled=false}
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
