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
    if (result.includes('selection changed')) throw new Error('所选文章已在其他地方更改，本次未执行。请刷新后重试。')
    if (result.includes('comment unavailable')) throw new Error('原评论已被删除，请刷新后重试')
    if (result.includes('comment rate limit')) throw new Error('留言过于频繁，请稍后再试')
    if (result.includes('email_not_confirmed')) throw new Error('请先完成邮箱验证')
    if (result.includes('invalid_credentials')) throw new Error('邮箱或密码不正确')
    if (response.status===401 || response.status===403) {
      if(token && token===session?.access_token) session=null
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
    }).finally(()=>refreshing=null)
    const next = await refreshing
    if (session===old) session = next
  }
  if (!session) throw new Error('请重新登录')
  return session.access_token
}

export async function login(email,password) {
  const result = await request('/auth/v1/token?grant_type=password',{method:'POST',data:{email,password}})
  const allowed = await request('/rest/v1/rpc/is_author',{method:'POST',token:result.access_token,data:{}})
  if (allowed !== true) {
    await request('/auth/v1/logout?scope=local',{method:'POST',token:result.access_token})
    throw new Error('该账号没有作者权限')
  }
  session=result
}
export async function logout() {
  const current = session
  session=null
  if(current) await request('/auth/v1/logout?scope=local',{method:'POST',token:current.access_token})
}

export let articles = []
export async function loadArticles() {
  const pageSize=100
  const posts=[]
  while(true) {
    const page=await request('/rest/v1/posts?select=*&order=date.desc,id.asc&limit='+pageSize+'&offset='+posts.length)
    posts.push(...page)
    if(page.length<pageSize) break
  }
  articles=posts
}

export function reactions(id) {
  return stats[id] || {liked:false,likes:'–',count:'–'}
}
export async function react(action,article,options={}) {
  const result=await request('/rest/v1/rpc/react',{
    method:'POST',data:{action,article,token:reader,...options},
    token:session && action!=='stats' ? await accessToken() : null
  })
  Object.assign(stats,result.stats)
  return result.comments
}

export async function writePost(post,remove=false) {
  const {id,revision,...fields}=post
  const method=remove?'DELETE':revision?'PATCH':'POST'
  if(remove && !revision) throw new Error('请刷新后重试')
  const query=revision?'?id=eq.'+encodeURIComponent(id)+'&revision=eq.'+encodeURIComponent(revision):''
  const data=remove?undefined:revision?{...fields,revision:crypto.randomUUID()}:{id,...fields}
  const result=await request('/rest/v1/posts'+query,{
    method,token:await accessToken(),data,headers:{Prefer:'return=representation'}
  })
  if(result?.length!==1) throw new Error('文章已变更或登录已失效，请先备份草稿再刷新')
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
