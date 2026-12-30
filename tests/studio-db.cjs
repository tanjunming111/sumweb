const {PGlite}=require('@electric-sql/pglite')
const assert=require('node:assert/strict')
const fs=require('node:fs')
;(async()=>{
  const db=new PGlite()
  await db.exec(`
  create role anon;
  create role authenticated;
  create schema auth;
  create table auth.users(id uuid primary key,email_confirmed_at timestamptz,deleted_at timestamptz,is_anonymous boolean,banned_until timestamptz);
  create table auth.sessions(id uuid primary key,user_id uuid);
  create function auth.uid() returns uuid language sql as $$select case when current_setting('role')='authenticated' then nullif(current_setting('test.uid',true),'')::uuid end$$;
  create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('session_id',current_setting('test.session',true))$$;
  `)
  await db.exec(fs.readFileSync('schema.sql','utf8'))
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
  assert.deepEqual(await status(),{likes:45,comments:45})
  const firstLikes=(await feed('likes')).entries.slice(0,20)
  assert.deepEqual(await status('likes',firstLikes.map(l=>l.id)),{likes:25,comments:45})
  await status(null,[],true)
  await db.exec("reset role;insert into journal_private.likes(post_id,reader) select 'post-1',convert_to('more'||i,'utf8') from generate_series(1,101) i;set role authenticated")
  assert.equal((await status()).likes,101)
  await status(null,[],true)
  const parent=(await feed('comments')).entries[0]
  const reply=(await react('reply','c','post-2',parent.id)).comments.find(c=>c.parent_id===parent.id)
  assert.equal(reply.by_author,true)
  assert.equal(reply.nickname,'站长')
  assert.equal(reply.thread_id,parent.id)
  assert.equal((await feed('comments')).entries[0].replied,true)
  assert.deepEqual(await status(),{likes:0,comments:0})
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
  assert.deepEqual(await status(),{likes:1,comments:1})
  const last=(await feed('comments')).entries[0]
  assert.ok(last.unread && last.id===guest.id && !('reader' in last))
  await status('comments',[last.id])
  assert.deepEqual(await status(),{likes:1,comments:0})
  await db.exec('set role anon')
  await react('unlike','e','post-1')
  await db.exec('set role authenticated')
  await react('remove','c','post-2',parent.id)
  const remaining=(await react('read','c','post-2')).comments
  assert.ok(remaining.some(c=>c.id===reply.id && c.parent_id===null))
  assert.deepEqual(await status(),{likes:0,comments:0})
  console.log('PASS: replies, deleted parents, permissions, individual reads, 101 unread, author exclusions')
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
