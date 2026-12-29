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
create function journal_private.react(action text, token text, article text, nick text, message text, target uuid, skip_rows int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  who bytea;
  admin boolean := false;
  counts jsonb;
  entries jsonb;
begin
  if token is null or token !~ '^[0-9a-f]{64}$' then raise exception 'invalid reader'; end if;
  who := sha256(convert_to(token,'UTF8'));
  if auth.uid() is not null then admin := journal_private.is_author(); end if;
  if action is null or action not in ('stats','read','like','unlike','comment','remove') then raise exception 'invalid action'; end if;
  if action <> 'stats' and not exists(select 1 from public.posts where id=article) then raise exception 'missing article'; end if;
  if action='like' then
    insert into journal_private.likes(post_id,reader) values(article,who) on conflict do nothing;
  elsif action='unlike' then
    delete from journal_private.likes where post_id=article and reader=who;
  elsif action='comment' then
    perform pg_advisory_xact_lock(63219,9);
    if exists(select 1 from journal_private.comments where reader=who and created_at>now()-interval '12 seconds')
      or (select count(*) from journal_private.comments where created_at>now()-interval '1 minute') >= 40
      then raise exception 'comment rate limit'; end if;
    insert into journal_private.comments(post_id,reader,nickname,body)
      values(article,who,coalesce(nullif(btrim(nick),''),'匿名读者'),btrim(message));
  elsif action='remove' then
    delete from journal_private.comments where id=target and post_id=article and (admin or reader=who);
    if not found then raise exception 'comment unavailable'; end if;
  end if;
  select coalesce(jsonb_object_agg(p.id,jsonb_build_object(
    'likes',(select count(*) from journal_private.likes l where l.post_id=p.id),
    'liked',exists(select 1 from journal_private.likes l where l.post_id=p.id and l.reader=who),
    'count',(select count(*) from journal_private.comments c where c.post_id=p.id)
  )), '{}'::jsonb) into counts from public.posts p where action='stats' or p.id=article;
  if action in ('read','comment','remove') then
    select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id), '[]'::jsonb) into entries from (
      select id,nickname,body,created_at,(admin or reader=who) as removable
      from journal_private.comments where post_id=article order by created_at desc,id
      limit 50 offset greatest(0,least(skip_rows,1000000))
    ) c;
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
notify pgrst,'reload schema';
