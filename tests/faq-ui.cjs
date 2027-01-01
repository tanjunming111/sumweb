// Browser smoke test. All requests are intercepted, including the mock sign-ins.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const origin='https://journal.test/'
const errors=[]
const records=[]
const profiles=require('./profile-ui.cjs')

function rpc(name,data) {
  switch(name) {
    case 'posts': case 'member_posts': return []
    case 'react': return {stats:{}}
    case 'owner-login': return {access_token:'owner',expires_at:Date.now()/1000+3600}
    case 'is_author': return true
    case 'reader_access': return {id:'reader',nickname:'小山',status:'approved',token:'reader'}
    case 'inbox_status': return {likes:0,comments:0,faq:records.filter(r=>r.status==='pending').length}
    case 'ask_faq':
      if(data.token==='reader') assert.equal(data.nick,null)
      records.unshift({id:String(records.length),revision:'v1',nickname:data.nick || '小山',
        identity_kind:data.token==='reader'?'reader':'guest',question:data.question,answer:'',
        created_at:new Date().toISOString(),status:'pending'})
      return null
    case 'faq_page': return records.filter(r=>r.status===(data.queue || 'approved'))
    case 'review_faq': {
      const r=records.find(r=>r.id===data.question_id)
      assert.equal(r.revision,data.expected_revision)
      r.status=data.decision
      r.answer=data.reply
      return r.revision+='x'
    }
    default: throw Error(name)
  }
}

;(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true})
  try {
    const context=await browser.newContext()
    context.setDefaultTimeout(5000)
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      try {
        if(req.url().startsWith(origin)) {
          const file=url.pathname==='/'?'index.html':url.pathname.slice(1)
          assert.ok(!file.includes('..') && fs.existsSync('docs/'+file))
          return route.fulfill({path:'docs/'+file})
        }
        const name=url.pathname.split('/').at(-1)
        const data=req.postDataJSON()
        const result=profiles.extra(name,data,req)
        return route.fulfill({contentType:'application/json',body:JSON.stringify(result===undefined?rpc(name,data):result)})
      } catch(e) {errors.push(e);await route.abort()}
    })
    const open=async path=>{
      const page=await context.newPage()
      page.on('pageerror',e=>errors.push(e))
      await page.goto(origin+'#/'+path)
      return page
    }
    await profiles.check(open)
    const reader=await open('faq')
    assert.equal(await reader.locator('nav a[href="#/guide"] + a + a').textContent(),'投稿')
    const form=reader.locator('.ask-form')
    const openForm=async()=>{
      const toggle=reader.getByRole('button',{name:'提交问题'})
      await toggle.waitFor()
      assert.equal(await form.isVisible(),false)
      await toggle.click()
      assert.ok(await form.isVisible())
    }
    const submit=async text=>{
      await reader.fill('[name=question]',text)
      await reader.getByRole('button',{name:'确认提交'}).click()
      await form.waitFor({state:'hidden'})
      await reader.getByText('问题已提交，等待作者审核。').waitFor()
    }
    await openForm()
    assert.ok(await reader.locator('[name=nickname]:focus').count())
    await reader.fill('[name=nickname]','访客 <b>')
    await reader.fill('[name=question]','草稿')
    await reader.getByRole('button',{name:'收起表单'}).click()
    await openForm()
    assert.equal(await reader.inputValue('[name=question]'),'草稿')
    await submit('能用 <img src=x> 吗？')
    await reader.click('#readerLink')
    await reader.fill('.reader-form [name=nickname]','小山')
    assert.equal(await reader.locator('[name=email]').count(),0)
    await reader.fill('[name=password]','test-password')
    await reader.click('form button')
    await reader.waitForURL(origin+'#/')
    await reader.click('nav a[href="#/faq"]')
    await openForm()
    assert.ok(await reader.locator('[name=question]:focus').count())
    const nick=reader.locator('[name=nickname]')
    assert.equal(await nick.inputValue(),'小山')
    assert.equal(await nick.isEditable(),false)
    await submit('能上传图片吗？')
    const author=await open('write/faq/pending')
    assert.equal(await author.locator('[name=email]').count(),0)
    await author.fill('[name=password]','test-password')
    await author.click('form button')
    await author.waitForSelector('#faqLink .unread')
    assert.equal(await author.textContent('#faqLink .unread'),'2')
    await author.waitForSelector('.faq-item')
    assert.deepEqual(await author.locator('.faq-item h3').allTextContents(),['能上传图片吗？','能用 <img src=x> 吗？'])
    assert.equal(await author.locator('.faq-item img').count(),0)
    for(const width of [320,360,390,446,560,701,768,905,906,921,980,1101,1366]) {
      await author.setViewportSize({width,height:900})
      assert.ok(await author.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
        [...document.querySelectorAll('nav a,.studio-tabs a,.brand')].every(a=>a.offsetHeight<65)), 'Overflow at '+width)
      if(process.env.FAQ_SHOTS && [360,1366].includes(width)) await author.screenshot({path:'.check/faq-admin'+width+'.png'})
    }
    const item=author.locator('.faq-item').first()
    const move=async state=>item.locator('[data-state='+state+']').click()
    const tab=async state=>{
      await author.click('.feed-tools a[href="#/write/faq/'+state+'"]')
      await author.waitForSelector('.feed-tools a[href="#/write/faq/'+state+'"][aria-current]')
      await author.waitForSelector('.faq-item')
    }
    await move('approved')
    assert.equal(records[0].status,'pending')
    await item.locator('textarea').fill('作者的回复')
    await move('approved')
    await author.waitForSelector('.faq-item:nth-child(2)',{state:'detached'})
    await reader.click('nav a[href="#/guide"]')
    await reader.waitForSelector('.guide')
    await reader.click('nav a[href="#/faq"]')
    await reader.getByText('作者的回复').waitFor()
    assert.equal(await form.isVisible(),false)
    await reader.setViewportSize({width:320,height:740})
    assert.ok(await reader.getByText('作者的回复').evaluate(el=>el.getBoundingClientRect().bottom<innerHeight))
    await openForm()
    assert.ok(await reader.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await reader.getByRole('button',{name:'收起表单'}).click()
    if(process.env.FAQ_SHOTS) {
      await reader.setViewportSize({width:390,height:920})
      await reader.screenshot({path:'.check/faq-reader.png',fullPage:true})
    }
    await tab('approved')
    await item.locator('textarea').fill('更新的回复')
    await move('approved')
    await author.getByText('公开回复已更新').waitFor()
    await move('rejected')
    await author.waitForSelector('.faq-item',{state:'detached'})
    await reader.click('#refresh')
    await reader.waitForSelector('.faq-item',{state:'detached'})
    await tab('rejected')
    assert.equal(await item.locator('textarea').inputValue(),'更新的回复')
    await move('pending')
    await author.waitForSelector('.faq-item',{state:'detached'})
    await tab('pending')
    assert.equal(await author.locator('.faq-item').count(),2)
    assert.deepEqual(errors,[])
    console.log('PASS: guest and member FAQ, moderation, visibility, escaping, responsive layout')
  } finally {await browser.close()}
})().catch(e=>{console.error(e,errors);process.exitCode=1})
