const {PGlite}=require('@electric-sql/pglite')
const assert=require('node:assert/strict')
const fs=require('node:fs')
;(async()=>{
  const db=new PGlite()
  await db.exec(`
  create role anon;
  create role authenticated;
  create role service_role;
  create schema auth;
  create table auth.users(id uuid primary key,email_confirmed_at timestamptz,deleted_at timestamptz,is_anonymous boolean,banned_until timestamptz,email text default 'test@example.org');
  create table auth.sessions(id uuid primary key,user_id uuid);
  create function auth.uid() returns uuid language sql as $$select case when current_setting('role')='authenticated' then nullif(current_setting('test.uid',true),'')::uuid end$$;
  create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('session_id',current_setting('test.session',true))$$;
  `)
  // PGlite lacks pgcrypto. Substitute test doubles only in this in-memory database.
  await db.exec(`
    create schema extensions;
    create function extensions.gen_salt(text,int) returns text language sql as $$ select 'fixture'::text $$;
    create function extensions.crypt(text,text) returns text language sql as $$ select 'fixture:'||$1 $$;
    create function extensions.gen_random_bytes(int) returns bytea language sql as $$ select sha256(convert_to(gen_random_uuid()::text,'UTF8')) $$;
  `)
  await db.exec(fs.readFileSync('schema.sql','utf8').replace('create extension if not exists pgcrypto with schema extensions;',''))
  await assert.rejects(()=>db.exec('set role anon; select public.owner_login_email()'),/permission denied/)
  await db.exec('reset role')
  await db.exec(`
    insert into auth.users values(gen_random_uuid(),now(),null,false,null);
    insert into auth.sessions select gen_random_uuid(),id from auth.users;
    insert into journal_private.owner(user_id) select id from auth.users;
    insert into public.posts(id,title,body,summary,date,cover,category)
       select 'post-'||i,'Title '||i,'Body','Summary',current_date,'type','随笔' from generate_series(1,3) i;
    insert into journal_private.likes (post_id,reader,created_at)
      select 'post-1',convert_to(i::text,'utf8'),case when i<4 then null else now()-make_interval(mins=>i/2) end from generate_series(1,45) i;
    insert into journal_private.comments(post_id,reader,nickname,body,created_at)
      select 'post-2',convert_to(i::text,'utf8'),'User','Comment '||i,now()-make_interval(mins=>i/2) from generate_series(1,45) i;
    set role anon;
  `)
  const query=async(s,args=[])=> (await db.query(s,args)).rows
  const feed=async(kind,cursor)=> (await query('select public.author_messages($1,$2,$3) as response',[kind,cursor?.created_at??null,cursor?.id??null]))[0].response
  const batch=async (items,op,category)=> (await query('select public.manage_posts($1,$2,$3) as result',[JSON.stringify(items),op,category??null]))[0].result
  const posts=async()=>query('select id,revision,category from public.posts order by id')
  const status=async(kind=null,ids=[],all=false)=>(await query('select public.inbox_status($1,$2,$3) as s',[kind,ids,all]))[0].s
  const react=async(action,reader,article,target=null)=>(await query(
    "select public.react($1,$2,$3,'User','Text',$4) as r",[action,reader.repeat(64),article,target]))[0].r
  await assert.rejects(()=>status(),/permission denied/)
  const original=await posts()
  assert.ok((await query('select visibility from public.posts')).every(p=>p.visibility==='public'))
  await assert.rejects(()=>feed('likes'),/permission denied/)
  await assert.rejects(()=>batch(original,'delete'),/permission denied/)
  await db.exec('set role authenticated')
  await assert.rejects(()=>feed('comments'),/author required/)
  await assert.rejects(()=>status(null,[],true),/author required/)
  await assert.rejects(()=>batch(original,'delete'),/author required/)
  await db.exec(`reset role;select set_config('test.uid',user_id::text,false),set_config('test.session',id::text,false) from auth.sessions;set role authenticated;`)
  for(const kind of ['likes','comments']){
    const all=[]
    for(let i=0;i<3;i++){
      const {entries}=await feed(kind,all.at(-1))
      all.push(...entries.slice(0,20))
    }
    assert.equal(new Set(all.map(i=>i.id)).size,45)
    assert.equal(all.filter(i=>i.created_at==null).length,kind==='likes'?3:0)
    assert.ok(all.every(m=>!('reader' in m)))
    for(let i=1;i<all.length;i++) assert.ok(Date.parse(all[i-1].created_at||'1970')>=Date.parse(all[i].created_at||'1970'))
  }
  assert.deepEqual(await status(),{faq:0,submissions:0,pending:0,likes:45,comments:45})
  const firstLikes=(await feed('likes')).entries.slice(0,20)
  assert.deepEqual(await status('likes',firstLikes.map(l=>l.id)),{faq:0,submissions:0,pending:0,likes:25,comments:45})
  await status(null,[],true)
  await db.exec("reset role;insert into journal_private.likes(post_id,reader) select 'post-1',convert_to('more'||i,'utf8') from generate_series(1,101) i;set role authenticated")
  assert.equal((await status()).likes,101)
  await status(null,[],true)
  const parent=(await feed('comments')).entries[0]
  const reply=(await react('reply','c','post-2',parent.id)).comments.find(c=>c.parent_id===parent.id)
  assert.equal(reply.by_author,true)
  assert.equal(reply.nickname,'站长')
  assert.equal(reply.thread_id,parent.id)
  const messages=(await feed('comments')).entries
  assert.equal(messages.find(c=>c.id===parent.id).replied,true)
  assert.equal(messages[0].by_author,true)
  assert.equal(messages[0].id,reply.id)
  await react('like','a','post-1')
  const own=(await feed('likes')).entries[0]
  assert.ok(own.by_author && !own.unread && own.nickname==='站长')
  await react('unlike','b','post-1')
  assert.deepEqual(await status(),{faq:0,submissions:0,pending:0,likes:0,comments:0})
  await db.exec("set role anon")
  await assert.rejects(()=>react('reply','d','post-1',reply.id),/comment unavailable/)
  await assert.rejects(()=>react('remove','d','post-2',reply.id),/comment unavailable/)
  const guest=(await react('reply','d','post-2',reply.id)).comments.find(c=>c.parent_id===reply.id)
  assert.equal(guest.thread_id,parent.id)
  assert.equal(guest.by_author,false)
  assert.equal(guest.reply_to,'站长')
  await react('like','e','post-1')
  await react('like','e','post-1')
  await db.exec('set role authenticated')
  assert.deepEqual(await status(),{faq:0,submissions:0,pending:0,likes:1,comments:1})
  const last=(await feed('comments')).entries[0]
  assert.ok(last.unread && last.id===guest.id && !('reader' in last))
  await status('comments',[last.id])
  assert.deepEqual(await status(),{faq:0,submissions:0,pending:0,likes:1,comments:0})
  await db.exec('set role anon')
  await react('unlike','e','post-1')
  await db.exec('set role authenticated')
  await react('remove','c','post-2',parent.id)
  const remaining=(await react('read','c','post-2')).comments
  assert.ok(remaining.some(c=>c.id===reply.id && c.parent_id===null))
  assert.deepEqual(await status(),{faq:0,submissions:0,pending:0,likes:0,comments:0})
  console.log('PASS: replies, deleted parents, permissions, individual reads, 101 unread, author history')
  const access=async(op,nick='秋天',mail='test@example.org',pw='test-only-pass')=>
    (await query('select public.reader_access($1,$2,$3,$4) as r',[op,nick,mail,pw]))[0].r
  const review=async(id=null,decision=null,queue='pending')=>
    (await query('select public.review_readers($1,$2,$3) as r',[queue,id,decision]))[0].r
  const interact=async(token,action='read')=>
    (await query("select public.react($1,$2,'post-1','站长','Test') as r",[action,token]))[0].r
  await db.exec('set role anon')
  await assert.rejects(()=>review(),/permission denied/)
  await assert.rejects(()=>query('select * from journal_private.readers'),/permission denied/)
  assert.equal((await access('register','站长')).status,'invalid')
  assert.equal((await access('register')).status,'pending')
  assert.equal((await access('register')).status,'duplicate')
  assert.equal((await access('register','夏日','two@example.org')).status,'pending')
  assert.deepEqual(await access('login'),{status:'pending'})
  assert.equal((await access('login','其他人')).status,'invalid')
  assert.equal((await access('login','秋天','test@example.org','wrong-password')).status,'invalid')
  await db.exec('set role authenticated')
  assert.equal((await status()).pending,2)
  const queue=await review()
  assert.equal(queue.length,2)
  assert.ok(!JSON.stringify(queue).includes('password'))
  const id=queue.find(e=>e.nickname==='秋天').id
  await db.exec("set test.uid='00000000-0000-0000-0000-000000000001'")
  await assert.rejects(()=>review(id,'approved'),/author required/)
  await db.exec("reset role;select set_config('test.uid',user_id::text,false) from auth.sessions; set role authenticated")
  const left=await review(id,'approved')
  await assert.rejects(()=>review(id,'rejected'),/already reviewed/)
  assert.equal((await review(left[0].id,'rejected')).length,0)
  assert.equal((await review(null,null,'history')).length,2)
  await db.exec('set role anon')
  assert.deepEqual(await access('login','夏日','two@example.org'),{status:'rejected'})
  const a=await access('login'), b=await access('login','秋天','TEST@example.org')
  assert.ok(a.token && b.token && a.token!==b.token)
  await interact(a.token,'like')
  await interact(b.token,'like')
  const comment=(await interact(a.token,'comment')).comments[0]
  assert.ok(comment.member && !comment.by_author && comment.nickname==='秋天')
  assert.ok((await interact(b.token)).comments[0].removable)
  await query('select public.reader_logout($1)',[a.token])
  await assert.rejects(()=>interact(a.token),/reader expired/)
  const ask=(token,nick,question)=>query('select public.ask_faq($1,$2,$3)',[token,nick,question])
  const faq=async(queue=null,cursor=null)=>(await query('select public.faq_page($1,$2,$3) as entries',
    [queue,cursor?.created_at??null,cursor?.id??null]))[0].entries
  const moderate=async(item,decision,reply='')=>(await query('select public.review_faq($1,$2,$3,$4) as rev',
    [item.id,item.revision,decision,reply]))[0].rev
  const faqGuest='f'.repeat(64)
  await assert.rejects(()=>ask(a.token,'其他人','失效'),/reader expired/)
  await assert.rejects(()=>ask(faqGuest,'站长','冒名'),/reserved nickname/)
  await assert.rejects(()=>ask(faqGuest,' ','空昵称'),/invalid nickname/)
  await assert.rejects(()=>ask(faqGuest,'游客','\n　'),/invalid question/)
  await assert.rejects(()=>ask(faqGuest,'游客','问'.repeat(1001)),/invalid question/)
  await ask(faqGuest,'游客','如何提问？')
  await assert.rejects(()=>ask(faqGuest,'游客','重复提交'),/faq rate limit/)
  await ask(b.token,'冒名','读者问题')
  assert.deepEqual(await faq(),[])
  await assert.rejects(()=>query('select * from journal_private.faq'),/permission denied/)
  await assert.rejects(()=>faq('pending'),/author required/)
  await assert.rejects(()=>moderate({},'approved','回复'),/permission denied/)
  await db.exec("set role authenticated; set test.uid='00000000-0000-0000-0000-000000000001'")
  await assert.rejects(()=>faq('rejected'),/author required/)
  await assert.rejects(()=>moderate({},'rejected'),/author required/)
  await db.exec("reset role;select set_config('test.uid',user_id::text,false) from auth.sessions;set role authenticated")
  await ask(null,'冒名','站长问题')
  const faqPending=await faq('pending')
  assert.deepEqual(faqPending.map(i=>i.nickname),['站长','秋天','游客'])
  assert.equal((await status()).faq,3)
  const item=faqPending[1]
  await assert.rejects(()=>moderate(item,'approved','　\n'),/invalid faq reply/)
  await assert.rejects(()=>moderate(item,'other'),/invalid decision/)
  const change=async(decision,answer)=>{
    item.revision=await moderate(item,decision,answer)
    assert.equal((await faq(decision)).find(i=>i.id===item.id).answer,answer)
    await db.exec('set role anon')
    const published=await faq()
    assert.deepEqual(published,decision==='approved'?[{...item,answer,revision:null}]:[])
    await db.exec('set role authenticated')
  }
  const stale={...item}
  await change('approved','回复')
  await assert.rejects(()=>moderate(stale,'rejected'),/faq changed/)
  await change('approved','更新回复')
  await change('pending','更新回复')
  await change('rejected','保留草稿')
  await change('approved','再发布')
  await change('rejected','撤回')
  await change('pending','撤回')
  await db.exec(`reset role;insert into journal_private.faq(nickname,identity_kind,question)
    select '测试','guest',i::text from generate_series(1,24) i; set role authenticated`)
  const firstPage=await faq('pending')
  assert.equal(firstPage.length,21)
  const rest=await faq('pending',firstPage[19])
  assert.equal(rest.length,7)
  assert.equal(new Set([...firstPage.slice(0,20),...rest].map(i=>i.id)).size,27)
  await db.exec('reset role; truncate journal_private.faq; set role anon')
  console.log('PASS: FAQ identities, access, moderation transitions, public visibility, stale writes and pagination')
  await db.exec('set role authenticated')
  assert.equal((await feed('likes')).entries[0].nickname,'秋天')
  assert.deepEqual(await status(),{faq:0,submissions:0,pending:0,likes:1,comments:1})
  const send=async(draft=null,id=null,token=b.token)=>
    (await query('select public.my_submissions($1,$2,$3) as r',[token,draft && JSON.stringify(draft),id]))[0].r
  const decide=async(id=null,decision=null,history=false)=>
    (await query('select public.review_submissions($1,$2,$3) as r',[history,id,decision]))[0].r
  const draft={title:'九月',category:'随笔',cover:'type',contact:'private@example.org',note:'仅审核可见',body:'山'.repeat(499)+'🌙',nickname:'伪造'}
  await db.exec('set role anon')
  await assert.rejects(()=>decide(),/permission denied/)
  await assert.rejects(()=>query('select * from journal_private.submissions'),/permission denied/)
  await assert.rejects(()=>send(draft,null,a.token),/reader expired/)
  await assert.rejects(()=>send({...draft,body:draft.body+'a'}),/invalid manuscript/)
  await assert.rejects(()=>send({...draft,contact:'123'}),/invalid contact/)
  const initial=await send(draft)
  assert.equal(initial.used,1)
  const first=initial.entries[0].id
  assert.equal((await posts()).length,3)
  await access('register','冬天','winter@example.org')
  await db.exec('set role authenticated')
  await review((await review())[0].id,'approved')
  await db.exec('set role anon')
  const other=await access('login','冬天','winter@example.org')
  assert.ok(other.token)
  assert.equal((await send(null,first,other.token)).entries.length,0)
  await assert.rejects(()=>send(draft,first,other.token),/submission changed/)
  const second=(await send({...draft,contact:'+86 138 0000 0000'},first)).entries[0]
  await assert.rejects(()=>send(draft,first),/submission changed/)
  await db.exec('set role authenticated')
  assert.equal((await status()).submissions,1)
  await assert.rejects(()=>decide(first,'approved'),/submission changed/)
  await db.exec("set test.uid='00000000-0000-0000-0000-000000000001'")
  await assert.rejects(()=>decide(second.id,'approved'),/author required/)
  await db.exec("reset role;select set_config('test.uid',user_id::text,false) from auth.sessions; set role authenticated")
  const pending=(await decide()).entries[0]
  assert.equal(pending.note,draft.note)
  assert.equal(pending.contact,'+86 138 0000 0000')
  const result=(await decide(second.id,'approved')).post
  assert.equal(result.author_name,'秋天')
  assert.equal(result.author_id,b.id)
  assert.equal(result.body,draft.body)
  assert.ok(!('contact' in result || 'note' in result))
  await assert.rejects(()=>decide(second.id,'approved'),/submission changed/)
  await db.exec('set role anon')
  const updatedDraft=await send({...draft,body:'修改后的正文'},second.id)
  assert.equal(updatedDraft.used,3)
  await assert.rejects(()=>send(draft),/submission limit/)
  assert.equal((await query('select body from public.posts where id=$1',[result.id]))[0].body,draft.body)
  await db.exec('set role authenticated')
  await decide(updatedDraft.entries[0].id,'rejected')
  assert.equal((await status()).submissions,0)
  assert.equal((await decide(null,null,true)).entries.length,2)
  await db.exec("reset role;update journal_private.submissions set created_at=now()-interval '1 day';set role anon")
  assert.equal((await send()).used,0)
  const nextDay=await send({...draft,body:'新版本'},updatedDraft.entries[0].id)
  const profile=async key=>(await query('select public.profile_info($1) as p',[key]))[0].p
  const update=async (op,value,old=null,token=b.token)=>
    (await query('select public.update_profile($1,$2,$3,$4) as result',[token,op,value,old]))[0].result
  const readerPosts=async token=>query('select id from public.member_posts($1) order by id',[token])
  const stats=async token=>(await query("select public.react('stats',$1) as r",[token]))[0].r.stats
  assert.equal((await access('register','无邮箱',null)).status,'invalid')
  const extra=await access('login','秋天',null)
  assert.equal(extra.id,b.id)
  assert.deepEqual(await profile(b.id),{nickname:'秋天',bio:'',id:b.id})
  await assert.rejects(()=>update('bio','无权限',null,a.token),/reader expired/)
  assert.equal(await update('bio','读者简介'),'saved')
  assert.equal((await profile(b.id)).bio,'读者简介')
  assert.equal((await profile(other.id)).bio,'')
  assert.equal(await update('nickname','冬天'),'duplicate')
  assert.equal(await update('nickname','站长'),'invalid')
  assert.equal(await update('nickname','秋天'),'unchanged')
  assert.equal(await update('nickname','新秋'),'saved')
  assert.equal(await update('nickname','更名',null,extra.token),'daily')
  assert.equal((await profile(b.id)).nickname,'新秋')
  assert.equal((await query('select author_name from public.posts where id=$1',[result.id]))[0].author_name,'新秋')
  assert.equal(await update('password','test-new-pass','wrong'),'wrong')
  assert.equal(await update('password','test-new-pass','test-only-pass'),'saved')
  assert.equal(await update('password','next-pass','test-new-pass'),'daily')
  await assert.rejects(()=>readerPosts(extra.token),/reader expired/)
  assert.equal((await access('login','秋天',null)).status,'invalid')
  assert.equal((await access('login','新秋',null)).status,'invalid')
  assert.equal((await access('login','新秋',null,'test-new-pass')).id,b.id)
  await db.exec("reset role;update journal_private.readers set renamed_on=renamed_on-1,password_on=password_on-1;set role anon")
  assert.equal(await update('nickname','金秋'),'saved')
  assert.equal(await update('password','next-pass','test-new-pass'),'saved')
  await db.exec("set role authenticated")
  assert.equal(await update('bio','站长介绍',null,null),'saved')
  assert.equal((await profile('owner')).bio,'站长介绍')
  await assert.rejects(()=>update('nickname','伪造'),/author required/)
  await assert.rejects(()=>query('select public.owner_login_email()'),/permission denied/)
  await db.exec("set role service_role")
  assert.equal((await query('select public.owner_login_email() as mail'))[0].mail,'test@example.org')
  await db.exec(`set role authenticated;
    update public.posts set visibility='members' where id='post-1';
    update public.posts set visibility='owner' where id='post-2';`)
  assert.equal((await posts()).length,4)
  await db.exec("set role anon")
  assert.equal((await posts()).length,2)
  assert.equal((await readerPosts(b.token)).length,3)
  const guestToken='5'.repeat(64)
  assert.equal((await stats(guestToken))['post-1'],undefined)
  assert.ok((await stats(b.token))['post-1'])
  assert.equal((await stats(b.token))['post-2'],undefined)
  await assert.rejects(()=>interact(guestToken),/missing article/)
  await assert.rejects(()=>query("select public.react('read',$1,'post-2')",[b.token]),/missing article/)
  await assert.rejects(()=>readerPosts('bad'),/reader expired/)
  await db.exec("set role authenticated;set test.uid='00000000-0000-0000-0000-000000000001'")
  assert.equal((await posts()).length,2)
  await db.exec("reset role;select set_config('test.uid',user_id::text,false) from auth.sessions;set role authenticated;update public.posts set visibility='public'")
  console.log('PASS: profiles, nickname login, password revocation, independent daily quotas, RLS and interaction visibility')
  await db.exec('set role authenticated')
  const revised=(await decide(nextDay.entries[0].id,'approved')).post
  assert.equal(revised.author_name,'金秋')
  assert.equal(revised.author_id,b.id)
  assert.equal(revised.id,result.id)
  assert.equal(revised.body,'新版本')
  assert.notEqual(revised.revision,result.revision)
  await batch([{id:revised.id,revision:revised.revision}],'delete')
  console.log('PASS: private review, 500 characters, three submissions, superseded versions, approval, rejection, daily reset')
  await db.exec("reset role;update journal_private.reader_sessions set expires_at=now();set role anon")
  await assert.rejects(()=>interact(b.token),/reader expired/)
  await db.exec('set role authenticated')
  console.log('PASS: registration, approval, rejection, identity, repeated login, logout, expiry, privileges')
  const selected=original.slice(0,2)
  const updated=await batch(selected,'category','阅读')
  assert.equal(updated.length,2)
  assert.equal((await posts())[0].category,'阅读')
  await assert.rejects(()=>batch([selected[0],original[2]],'delete'),/selection changed/)
  assert.equal((await posts()).length,3)
  await assert.rejects(()=>batch([selected[0],original[2]],'category','旅行'),/selection changed/)
  assert.equal((await posts())[2].category,'随笔')
  await batch(updated,'delete')
  assert.equal((await posts()).length,1)
  assert.equal((await feed('likes')).likes,0)
  assert.equal((await feed('comments')).comments,0)
  console.log('PASS: 3 roles, likes/comments 45 each, tied dates, undated, 3 pages, batch update/delete, rollback, cascade')
  await db.close()
})().catch(e=>{console.log(e.stack,e.detail);process.exitCode=1})
