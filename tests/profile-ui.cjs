// Uses the intercepted browser fixture from the FAQ tests. No network or live account.
const assert=require('node:assert/strict')
const posts=['public','members','owner','public','public'].map((visibility,i)=>({
  id:'post-'+i,visibility,title:['山路','登录才能阅读','站长的日记','雨后的花园','一封来信'][i],
  date:'2026-12-01',category:'随笔',cover:'path',body:'测试正文',summary:'文章摘要',revision:'old',
  author_id:i>=3?'reader':null,author_name:i>=3?'小山':'站长'
}))
const people={owner:{nickname:'站长',bio:'喜欢在山间散步。'},reader:{nickname:'小山',bio:''}}
let published
function extra(name,data,req) {
  switch(name) {
    case 'posts':
      if(req.method()!=='GET') {
        published=data
        return [{...data,revision:'new',author_id:null,author_name:'站长'}]
      }
      return posts.filter(p=>p.visibility==='public' || req.headers().authorization==='Bearer owner')
    case 'member_posts':
      assert.equal(data.token,'reader')
      return posts.filter(p=>p.visibility!=='owner')
    case 'profile_info':return {id:data.profile_key,...people[data.profile_key]}
    case 'update_profile': {
      const self=people[data.token==='reader'?'reader':'owner']
      if(data.operation==='password') assert.equal(data.old_password,'old-test-pass')
      else self[data.operation]=data.new_value
      return 'saved'
    }
    case 'reader_logout': case 'logout':return null
  }
}

async function check(open) {
  const p=await open('account')
  p.on('dialog',d=>d.accept())
  await p.fill('.reader-form [name=nickname]','小山')
  await p.fill('[name=password]','test-password')
  await p.click('form button')
  await p.waitForSelector('#cards')
  assert.equal(await p.locator('#cards .card').count(),4)
  await p.click('#readerLink')
  await p.waitForSelector('#editBio')
  assert.equal(await p.locator('.profile .card').count(),2)
  await p.click('#editBio')
  await p.fill('[name=bio]','喜欢看书，也喜欢听雨。<img src=x>')
  await p.click('.profile form .primary')
  await p.getByText('喜欢看书，也喜欢听雨。<img src=x>').first().waitFor()
  for(const width of [320,390,768,1366]) {
    await p.setViewportSize({width,height:900})
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    const boxes=await p.locator('.profile .card').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().top))
    assert.ok(boxes[1]>boxes[0])
    if(process.env.PROFILE_SHOTS) await p.screenshot({path:'.check/profile-'+width+'.png'})
  }
  await p.click('.profile a[href="#/account"]')
  await p.fill('[name=nickname]','新山')
  await p.click('[data-change=nickname] button')
  await p.getByText('用户名已更新',{exact:false}).waitFor()
  await p.fill('[name=current]','old-test-pass')
  await p.fill('[name=password]','next-test-pass')
  await p.fill('[name=repeat]','next-test-pass')
  await p.click('[data-change=password] button')
  await p.getByText('密码已更新。').waitFor()
  await p.click('#readerLink')
  await p.waitForSelector('.profile h1')
  assert.equal(await p.textContent('.profile h1'),'新山')
  await p.click('#readerExit')
  await p.waitForSelector('#cards')
  assert.equal(await p.locator('#cards .card').count(),3)
  await p.click('.hero .profile-link')
  await p.waitForSelector('.profile .card')
  assert.equal(await p.locator('#editBio').count(),0)
  assert.equal(await p.locator('.profile .card').count(),1)
  await p.click('.studio-link')
  await p.fill('.signin [name=password]','owner-test')
  await p.click('.signin button')
  await p.waitForSelector('#newPost')
  assert.equal(await p.locator('.book').count(),5)
  await p.click('#newPost')
  const vis=p.locator('[name=visibility]')
  assert.equal(await vis.inputValue(),'public')
  await vis.selectOption('members')
  await p.fill('[name=title]','新稿')
  await p.fill('[name=body]','正文')
  await p.click('#publish')
  await p.waitForSelector('#publish:text("更新文章")')
  assert.equal(published.visibility,'members')
  await p.click('#backList')
  await p.click('.book[data-id=post-2] .open-post')
  assert.equal(await vis.inputValue(),'owner')
  await p.click('#readerLink')
  await p.click('#editBio')
  await p.fill('[name=bio]','站长的介绍')
  await p.click('.profile form .primary')
  await p.locator('.profile-bio').getByText('站长的介绍').waitFor()
  await p.click('.studio-link')
  await p.click('#exit')
  await p.click('#search')
  assert.equal(await p.locator('#results a').count(),3)
  console.log('PASS: account settings, responsive profiles, visibility defaults, publishing and logout')
}
module.exports={extra,check}
