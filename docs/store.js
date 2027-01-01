const prefix = 'sumweb:v1:'
export function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback
  } catch { return fallback }
}

export function save(key, value) {
  try {
    localStorage.setItem(prefix + key, JSON.stringify(value))
    return true
  } catch { return false }
}

export const categories = ['随笔', '旅行', '阅读', '思考']
export const audiences={public:'全体读者可见',members:'仅登录用户可见',owner:'仅站长可见',self:'仅作者和站长可见'}
export const readerAudiences={public:'全体用户可见',members:'仅登录用户可见',self:'仅自己可见'}
export const covers = ['train', 'desk', 'dusk', 'path', 'lake', 'type', 'mountain']
const base = 'https://wrdmwshoyylgaomzywli.supabase.co'
const apikey = 'sb_publishable_-xS6IfPQdJTva5exuZOyEA_PkFYsMhf'
const stats = Object.create(null)
let reader = read('reader','')
if (!/^[a-f0-9]{64}$/.test(reader)) {
  reader = Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
  save('reader',reader)
}

// The site shares its Pages origin with other projects. Keep author credentials in memory.
let session = null
let member=null
export const readerDrafts=new Map()
export function profileId() { return session?'owner':member?.id }
export function readerName() { return member?.nickname || '' }
let expiry
function updateIdentity() {
  const link=document.querySelector('#readerLink')
  link.textContent=session?'站长':member?.nickname || '登录 / 注册'
  link.href=profileId()?'#/profile/'+profileId():'#/account'
  document.querySelector('#results').replaceChildren()
  for(const id of Object.keys(stats)) delete stats[id]
  if(!session && !member) articles=articles.filter(p=>p.visibility==='public' || !p.visibility)
}
function setMember(value) {
  readerDrafts.clear()
  member=value
  clearTimeout(expiry)
  if(member) expiry=setTimeout(expireLogin,12*60*60*1000)
  updateIdentity()
}
function expireLogin() {
  session=null
  setMember(null)
  notify('登录已过期，请重新登录')
  window.dispatchEvent(new Event('sessionexpired'))
}
let refreshing
export function signedIn() { return !!session }
async function request(path,{method='GET',data,token,headers={}}={}) {
  const response = await fetch(base+path,{
    method,cache:'no-store',signal:AbortSignal.timeout(25000),
    headers:{apikey,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...headers},
    body:data===undefined?undefined:JSON.stringify(data)
  }).catch(()=>{throw new Error('网络连接失败，请重试')})
  const result = await response.text()
  if (!response.ok) {
    if (result.includes('faq changed')) throw new Error('这条问答已在别处修改，请刷新后再审核')
    if (result.includes('faq rate limit')) throw new Error('提问过于频繁，请稍后再试')
    if (result.includes('invalid question')) throw new Error('请填写 1～1000 字的问题')
    if (result.includes('invalid nickname')) throw new Error('请填写 1～24 字的昵称')
    if (result.includes('invalid faq reply')) throw new Error('请填写 1～3000 字的回复后再公开')
    if (result.includes('submission limit')) throw new Error('今天已投稿 3 次，请在北京时间次日零点后再试')
    if (result.includes('submission changed')) throw new Error('稿件已被修改或处理，请返回列表刷新')
    if (result.includes('invalid visibility')) throw new Error('请选择有效的可见范围')
    if (result.includes('invalid manuscript')) throw new Error('请检查标题、正文和备注的长度')
    if (result.includes('invalid contact')) throw new Error('请填写正确的电话号码或邮箱地址')
    if (result.includes('reader expired')) {
      if (member && member.token===data?.token) expireLogin()
      throw new Error('读者登录已过期，请重新登录')
    }
    if (result.includes('reserved nickname')) throw new Error('该昵称为站长保留，请换一个昵称')
    if (result.includes('already reviewed')) throw new Error('这条申请已处理，请刷新列表')
    if (result.includes('selection changed')) throw new Error('所选文章已在其他地方更改，本次未执行。请刷新后重试。')
    if (result.includes('comment unavailable')) throw new Error('原评论已被删除，请刷新后重试')
    if (result.includes('comment rate limit')) throw new Error('留言过于频繁，请稍后再试')
    if (result.includes('email_not_confirmed')) throw new Error('请先完成邮箱验证')
    if (result.includes('invalid_credentials')) throw new Error('站长密码不正确')
    if (response.status===429) throw new Error('操作过于频繁，请稍后再试')
    if (response.status===401 || response.status===403) {
      if(token && token===session?.access_token) expireLogin()
      throw new Error('需要重新登录或没有操作权限')
    }
    throw new Error('操作未完成，请刷新后重试')
  }
  return result?JSON.parse(result):null
}

async function accessToken() {
  if (!session) throw new Error('请重新登录')
  const old = session
  if (old.expires_at*1000 < Date.now()+60000) {
    refreshing ??= request('/auth/v1/token?grant_type=refresh_token',{
      method:'POST', data:{refresh_token:old.refresh_token}
    }).catch(err=>{
      if(old===session) expireLogin()
      throw err
    }).finally(()=>refreshing=null)
    const next = await refreshing
    if (session===old) session = next
  }
  if (!session) throw new Error('请重新登录')
  return session.access_token
}

export async function login(password,form) {
  const result = await request('/functions/v1/owner-login',{method:'POST',data:{password}})
  const allowed = await request('/rest/v1/rpc/is_author',{method:'POST',token:result.access_token,data:{}})
  if (allowed !== true) {
    await request('/auth/v1/logout?scope=local',{method:'POST',token:result.access_token})
    throw new Error('该账号没有作者权限')
  }
  const posts=await fetchArticles(null,result.access_token)
  if(!form.isConnected) {
    await request('/auth/v1/logout?scope=local',{method:'POST',token:result.access_token})
    return
  }
  if(member) readerLogout().catch(()=>{})
  session=result
  articles=posts
  updateIdentity()
  await react('stats').catch(()=>{})
}
export async function logout() {
  const current = session
  session=null
  updateIdentity()
  if(current) await request('/auth/v1/logout?scope=local',{method:'POST',token:current.access_token})
}

export let articles = []
async function fetchArticles(active,ownerToken) {
  const pageSize=100
  const posts=[]
  while(true) {
    const page=active
      ?await request('/rest/v1/rpc/member_posts',{method:'POST',data:{token:active.token,skip_rows:posts.length}})
      :await request('/rest/v1/posts?select=*&order=date.desc,id.asc&limit='+pageSize+'&offset='+posts.length,{token:ownerToken})
    posts.push(...page)
    if(page.length<pageSize) break
  }
  return posts
}
export async function loadArticles() {
  articles=await fetchArticles()
}

export function reactions(id) {
  return stats[id] || {liked:false,likes:'–',count:'–'}
}
export async function react(action,article,options={}) {
  const activeMember=member
  const author=signedIn()
  const result=await request('/rest/v1/rpc/react',{
    method:'POST',data:{action,article,token:activeMember?.token || reader,...options},
    token:author ? await accessToken() : null
  })
  if(activeMember!==member || author!==signedIn()) throw new Error('登录状态已变化，请刷新')
  Object.assign(stats,result.stats)
  return result.comments
}

export async function writePost(post,remove=false) {
  const author=profileId()
  const {id,revision,...fields}=post
  const method=remove?'DELETE':revision?'PATCH':'POST'
  if(remove && !revision) throw new Error('请刷新后重试')
  const query=revision?'?id=eq.'+encodeURIComponent(id)+'&revision=eq.'+encodeURIComponent(revision):''
  const data=remove?undefined:revision?{...fields,revision:crypto.randomUUID()}:{id,...fields}
  const result=await request('/rest/v1/posts'+query,{
    method,token:await accessToken(),data,headers:{Prefer:'return=representation'}
  })
  if(author!==profileId() || result?.length!==1) throw new Error('文章已变更或登录已失效，请先备份草稿再刷新')
  articles=articles.filter(p=>p.id!==id)
  if (!remove) articles.push(result[0])
  articles.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id))
  return result[0]
}

export function escapeText(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
}

export function markdown(body) {
  const html = window.marked.parse(body, {breaks: true})
  return window.DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p','strong','em','del','blockquote','code','pre','br','hr','a','ul','ol','li','h1','h2','h3','h4','h5','h6','table','thead','tbody','th','tr','td'],
    ALLOWED_ATTR: ['href','title','start'],
    ALLOW_DATA_ATTR: false
  })
}

export function prettyDate(date) {
  const [y,m,d] = date.split('-')
  return y+' 年 '+Number(m)+' 月 '+Number(d)+' 日'
}

let timer
export function notify(text) {
  const el = document.querySelector('#notice')
  el.textContent = text
  clearTimeout(timer)
  timer = setTimeout(() => el.textContent = '', 3200)
}
export async function changePassword(password) {
  await request('/auth/v1/user',{method:'PUT',token:await accessToken(),data:{password}})
}

export async function authorMessages(kind, cursor) {
  return request('/rest/v1/rpc/author_messages',{
    method:'POST', token:await accessToken(),
    data:{kind,before_time:cursor?.created_at ?? null,before_id:cursor?.id ?? null}
  })
}

export async function managePosts(posts,operation,category) {
  const items=posts.map(({id,revision})=>({id,revision}))
  const changes=await request('/rest/v1/rpc/manage_posts',{
    method:'POST',token:await accessToken(),
    data:{items,operation,new_category:category ?? null}
  })
  const byId=new Map(changes.map(item=>[item.id,item]))
  if (operation==='delete') articles=articles.filter(p=>!byId.has(p.id))
  else articles=articles.map(p=>byId.has(p.id)?{...p,...byId.get(p.id)}:p)
  return byId
}

export async function inboxStatus(kind=null,seenIds=[],markAll=false) {
  return request('/rest/v1/rpc/inbox_status',{
    method:'POST',token:await accessToken(),data:{kind,seen_ids:seenIds,mark_all:markAll}
  })
}

export async function readerAccess(operation,nick,mail,passphrase,form) {
  const result=await request('/rest/v1/rpc/reader_access',{
    method:'POST',data:{operation,nick,mail,passphrase}
  })
  if(operation==='login' && result.status==='approved' && result.token) {
    const posts=await fetchArticles(result)
    if(!form.isConnected || signedIn()) {
      await request('/rest/v1/rpc/reader_logout',{method:'POST',data:{token:result.token}})
      throw new Error('登录页面已关闭')
    }
    setMember(result)
    articles=posts
  }
  return result.status
}

export async function readerLogout() {
  const token=member?.token
  setMember(null)
  if(token) await request('/rest/v1/rpc/reader_logout',{method:'POST',data:{token}})
}

export function profileInfo(id) {
  return request('/rest/v1/rpc/profile_info',{method:'POST',data:{profile_key:id}})
}

export async function updateProfile(operation,value,oldPassword=null) {
  const active=member
  const id=profileId()
  if(!id) throw new Error('请先登录')
  const result=await request('/rest/v1/rpc/update_profile',{
    method:'POST',token:signedIn()?await accessToken():null,
    data:{token:active?.token ?? null,operation,new_value:value,old_password:oldPassword}
  })
  if(id!==profileId() || member!==active) throw new Error('登录状态已变化，请刷新')
  if(result!=='saved') throw new Error(({
    invalid:operation==='nickname'?'请填写有效的用户名，不能使用站长等保留名称':'请检查输入的内容和长度',
    daily:'今天已修改过'+(operation==='nickname'?'用户名':'密码')+'，请在北京时间次日零点后再试',
    wrong:'当前密码不正确',duplicate:'这个用户名已被使用',unchanged:'新旧内容相同，无需修改',
    limited:'操作过于频繁，请稍后再试'
  })[result] || '保存失败，请稍后再试')
  if(operation==='nickname') {
    active.nickname=value
    document.querySelector('#readerLink').textContent=value
    for(const p of articles) if(p.author_id===id) p.author_name=value
  }
}

export async function reviewReaders(queue,page,requestId=null,decision=null) {
  return request('/rest/v1/rpc/review_readers',{
    method:'POST',token:await accessToken(),data:{queue,skip_rows:page*20,request_id:requestId,decision}
  })
}

export async function askFaq(nick,question) {
  return request('/rest/v1/rpc/ask_faq',{
    method:'POST',token:signedIn()?await accessToken():null,
    data:{token:member?.token || reader,nick:member || signedIn()?null:nick,question}
  })
}

export async function faqPage(queue,cursor) {
  return request('/rest/v1/rpc/faq_page',{
    method:'POST',token:queue?await accessToken():null,
    data:{queue,before_time:cursor?.created_at ?? null,before_id:cursor?.id ?? null}
  })
}

export async function reviewFaq(item,decision,reply) {
  return request('/rest/v1/rpc/review_faq',{
    method:'POST',token:await accessToken(),
    data:{question_id:item.id,expected_revision:item.revision,decision,reply}
  })
}

export async function mySubmissions(page=0,versionId=null,draft=null) {
  const active=member
  if(!active) throw new Error('请先登录读者账号')
  const result=await request('/rest/v1/rpc/my_submissions',{
    method:'POST',data:{token:active.token,version_id:versionId,draft,skip_rows:page*20}
  })
  if(active!==member) throw new Error('读者账号已切换，请重新打开投稿页')
  return result
}

export async function refreshReaderArticles() {
  const active=member
  if(!active) return
  const posts=await fetchArticles(active)
  if(active!==member) return
  articles=posts
}

export async function deleteSubmission(versionId) {
  const active=member
  if(!active) throw new Error('请先登录读者账号')
  const id=await request('/rest/v1/rpc/delete_submission',{
    method:'POST',data:{token:active.token,version_id:versionId}
  })
  if(active!==member) return
  readerDrafts.delete(versionId)
  articles=articles.filter(p=>p.id!==id)
  delete stats[id]
  document.querySelector('#results').replaceChildren()
}

export async function reviewSubmissions(history,page,versionId=null,decision=null) {
  const result=await request('/rest/v1/rpc/review_submissions',{
    method:'POST',token:await accessToken(),data:{history,version_id:versionId,decision,skip_rows:page*20}
  })
  if(result.post && signedIn()) {
    articles=articles.filter(p=>p.id!==result.post.id)
    articles.unshift(result.post)
  }
  return result
}
