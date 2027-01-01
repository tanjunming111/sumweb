create schema journal_private;
revoke all on schema journal_private from public, anon, authenticated;
grant usage on schema journal_private to anon, authenticated;

create table journal_private.owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references auth.users(id) on delete cascade
);
alter table journal_private.owner enable row level security;
revoke all on journal_private.owner from public, anon, authenticated;
create function journal_private.is_author() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from auth.users u
    join journal_private.owner o on u.id = o.user_id
    join auth.sessions s on s.user_id=u.id and s.id::text = (auth.jwt()->>'session_id')
    where u.id=auth.uid() and u.email_confirmed_at is not null
      and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until < now())
  )
$$;
revoke all on function journal_private.is_author() from public,anon;
grant execute on function journal_private.is_author() to authenticated;
create function public.is_author() returns boolean language sql stable security invoker
set search_path = '' as $$ select journal_private.is_author() $$;
revoke all on function public.is_author() from public,anon;
grant execute on function public.is_author() to authenticated;

create table public.posts (
 id text primary key check(id ~ '^[a-z0-9-]{1,64}$'),
 title text not null check(char_length(btrim(title)) between 1 and 60),
 category text not null check(category in ('随笔','思考','阅读','旅行')),
 date date not null check(date between date '1900-01-01' and date '9999-12-31'),
 summary text not null check(char_length(summary)<=120),
 body text not null check(octet_length(body)<=1048576 and length(btrim(body))>0),
 cover text not null check(cover in ('mountain','train','dusk','desk','lake','path','type')),
 revision uuid not null default gen_random_uuid()
);
create index posts_date_id on public.posts (date desc,id);
alter table public.posts enable row level security;
revoke all on public.posts from public,anon,authenticated;
grant select on public.posts to anon,authenticated;
grant insert(id,title,category,date,summary,body,cover),update(title,category,date,summary,body,cover,revision),delete on public.posts to authenticated;
create policy read_posts on public.posts for select to anon,authenticated using(true);
create policy author_insert on public.posts for insert to authenticated with check ((select journal_private.is_author()));
create policy author_update on public.posts for update to authenticated using ((select journal_private.is_author())) with check ((select journal_private.is_author()));
create policy author_delete on public.posts for delete to authenticated using ((select journal_private.is_author()));

create table journal_private.likes (
 post_id text not null references public.posts(id) on delete cascade,
 reader bytea not null,
 primary key (post_id,reader)
);
create table journal_private.comments (
 id uuid primary key default gen_random_uuid(),
 post_id text not null references public.posts(id) on delete cascade,
 reader bytea not null,
 nickname text not null check(char_length(nickname) between 1 and 24),
 body text not null check(char_length(btrim(body)) between 1 and 1000),
 created_at timestamptz not null default now()
);
create index comments_post_time on journal_private.comments(post_id,created_at desc,id);
create index comments_reader_time on journal_private.comments(reader,created_at desc);
create index comments_time on journal_private.comments(created_at desc);
alter table journal_private.likes enable row level security;
alter table journal_private.comments enable row level security;
revoke all on journal_private.likes,journal_private.comments from public,anon,authenticated;

-- Visitor tokens are 32 random bytes encoded as hex. Anonymous users only receive aggregates and their own flags.
-- Leave pre-existing likes undated. Only future likes get a timestamp.
alter table journal_private.likes add column created_at timestamptz;
alter table journal_private.likes alter column created_at set default now();
alter table journal_private.likes add column id uuid not null default gen_random_uuid();
create index likes_feed on journal_private.likes (created_at desc nulls last,id desc);
create index comments_feed on journal_private.comments (created_at desc,id desc);

-- Existing interactions are history. Only new reader activity is unread.
alter table journal_private.likes add column seen boolean not null default true;
alter table journal_private.likes alter column seen set default false;
alter table journal_private.comments
  add column seen boolean not null default true,
  add column by_author boolean not null default false,
  add column parent_id uuid references journal_private.comments(id) on delete set null,
  add column thread_id uuid;
alter table journal_private.comments alter column seen set default false;
create index likes_unread on journal_private.likes(id) where not seen;
create index comments_unread on journal_private.comments(id) where not seen;
create index comments_parent on journal_private.comments(parent_id);
create index comments_thread on journal_private.comments(post_id,(coalesce(thread_id,id)),created_at);

-- Reader accounts are isolated from the Supabase Auth owner and cannot publish.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create table journal_private.readers (
  id uuid primary key default gen_random_uuid(),
  nickname text not null,
  email text not null,
  password_hash text not null,
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create unique index readers_email on journal_private.readers(email) where status <> 'rejected';
create unique index readers_name on journal_private.readers(lower(nickname)) where status <> 'rejected';
create index reader_requests on journal_private.readers(status,created_at desc,id desc);
create index reader_login on journal_private.readers(email,created_at desc);
create table journal_private.reader_sessions (
  digest bytea primary key,
  reader_id uuid not null references journal_private.readers on delete cascade,
  expires_at timestamptz not null default (now()+interval '12 hours')
);
create index reader_sessions_reader on journal_private.reader_sessions(reader_id);
create index reader_expiry on journal_private.reader_sessions(expires_at);
create table journal_private.reader_attempts (
  bucket bytea primary key,
  attempts integer not null default 1,
  until_at timestamptz not null
);
alter table journal_private.readers enable row level security;
alter table journal_private.reader_sessions enable row level security;
alter table journal_private.reader_attempts enable row level security;
revoke all on journal_private.readers,journal_private.reader_sessions,journal_private.reader_attempts from public,anon,authenticated;

-- Only called from the private login function. Keep failed attempts committed.
create function journal_private.throttled(label text, max_count int, duration interval)
returns boolean language sql set search_path='' as $$
  insert into journal_private.reader_attempts as a(bucket,until_at)
  values(sha256(convert_to(label,'UTF8')),now()+duration)
  on conflict(bucket) do update set
    attempts=case when a.until_at<=now() then 1 else a.attempts+1 end,
    until_at=case when a.until_at<=now() then excluded.until_at else a.until_at end
  returning attempts>max_count
$$;
revoke all on function journal_private.throttled from public,anon,authenticated;

-- Public profiles use stable author IDs. The owner has a fixed "owner" route.
alter table journal_private.owner add column bio text not null default '' check(length(bio)<=500);
alter table journal_private.readers
  add column bio text not null default '' check(length(bio)<=500),
  add column renamed_on date,
  add column password_on date;
create index readers_login_name on journal_private.readers(nickname,created_at desc);

alter table public.posts
  add column author_id uuid references journal_private.readers(id),
  add column visibility text not null default 'public' check(visibility in ('public','members','owner','self'));
alter table public.posts add constraint self_requires_author check (visibility<>'self' or author_id is not null);
create index posts_by_author on public.posts(author_id,date desc,id);
grant insert(visibility),update(visibility) on public.posts to authenticated;
alter policy read_posts on public.posts using (visibility='public');
create policy owner_read_posts on public.posts for select to authenticated using ((select journal_private.is_author()));

-- Only the server-side login handler may look up the single owner's Auth address.
create function journal_private.owner_login_email() returns text
language plpgsql security definer set search_path='' as $$
begin
  if journal_private.throttled('owner-login',12,interval '5 minutes') then return null; end if;
  return (select u.email from auth.users u join journal_private.owner o on o.user_id=u.id);
end $$;
create function public.owner_login_email() returns text
language sql security invoker set search_path='' as $$select journal_private.owner_login_email()$$;
revoke all on function journal_private.owner_login_email,public.owner_login_email from public,anon,authenticated;
grant usage on schema journal_private to service_role;
grant execute on function journal_private.owner_login_email,public.owner_login_email to service_role;

create or replace function journal_private.reader_access(operation text, nick text, mail text, passphrase text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  account journal_private.readers%rowtype;
  secret text;
  hashed text;
  addr text := coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'cf-connecting-ip','shared');
begin
  nick:=btrim(nick);
  mail:=lower(btrim(mail));
  if operation is null or operation not in ('register','login')
    or nick is null or length(nick) not between 1 and 24 or nick ~ '[[:cntrl:]]' or nick in ('站长','作者','匿名读者')
    or nick !~ '[^[:space:]　]'
    or (operation='register' and (mail is null or length(mail)>254 or mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
    or passphrase is null or length(passphrase)<8 or octet_length(passphrase)>72 then
    return '{"status":"invalid"}';
  end if;
  if journal_private.throttled(operation,case when operation='register' then 20 else 120 end,interval '1 minute')
    or journal_private.throttled(operation||':ip:'||addr,case when operation='register' then 5 else 30 end,interval '5 minutes')
    or journal_private.throttled(operation||':'||case when operation='register' then mail else lower(nick) end,8,interval '5 minutes') then
    return '{"status":"limited"}';
  end if;
  delete from journal_private.reader_attempts where until_at<now();
  delete from journal_private.reader_sessions where expires_at<now();
  if operation='register' then
    hashed:=extensions.crypt(passphrase,extensions.gen_salt('bf',11));
    insert into journal_private.readers(nickname,email,password_hash) values(nick,mail,hashed)
      on conflict do nothing;
    if not found then return '{"status":"duplicate"}'; end if;
    return '{"status":"pending"}';
  end if;
  select * into account from journal_private.readers where nickname=nick
    order by (status<>'rejected') desc,created_at desc,id desc limit 1 for update;
  hashed:=extensions.crypt(passphrase,coalesce(account.password_hash,extensions.gen_salt('bf',11)));
  if account.id is null or hashed is distinct from account.password_hash or account.nickname<>nick then
    return '{"status":"invalid"}';
  end if;
  if account.status<>'approved' then return jsonb_build_object('status',account.status); end if;
  secret:='member.'||encode(extensions.gen_random_bytes(32),'hex');
  insert into journal_private.reader_sessions(digest,reader_id)
    values(sha256(convert_to(secret,'UTF8')),account.id);
  return jsonb_build_object('status','approved','nickname',account.nickname,'id',account.id,'token',secret);
end $$;
create function public.reader_access(operation text,nick text,mail text,passphrase text)
returns jsonb language sql security invoker set search_path='' as $$
  select journal_private.reader_access(operation,nick,mail,passphrase)
$$;
create function journal_private.reader_logout(token text)
returns void language sql security definer set search_path='' as $$
  delete from journal_private.reader_sessions where digest=sha256(convert_to(token,'UTF8'))
$$;
create function public.reader_logout(token text) returns void language sql security invoker set search_path='' as $$
  select journal_private.reader_logout(token)
$$;
revoke all on function journal_private.reader_access,public.reader_access,journal_private.reader_logout,public.reader_logout from public,anon,authenticated;
grant execute on function journal_private.reader_access,public.reader_access,journal_private.reader_logout,public.reader_logout to anon;

create function journal_private.review_readers(queue text, request_id uuid, decision text, skip_rows int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  entries jsonb;
begin
  if not journal_private.is_author() then raise insufficient_privilege using message='author required'; end if;
  if queue is null or queue not in ('pending','history') then raise exception 'invalid queue'; end if;
  if request_id is not null then
    if decision is null or decision not in ('approved','rejected') then raise exception 'invalid decision'; end if;
    update journal_private.readers set status=decision,reviewed_at=now() where id=request_id and status='pending';
    if not found then raise exception 'already reviewed'; end if;
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by coalesce(t.reviewed_at,t.created_at) desc,t.id desc),'[]'::jsonb)
  into entries from (
    select id,nickname,email,status,created_at,reviewed_at from journal_private.readers
    where (status='pending')=(queue='pending')
    order by coalesce(reviewed_at,created_at) desc,id desc limit 21 offset greatest(0,skip_rows)
  ) t;
  return entries;
end $$;
create function public.review_readers(queue text,request_id uuid default null,decision text default null,skip_rows int default 0)
returns jsonb language sql security invoker set search_path='' as $$
  select journal_private.review_readers(queue,request_id,decision,skip_rows)
$$;
revoke all on function journal_private.review_readers,public.review_readers from public,anon,authenticated;
grant execute on function journal_private.review_readers,public.review_readers to authenticated;

alter table journal_private.likes
  add column by_author boolean not null default false,
  add column nickname text;
alter table journal_private.comments add column member boolean not null default false;

-- Reader sessions use opaque tokens, not Supabase Auth JWTs.
create function journal_private.reader_can_see(scope text,author uuid,viewer uuid) returns boolean
language sql immutable security invoker set search_path='' as $$
  select scope='public' or (viewer is not null and (scope='members' or (scope='self' and author=viewer)))
$$;
revoke all on function journal_private.reader_can_see from public,anon,authenticated;

create or replace function journal_private.member_posts(token text,skip_rows int) returns setof public.posts
language plpgsql stable security definer set search_path='' as $$
declare
  viewer uuid;
begin
  select r.id into viewer from journal_private.reader_sessions s join journal_private.readers r on r.id=s.reader_id
    where s.digest=sha256(convert_to(token,'UTF8')) and s.expires_at>now() and r.status='approved';
  if not found then raise exception 'reader expired'; end if;
  return query select * from public.posts where journal_private.reader_can_see(visibility,author_id,viewer)
    order by date desc,id limit 100 offset greatest(0,skip_rows);
end $$;
create function public.member_posts(token text,skip_rows int default 0) returns setof public.posts
language sql stable security invoker set search_path='' as $$ select * from journal_private.member_posts(token,skip_rows) $$;
revoke all on function journal_private.member_posts,public.member_posts from public,anon,authenticated;
grant execute on function journal_private.member_posts,public.member_posts to anon;

create or replace function journal_private.react(action text, token text, article text, nick text, message text, target uuid, skip_rows int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  who bytea;
  member_id uuid;
  display_name text;
  thread uuid;
  admin boolean := false;
  counts jsonb;
  entries jsonb;
begin
  if auth.uid() is not null then
    admin := journal_private.is_author();
    if not admin then raise insufficient_privilege using message='author required'; end if;
    who := sha256(convert_to('author:'||auth.uid()::text,'UTF8'));
    display_name := '站长';
  elsif token ~ '^member[.][0-9a-f]{64}$' then
    select r.id,r.nickname into member_id,display_name from journal_private.reader_sessions s
      join journal_private.readers r on r.id=s.reader_id
      where s.digest=sha256(convert_to(token,'UTF8')) and s.expires_at>now() and r.status='approved';
    if not found then raise exception 'reader expired'; end if;
    who := sha256(convert_to('member:'||member_id::text,'UTF8'));
  elsif token ~ '^[0-9a-f]{64}$' then
    who := sha256(convert_to(token,'UTF8'));
  else raise exception 'invalid reader';
  end if;
  if action is null or action not in ('stats','read','like','unlike','comment','reply','remove') then raise exception 'invalid action'; end if;
  if action <> 'stats' and not exists(select 1 from public.posts where id=article
    and (admin or journal_private.reader_can_see(visibility,author_id,member_id)))
    then raise exception 'missing article'; end if;
  if action='like' then
    insert into journal_private.likes(post_id,reader,seen,by_author,nickname) values(article,who,admin,admin,display_name) on conflict do nothing;
  elsif action='unlike' then
    delete from journal_private.likes where post_id=article and reader=who;
  elsif action in ('comment','reply') then
    perform pg_advisory_xact_lock(63219,9);
    if not admin and (exists(select 1 from journal_private.comments where reader=who and created_at>now()-interval '12 seconds')
      or (select count(*) from journal_private.comments where created_at>now()-interval '1 minute') >= 40)
      then raise exception 'comment rate limit'; end if;
    if action='reply' then
      select coalesce(c.thread_id,c.id) into thread from journal_private.comments c
        where c.id=target and c.post_id=article for key share;
      if not found then raise exception 'comment unavailable'; end if;
    end if;
    if display_name is null and btrim(nick) in ('站长','作者') then raise exception 'reserved nickname'; end if;
    insert into journal_private.comments(post_id,reader,nickname,body,parent_id,thread_id,by_author,seen,member)
      values(article,who,coalesce(display_name,nullif(btrim(nick),''),'匿名读者'),
        btrim(message),case when action='reply' then target end,thread,admin,admin,member_id is not null);
  elsif action='remove' then
    delete from journal_private.comments where id=target and post_id=article and (admin or reader=who);
    if not found then raise exception 'comment unavailable'; end if;
  end if;
  select coalesce(jsonb_object_agg(p.id,jsonb_build_object(
    'likes',(select count(*) from journal_private.likes l where l.post_id=p.id),
    'liked',exists(select 1 from journal_private.likes l where l.post_id=p.id and l.reader=who),
    'count',(select count(*) from journal_private.comments c where c.post_id=p.id)
  )), '{}'::jsonb) into counts from public.posts p where (action='stats' or p.id=article)
    and (admin or journal_private.reader_can_see(p.visibility,p.author_id,member_id));
  if action in ('read','comment','reply','remove') then
    -- A page contains complete conversations. Latest activity brings a thread to the top.
    with threads as (
      select coalesce(thread_id,id) as root, max(created_at) as recent
      from journal_private.comments where post_id=article
      group by 1 order by recent desc,root desc
      limit 50 offset greatest(0,least(skip_rows,1000000))
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',c.id,'nickname',c.nickname,'body',c.body,'created_at',c.created_at,
      'removable',admin or c.reader=who,'by_author',c.by_author,'member',c.member,
      'thread_id',c.thread_id,'parent_id',c.parent_id,'reply_to',parent.nickname
    ) order by t.recent desc,t.root desc,c.thread_id is not null,c.created_at,c.id),'[]'::jsonb)
    into entries
    from threads t join journal_private.comments c on coalesce(c.thread_id,c.id)=t.root and c.post_id=article
    left join journal_private.comments parent on parent.id=c.parent_id and parent.post_id=c.post_id;
  end if;
  return jsonb_build_object('stats',counts,'comments',entries);
end $$;
revoke all on function journal_private.react from public,anon,authenticated;
grant execute on function journal_private.react to anon,authenticated;
create function public.react(action text,token text,article text default null,nick text default null,
  message text default null,target uuid default null,skip_rows int default 0)
returns jsonb language sql security invoker set search_path = '' as $$
 select journal_private.react(action,token,article,nick,message,target,skip_rows)
$$;
revoke all on function public.react from public,anon,authenticated;
grant execute on function public.react to anon,authenticated;

create function journal_private.author_messages(kind text, before_time timestamptz, before_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  entries jsonb;
begin
  if not journal_private.is_author() then
    raise insufficient_privilege using message='author required';
  end if;
  if kind='likes' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc nulls last,t.id desc),'[]'::jsonb)
    into entries from (
      select l.id,l.by_author,l.nickname,not l.seen as unread,l.created_at,l.post_id,p.title,p.cover
      from journal_private.likes l join public.posts p on p.id=l.post_id
      where before_id is null or
        (coalesce(l.created_at,'-infinity'::timestamptz),l.id)
        < (coalesce(before_time,'-infinity'::timestamptz),before_id)
      order by l.created_at desc nulls last,l.id desc limit 21
    ) t;
  elsif kind='comments' then
    select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc,t.id desc),'[]'::jsonb)
    into entries from (
      select c.id,c.by_author,c.member,not c.seen as unread,c.created_at,c.post_id,p.title,p.cover,c.nickname,c.body,
        c.thread_id,parent.nickname as reply_to,
        exists(select 1 from journal_private.comments r where r.parent_id=c.id and r.by_author) as replied
      from journal_private.comments c join public.posts p on p.id=c.post_id
      left join journal_private.comments parent on parent.id=c.parent_id
      where (before_id is null or (c.created_at,c.id)<(before_time,before_id))
      order by c.created_at desc,c.id desc limit 21
    ) t;
  else raise exception 'unknown feed';
  end if;
  return jsonb_build_object('entries',entries,
    'likes',(select count(*) from journal_private.likes),
    'comments',(select count(*) from journal_private.comments));
end $$;
revoke all on function journal_private.author_messages from public,anon;
grant execute on function journal_private.author_messages to authenticated;

create function public.author_messages(kind text,before_time timestamptz default null,before_id uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select journal_private.author_messages(kind,before_time,before_id)
$$;
revoke all on function public.author_messages from public,anon;
grant execute on function public.author_messages to authenticated;

-- Check every revision in one transaction. An exception rolls back the entire selection.
create function public.manage_posts(items jsonb,operation text,new_category text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  changed jsonb;
begin
  if not journal_private.is_author() then
    raise insufficient_privilege using message='author required';
  end if;
  if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 500 then
    raise exception 'invalid selection';
  end if;
  if operation='category' then
    with result as (
      update public.posts p set category=new_category,revision=gen_random_uuid()
      from jsonb_to_recordset(items) as x(id text, revision uuid)
      where p.id=x.id and p.revision=x.revision
      returning p.id,p.revision,p.category
    ) select jsonb_agg(to_jsonb(r)) into changed from result r;
  elsif operation='delete' then
    with result as (
      delete from public.posts p using jsonb_to_recordset(items) as x(id text,revision uuid)
      where p.id=x.id and p.revision=x.revision returning p.id
    ) select jsonb_agg(to_jsonb(r)) into changed from result r;
  else raise exception 'unknown operation';
  end if;
  if coalesce(jsonb_array_length(changed),0)<>jsonb_array_length(items) then
    raise exception 'selection changed';
  end if;
  return changed;
end $$;
revoke all on function public.manage_posts from public,anon;
grant execute on function public.manage_posts to authenticated;
-- This site has one owner. Store read state on the interaction itself.
-- Approved submissions copy only public fields into posts. Store each
-- submission as a separate version so replacing a draft cannot reset quota.
alter table public.posts add column author_name text not null default '站长';
create table journal_private.submissions (
  id uuid primary key default gen_random_uuid(),
  post_id text not null,
  reader_id uuid not null references journal_private.readers(id),
  nickname text not null,
  title text not null check(length(title) between 1 and 60),
  body text not null check(length(body) between 1 and 500),
  category text not null check(category in ('随笔','思考','阅读','旅行')),
  cover text not null check(cover in ('mountain','train','dusk','desk','lake','path','type')),
  contact text not null check(length(contact) between 3 and 254),
  note text not null check(length(note)<=300),
  status text not null default 'pending' check(status in ('pending','approved','rejected','replaced')),
  latest boolean not null default true,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table journal_private.submissions enable row level security;
revoke all on journal_private.submissions from public,anon,authenticated;
create unique index latest_submission on journal_private.submissions(post_id) where latest;
create index reader_submissions_time on journal_private.submissions(reader_id,created_at desc,id desc);
create index submissions_queue on journal_private.submissions(created_at desc,id desc) where status='pending';
create index submissions_history on journal_private.submissions(reviewed_at desc,id desc) where reviewed_at is not null;

-- Deleted manuscripts still count toward today's limit, without retaining their content.
alter table journal_private.readers add column deleted_on date, add column deleted_count int not null default 0;
alter table journal_private.submissions add column visibility text not null default 'public'
  check (visibility in ('public','members','self'));

create function journal_private.delete_submission(token text,version_id uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
  viewer uuid;
  article text;
  day_cn date:=(now() at time zone 'Asia/Shanghai')::date;
  used int;
begin
  select r.id into viewer from journal_private.readers r join journal_private.reader_sessions s on s.reader_id=r.id
    where s.digest=sha256(convert_to(token,'UTF8')) and s.expires_at>now() and r.status='approved'
    for update of r;
  if not found then raise exception 'reader expired'; end if;
  select post_id into article from journal_private.submissions
    where id=version_id and reader_id=viewer and latest for update;
  if not found then raise exception 'submission changed'; end if;
  with removed as (
    delete from journal_private.submissions where post_id=article and reader_id=viewer returning created_at
  ) select count(*) into used from removed where (created_at at time zone 'Asia/Shanghai')::date=day_cn;
  update journal_private.readers set deleted_on=day_cn,
    deleted_count=used+case when deleted_on=day_cn then deleted_count else 0 end where id=viewer;
  delete from public.posts where id=article and author_id=viewer;
  return article;
end $$;
create function public.delete_submission(token text,version_id uuid)
returns text language sql security invoker set search_path='' as $$
  select journal_private.delete_submission(token,version_id)
$$;
revoke all on function journal_private.delete_submission,public.delete_submission from public,anon,authenticated;
grant execute on function journal_private.delete_submission,public.delete_submission to anon;

create or replace function journal_private.my_submissions(token text, draft jsonb, version_id uuid, skip_rows int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  account journal_private.readers%rowtype;
  previous journal_private.submissions%rowtype;
  daily int;
  entries jsonb;
  headline text;
  content text;
  address text;
  memo text;
  audience text;
  start_day timestamptz := date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai';
begin
  -- Serialize submissions for one account, including different browser sessions.
  select r.* into account from journal_private.reader_sessions s
    join journal_private.readers r on r.id=s.reader_id
    where s.digest=sha256(convert_to(token,'UTF8')) and s.expires_at>now() and r.status='approved'
    for update of r;
  if not found then raise exception 'reader expired'; end if;
  select count(*) into daily from journal_private.submissions
    where reader_id=account.id and created_at>=start_day;
  if account.deleted_on=(now() at time zone 'Asia/Shanghai')::date then daily:=daily+account.deleted_count; end if;
  if draft is not null then
    if daily>=3 then raise exception 'submission limit'; end if;
    headline:=btrim(draft->>'title');
    content:=btrim(replace(draft->>'body',E'\r\n',E'\n'));
    address:=btrim(draft->>'contact');
    memo:=btrim(coalesce(draft->>'note',''));
    if headline is null or headline !~ '[^[:space:]]' or length(headline)>60 or content is null
      or content !~ '[^[:space:]]' or length(content)>500 or length(memo)>300 then
      raise exception 'invalid manuscript';
    end if;
    if address is null or length(address)>254 or not (
      address ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or
      (address ~ '^[+]?[0-9() -]+$' and length(regexp_replace(address,'[^0-9]','','g')) between 7 and 15)
    ) then raise exception 'invalid contact'; end if;
    if version_id is not null then
      select * into previous from journal_private.submissions
        where id=version_id and reader_id=account.id and latest for update;
      if not found then raise exception 'submission changed'; end if;
      update journal_private.submissions set latest=false,
        status=case when status='pending' then 'replaced' else status end where id=version_id;
    end if;
    audience:=coalesce(draft->>'visibility',previous.visibility,'public');
    if audience not in ('public','members','self') then raise exception 'invalid visibility'; end if;
    insert into journal_private.submissions(post_id,reader_id,nickname,title,body,category,cover,contact,note,visibility)
      values(coalesce(previous.post_id,gen_random_uuid()::text),account.id,account.nickname,headline,content,
        draft->>'category',draft->>'cover',address,memo,audience);
    daily:=daily+1;
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc,t.id desc),'[]'::jsonb) into entries from (
    select s.id,s.title,s.body,s.category,s.cover,s.contact,s.note,s.status,s.visibility,s.created_at,s.reviewed_at,
      p.id as published,p.visibility as published_visibility
      from journal_private.submissions s left join public.posts p on p.id=s.post_id
      where s.reader_id=account.id and s.latest and (draft is not null or version_id is null or s.id=version_id)
      order by s.created_at desc,s.id desc limit 21 offset greatest(0,skip_rows)
  ) t;
  return jsonb_build_object('entries',entries,'used',daily);
end $$;
create function public.my_submissions(token text,draft jsonb default null,version_id uuid default null,skip_rows int default 0)
returns jsonb language sql security invoker set search_path='' as $$
  select journal_private.my_submissions(token,draft,version_id,skip_rows)
$$;
revoke all on function journal_private.my_submissions,public.my_submissions from public,anon,authenticated;
grant execute on function journal_private.my_submissions,public.my_submissions to anon;

create or replace function journal_private.review_submissions(history boolean, version_id uuid, decision text, skip_rows int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item journal_private.submissions%rowtype;
  entries jsonb;
  published public.posts%rowtype;
begin
  if not journal_private.is_author() then raise insufficient_privilege using message='author required'; end if;
  if version_id is not null then
    if decision is null or decision not in ('approved','rejected') then raise exception 'invalid decision'; end if;
    update journal_private.submissions set status=decision,reviewed_at=now()
      where id=version_id and status='pending' and latest returning * into item;
    if not found then raise exception 'submission changed'; end if;
    if decision='approved' then
      insert into public.posts(id,title,category,date,summary,body,cover,author_name,author_id,visibility)
      values(item.post_id,item.title,item.category,(now() at time zone 'Asia/Shanghai')::date,
        left(regexp_replace(item.body,'[[:space:]]+',' ','g'),70),item.body,item.cover,item.nickname,item.reader_id,item.visibility)
      on conflict(id) do update set title=excluded.title,category=excluded.category,date=excluded.date,
        summary=excluded.summary,body=excluded.body,cover=excluded.cover,visibility=excluded.visibility,revision=gen_random_uuid()
        where posts.author_id=excluded.author_id
      returning * into published;
      if not found then raise exception 'submission changed'; end if;
    end if;
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by coalesce(t.reviewed_at,t.created_at) desc,t.id desc),'[]'::jsonb)
    into entries from (
      select s.id,s.nickname,s.title,s.category,s.body,s.cover,s.status,s.visibility,s.created_at,s.reviewed_at,
        case when not history then s.contact end as contact,case when not history then s.note end as note,
        p.id as published
      from journal_private.submissions s left join public.posts p on p.id=s.post_id
      where (not history and s.status='pending') or (history and s.reviewed_at is not null)
      order by coalesce(s.reviewed_at,s.created_at) desc,s.id desc limit 21 offset greatest(0,skip_rows)
    ) t;
  return jsonb_build_object('entries',entries,'post',case when published.id is not null then to_jsonb(published) end);
end $$;
create function public.review_submissions(history boolean default false,version_id uuid default null,decision text default null,skip_rows int default 0)
returns jsonb language sql security invoker set search_path='' as $$
  select journal_private.review_submissions(history,version_id,decision,skip_rows)
$$;
revoke all on function journal_private.review_submissions,public.review_submissions from public,anon,authenticated;
grant execute on function journal_private.review_submissions,public.review_submissions to authenticated;

-- Public profile lookups never expose contact or login data.
create function journal_private.profile_info(profile_key text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id','owner','nickname','站长','bio',bio)
    from journal_private.owner where profile_key='owner'
  union all
  select jsonb_build_object('id',id,'nickname',nickname,'bio',bio)
    from journal_private.readers where status='approved' and id::text=profile_key
$$;
create function public.profile_info(profile_key text) returns jsonb
language sql stable security invoker set search_path='' as $$select journal_private.profile_info(profile_key)$$;
revoke all on function journal_private.profile_info,public.profile_info from public,anon,authenticated;
grant execute on function journal_private.profile_info,public.profile_info to anon,authenticated;

create function journal_private.update_profile(token text,operation text,new_value text,old_password text)
returns text language plpgsql security definer set search_path='' as $$
declare
  account journal_private.readers%rowtype;
  day_cn date:=(now() at time zone 'Asia/Shanghai')::date;
  session_key bytea:=sha256(convert_to(token,'UTF8'));
begin
  if new_value is null or operation is null or operation not in ('bio','nickname','password') then return 'invalid'; end if;
  if operation='bio' and length(new_value)>500 then return 'invalid'; end if;
  if auth.uid() is not null then
    if not journal_private.is_author() or operation<>'bio' then raise insufficient_privilege using message='author required'; end if;
    update journal_private.owner set bio=btrim(new_value);
    return 'saved';
  end if;
  -- Serialize daily limits across devices and recheck the session after locking.
  select r.* into account from journal_private.readers r join journal_private.reader_sessions s on s.reader_id=r.id
    where s.digest=session_key and s.expires_at>now() and r.status='approved' for update of r;
  if not found or not exists(select from journal_private.reader_sessions where digest=session_key and expires_at>now())
    then raise exception 'reader expired'; end if;
  if operation='bio' then
    update journal_private.readers set bio=btrim(new_value) where id=account.id;
  elsif operation='nickname' then
    if account.renamed_on=day_cn then return 'daily'; end if;
    new_value:=btrim(new_value);
    if length(new_value) not between 1 and 24 or new_value ~ '[[:cntrl:]]' or new_value !~ '[^[:space:]　]'
      or new_value in ('站长','作者','匿名读者') then return 'invalid'; end if;
    if new_value=account.nickname then return 'unchanged'; end if;
    begin
      update journal_private.readers set nickname=new_value,renamed_on=day_cn where id=account.id;
    exception when unique_violation then return 'duplicate';
    end;
    update journal_private.submissions set nickname=new_value where reader_id=account.id;
    update public.posts set author_name=new_value where author_id=account.id;
  else
    if account.password_on=day_cn then return 'daily'; end if;
    if length(new_value)<8 or octet_length(new_value)>72 or old_password is null or octet_length(old_password)>72 then return 'invalid'; end if;
    if journal_private.throttled('password:'||account.id::text,8,interval '5 minutes') then return 'limited'; end if;
    if extensions.crypt(old_password,account.password_hash) is distinct from account.password_hash then return 'wrong'; end if;
    if new_value=old_password then return 'unchanged'; end if;
    update journal_private.readers set password_hash=extensions.crypt(new_value,extensions.gen_salt('bf',11)),
      password_on=day_cn where id=account.id;
    delete from journal_private.reader_sessions where reader_id=account.id and digest<>session_key;
  end if;
  return 'saved';
end $$;
create function public.update_profile(token text,operation text,new_value text,old_password text default null)
returns text language sql security invoker set search_path='' as $$
  select journal_private.update_profile(token,operation,new_value,old_password)
$$;
revoke all on function journal_private.update_profile,public.update_profile from public,anon,authenticated;
grant execute on function journal_private.update_profile,public.update_profile to anon,authenticated;

-- FAQ. Only the moderation API can return unpublished questions or draft replies.
create table journal_private.faq (
  id uuid primary key default gen_random_uuid(),
  nickname text not null check (length(nickname) between 1 and 24),
  identity_kind text not null check (identity_kind in ('guest','reader','owner')),
  question text not null check (length(question) between 1 and 1000),
  answer text not null default '' check (length(answer)<=3000),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  revision uuid not null default gen_random_uuid(),
  check (status<>'approved' or answer ~ '[^[:space:]　]')
);
create index faq_queue on journal_private.faq(status,created_at desc,id desc);
alter table journal_private.faq enable row level security;
revoke all on journal_private.faq from public,anon,authenticated;

create function journal_private.ask_faq(token text,nick text,question text)
returns void language plpgsql security definer set search_path='' as $$
declare
  kind text;
  who text;
begin
  question:=btrim(question);
  if question is null or length(question)>1000 or question !~ '[^[:space:]　]' then
    raise exception 'invalid question';
  end if;
  if auth.uid() is not null then
    if not journal_private.is_author() then raise insufficient_privilege using message='author required'; end if;
    kind:='owner';
    who:='owner';
    nick:='站长';
  elsif token ~ '^member[.][0-9a-f]{64}$' then
    select r.nickname,r.id::text into nick,who from journal_private.reader_sessions s
      join journal_private.readers r on r.id=s.reader_id
      where s.digest=sha256(convert_to(token,'UTF8')) and s.expires_at>now() and r.status='approved';
    if not found then raise exception 'reader expired'; end if;
    kind:='reader';
  elsif token ~ '^[0-9a-f]{64}$' then
    kind:='guest';
    who:=token;
    nick:=btrim(nick);
    if nick is null or length(nick)>24 or nick !~ '[^[:space:]　]' or nick ~ '[[:cntrl:]]' then
      raise exception 'invalid nickname';
    end if;
    if nick in ('站长','作者') then raise exception 'reserved nickname'; end if;
  else raise exception 'invalid reader';
  end if;
  if journal_private.throttled('faq:'||who,1,interval '12 seconds')
    or journal_private.throttled('faq',40,interval '1 minute') then
    raise exception 'faq rate limit';
  end if;
  insert into journal_private.faq(nickname,identity_kind,question) values(nick,kind,question);
end $$;
create function public.ask_faq(token text,nick text,question text)
returns void language sql security invoker set search_path='' as $$
  select journal_private.ask_faq(token,nick,question)
$$;
revoke all on function journal_private.ask_faq,public.ask_faq from public,anon,authenticated;
grant execute on function journal_private.ask_faq,public.ask_faq to anon,authenticated;

-- A null queue is always the public feed, including for the signed-in author.
create function journal_private.faq_page(queue text,before_time timestamptz,before_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if queue is not null and not journal_private.is_author() then
    raise insufficient_privilege using message='author required';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at desc,item.id desc)
    from (
      select id,nickname,identity_kind,question,answer,created_at,
        case when queue is not null then revision end as revision
      from journal_private.faq
      where status=coalesce(queue,'approved')
        and (before_time is null or (created_at,id)<(before_time,before_id))
      order by created_at desc,id desc limit 21
    ) item),'[]'::jsonb);
end $$;
create function public.faq_page(queue text default null,before_time timestamptz default null,before_id uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select journal_private.faq_page(queue,before_time,before_id)
$$;
revoke all on function journal_private.faq_page,public.faq_page from public,anon,authenticated;
grant execute on function journal_private.faq_page,public.faq_page to anon,authenticated;

create function journal_private.review_faq(question_id uuid,expected_revision uuid,decision text,reply text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  next_revision uuid;
begin
  if not journal_private.is_author() then raise insufficient_privilege using message='author required'; end if;
  reply:=btrim(coalesce(reply,''));
  if decision is null or decision not in ('pending','approved','rejected') then raise exception 'invalid decision'; end if;
  if length(reply)>3000 or (decision='approved' and reply !~ '[^[:space:]　]') then
    raise exception 'invalid faq reply';
  end if;
  update journal_private.faq set status=decision,answer=reply,revision=gen_random_uuid()
    where id=question_id and revision=expected_revision returning revision into next_revision;
  if not found then raise exception 'faq changed'; end if;
  return next_revision;
end $$;
create function public.review_faq(question_id uuid,expected_revision uuid,decision text,reply text)
returns uuid language sql security invoker set search_path='' as $$
  select journal_private.review_faq(question_id,expected_revision,decision,reply)
$$;
revoke all on function journal_private.review_faq,public.review_faq from public,anon,authenticated;
grant execute on function journal_private.review_faq,public.review_faq to authenticated;

create or replace function journal_private.inbox_status(kind text, seen_ids uuid[], mark_all boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not journal_private.is_author() then
    raise insufficient_privilege using message='author required';
  end if;
  if mark_all or (kind='likes' and cardinality(seen_ids)>0) then
    update journal_private.likes set seen=true where not seen and (mark_all or id=any(seen_ids));
  end if;
  if mark_all or (kind='comments' and cardinality(seen_ids)>0) then
    update journal_private.comments set seen=true where not seen and (mark_all or id=any(seen_ids));
  end if;
  return jsonb_build_object('submissions',(select count(*) from journal_private.submissions where status='pending'),
    'faq',(select count(*) from journal_private.faq where status='pending'),
    'pending',(select count(*) from journal_private.readers where status='pending'),
    'likes',(select count(*) from journal_private.likes where not seen),
    'comments',(select count(*) from journal_private.comments where not seen));
end $$;
revoke all on function journal_private.inbox_status from public,anon;
grant execute on function journal_private.inbox_status to authenticated;
create function public.inbox_status(kind text default null,seen_ids uuid[] default '{}',mark_all boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select journal_private.inbox_status(kind,seen_ids,mark_all)
$$;
revoke all on function public.inbox_status from public,anon;
grant execute on function public.inbox_status to authenticated;
notify pgrst,'reload schema';
