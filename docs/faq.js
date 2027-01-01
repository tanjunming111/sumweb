import { askFaq, faqPage, reviewFaq, signedIn, readerName, clearExpiredReader,
  escapeText as esc, notify } from './store.js?v=9'

const queues={pending:'待审核',approved:'审核通过',rejected:'审核未通过'}
const roles={guest:'访客',reader:'读者',owner:'作者'}

export function faq(app,icon) {
  clearExpiredReader()
  const name=signedIn()?'站长':readerName()
  app.innerHTML=`<section class="page faq">
    <div class="row faq-title">
      <h1>FAQ · 读者问答</h1>
      <button class="primary" id="toggleQuestion" aria-controls="askQuestion" aria-expanded="false">提交问题</button>
    </div>
    <form class="ask-form" id="askQuestion" hidden>
      <h2>向作者提问</h2>
      <p>审核通过后，昵称、问题和作者回复会一起公开。请勿填写私人信息。</p>
      <label>昵称<input name="nickname" maxlength="24" required placeholder="你的昵称"
        ${name?`value="${esc(name)}" readonly`:'autocomplete="nickname"'}></label>
      <label>问题<textarea name="question" maxlength="1000" required placeholder="写下你想问的问题…"></textarea></label>
      <div class="row"><small>最多 1000 字</small><button class="primary">确认提交 ${icon('arrow')}</button></div>
      <p role="status"></p>
    </form>
    <div class="row faq-heading"><h2>已公开的问答</h2><button id="refresh">${icon('refresh')}刷新</button></div>
    <div class="faq-list"></div>
  </section>`
  const form=app.querySelector('form')
  const toggle=app.querySelector('#toggleQuestion')
  const button=form.querySelector('button')
  const status=form.querySelector('[role=status]')
  const {nickname,question}=form.elements
  function showForm(open) {
    form.hidden=!open
    toggle.setAttribute('aria-expanded',String(open))
    toggle.textContent=open?'收起表单':'提交问题'
    status.textContent=''
    if(open) (nickname.readOnly || nickname.value.trim()?question:nickname).focus()
    else toggle.focus()
  }
  toggle.onclick=()=>showForm(form.hidden)
  form.onsubmit=async e=>{
    e.preventDefault()
    if(button.disabled) return
    const nick=nickname.value.trim(), body=question.value.trim()
    if(!nick || !body) {
      status.textContent=nick?'请填写问题。':'请填写昵称。'
      return (!nick?nickname:question).focus()
    }
    toggle.disabled=button.disabled=true
    status.textContent='正在提交…'
    try {
      await askFaq(nick,body)
      if(!form.isConnected) return
      if(question.value.trim()===body) {
        question.value=''
        toggle.disabled=false
        showForm(false)
      } else status.textContent=''
      notify('问题已提交，等待作者审核。')
    } catch(err) {
      status.textContent=err.message
    } finally { toggle.disabled=button.disabled=false }
  }
  questionList(app.querySelector('.faq'))
}

export function faqReview(panel,icon,part,checkLogin,sync) {
  const queue=Object.hasOwn(queues,part)?part:'pending'
  panel.innerHTML=`<section class="mailbox faq-review">
    <div class="feed-tools">
      ${Object.entries(queues).map(([key,title])=>`<a href="#/write/faq/${key}" ${key===queue?'aria-current="page"':''}>${title}</a>`).join('')}
      <button id="refresh" aria-label="刷新问题">${icon('refresh')}刷新</button>
    </div>
    <p class="muted">按提问时间从新到旧排列。只有审核通过的问答会公开，改回待审核或未通过会撤下问答并保留回复。</p>
    <div class="faq-list"></div>
  </section>`
  questionList(panel,queue,checkLogin,sync)
}

function questionList(root,queue=null,checkLogin,sync) {
  const list=root.querySelector('.faq-list')
  list.innerHTML='<div class="faq-entries"></div><p class="feed-state" role="status"></p><button class="faq-more" hidden>加载更多</button>'
  const entries=list.querySelector('.faq-entries')
  const state=list.querySelector('.feed-state')
  const more=list.querySelector('button')
  const refresh=root.querySelector('#refresh')
  let cursor
  function showEmpty() {
    state.textContent=entries.childElementCount?'':queue?`暂无${queues[queue]}的问题。`:'还没有公开的问答，欢迎向作者提问。'
  }
  async function load(append=false) {
    if(refresh.disabled) return
    if(!append && entries.querySelector('[data-edited]') && !confirm('刷新会丢弃未保存的回复，确定刷新吗？')) return
    refresh.disabled=more.disabled=true
    state.textContent='正在读取问答…'
    sync?.()
    try {
      const rows=await faqPage(queue,append?cursor:null)
      if(!root.isConnected) return
      if(!append) entries.replaceChildren()
      for(const item of rows.slice(0,20)) {
        entries.append(render(item))
        cursor=item
      }
      more.hidden=rows.length<=20
      showEmpty()
    } catch(err) {
      state.textContent=err.message
      checkLogin?.()
    } finally { refresh.disabled=more.disabled=false }
  }
  function render(item) {
    const article=document.createElement('article')
    article.className='faq-item'
    article.innerHTML=`<div class="faq-by"><strong>${esc(item.nickname)}</strong><span>${roles[item.identity_kind]}</span>
      <time datetime="${esc(item.created_at)}">${new Date(item.created_at).toLocaleString('zh-CN',{hour12:false})}</time></div>
      <h3>${esc(item.question)}</h3>`
    if(!queue) {
      article.insertAdjacentHTML('beforeend',`<div class="faq-answer"><b>作者回复</b><p>${esc(item.answer)}</p></div>`)
      return article
    }
    article.insertAdjacentHTML('beforeend',`<label>作者回复<textarea maxlength="3000" placeholder="填写回复后即可公开，最多 3000 字"></textarea></label>
      <div class="row faq-actions">
        ${queue==='pending'?'':'<button data-state="pending">改为待审核</button>'}
        ${queue==='rejected'?'':'<button data-state="rejected" class="danger">审核不通过</button>'}
        <button data-state="approved" class="primary">${queue==='approved'?'更新回复':'通过并公开'}</button>
      </div>`)
    const answer=article.querySelector('textarea')
    answer.value=item.answer
    answer.oninput=()=>article.toggleAttribute('data-edited',answer.value!==item.answer)
    for(const button of article.querySelectorAll('button')) button.onclick=async ()=>{
      if(refresh.disabled) return notify('正在同步，请稍后再操作')
      const decision=button.dataset.state
      const reply=answer.value.trim()
      if(decision==='approved' && !reply) {
        answer.focus()
        return notify('请先填写作者回复')
      }
      refresh.disabled=more.disabled=answer.disabled=true
      button.disabled=true
      try {
        item.revision=await reviewFaq(item,decision,reply)
        if(!root.isConnected) return
        if(decision===queue) {
          item.answer=answer.value=reply
          article.removeAttribute('data-edited')
          notify('公开回复已更新')
        } else {
          article.remove()
          showEmpty()
          notify(decision==='approved'?'问答已公开':'已移至「'+queues[decision]+'」')
        }
        sync()
      } catch(err) {
        if(root.isConnected) { notify(err.message); checkLogin() }
      } finally {
        refresh.disabled=more.disabled=answer.disabled=button.disabled=false
        if(root.isConnected && !entries.childElementCount && !more.hidden) load(true)
      }
    }
    return article
  }
  refresh.onclick=()=>load()
  more.onclick=()=>load(true)
  load()
}
