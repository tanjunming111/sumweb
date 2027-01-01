import { readerName, signedIn, escapeText as esc, react, notify } from './store.js?v=11'

export function replyContext(item) {
  if(!item.thread_id) return ''
  return item.reply_to ? `<span class="reply-to">回复 <b>${esc(item.reply_to)}</b></span>` :
    '<span class="reply-to">原评论已删除</span>'
}

export function openReply({host,article,target,name,nickname='',sent,busy}) {
  const existing=host.querySelector('.reply-form')
  if (existing) return existing.elements.body.focus()
  const form=document.createElement('form')
  form.className='reply-form'
  form.innerHTML=`<label>回复 <b>${esc(name)}</b>
      <textarea name="body" aria-label="回复内容" placeholder="写下你的回复…" maxlength="1000" required></textarea>
    </label>
    <div class="reply-controls">
      ${signedIn()?'<small>以站长身份公开回复</small>':readerName()?`<small>以 ${esc(readerName())} 身份回复</small>`:`<input name="nickname" aria-label="回复昵称" maxlength="24" value="${esc(nickname)}" placeholder="昵称（选填）">`}
      <button type="button" class="cancel-reply">取消</button>
      <button type="submit" class="primary">发送回复</button>
    </div>`
  host.append(form)
  form.elements.body.focus()
  const cancel=()=>{form.remove();host.querySelector('[data-reply]')?.focus({preventScroll:true})}
  form.querySelector('.cancel-reply').onclick=cancel
  form.onkeydown=e=>{if(e.key==='Escape' && !form.inert) cancel()}
  form.onsubmit=async e=>{
    e.preventDefault()
    const message=form.elements.body.value.trim()
    if(!message) return notify('请先写下回复')
    if(!busy(true)) return notify('请等待上一条操作完成')
    form.inert=true
    try {
      const items=await react('reply',article,{target,message,nick:form.elements.nickname?.value.trim() || ''})
      if(!form.isConnected) return
      form.remove()
      sent(items)
      notify('回复已发布')
    } catch(err) {
      notify(err.message)
    } finally {form.inert=false;busy(false)}
  }
}
