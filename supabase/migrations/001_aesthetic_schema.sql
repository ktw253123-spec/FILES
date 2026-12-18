-- 미감 키우기: 커플 A/B 비교 앱 스키마
-- 모든 테이블은 RLS로 직접 접근을 막고, 기기 토큰을 확인하는 RPC로만 읽고 쓴다.

create table public.aesthetic_couples (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  seed integer not null,
  created_at timestamptz not null default now()
);

create table public.aesthetic_members (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.aesthetic_couples(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 20),
  token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create index aesthetic_members_couple_idx on public.aesthetic_members(couple_id);

create table public.aesthetic_questions (
  couple_id uuid not null references public.aesthetic_couples(id) on delete cascade,
  question_no integer not null check (question_no >= 1),
  spec jsonb not null,
  created_at timestamptz not null default now(),
  primary key (couple_id, question_no)
);

create table public.aesthetic_answers (
  couple_id uuid not null,
  question_no integer not null,
  member_id uuid not null references public.aesthetic_members(id) on delete cascade,
  choice text not null check (choice in ('a', 'b')),
  reason text check (reason is null or char_length(reason) <= 100),
  created_at timestamptz not null default now(),
  primary key (couple_id, question_no, member_id),
  foreign key (couple_id, question_no)
    references public.aesthetic_questions(couple_id, question_no) on delete cascade
);

create table public.aesthetic_photos (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.aesthetic_couples(id) on delete cascade,
  member_id uuid references public.aesthetic_members(id) on delete set null,
  path text not null,
  width integer,
  height integer,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index aesthetic_photos_couple_idx on public.aesthetic_photos(couple_id);

alter table public.aesthetic_couples enable row level security;
alter table public.aesthetic_members enable row level security;
alter table public.aesthetic_questions enable row level security;
alter table public.aesthetic_answers enable row level security;
alter table public.aesthetic_photos enable row level security;

revoke all on public.aesthetic_couples, public.aesthetic_members, public.aesthetic_questions,
  public.aesthetic_answers, public.aesthetic_photos from anon, authenticated;

-- 토큰 → 회원
create or replace function public.aesthetic_member_by_token(p_token uuid)
returns public.aesthetic_members
language plpgsql stable security definer set search_path = public as $$
declare m public.aesthetic_members;
begin
  select * into m from public.aesthetic_members where token = p_token;
  if m.id is null then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  return m;
end $$;
revoke all on function public.aesthetic_member_by_token(uuid) from public, anon, authenticated;

create or replace function public.aesthetic_new_code()
returns text language plpgsql volatile set search_path = public as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  c text;
begin
  loop
    c := '';
    for i in 1..6 loop
      c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.aesthetic_couples where code = c);
  end loop;
  return c;
end $$;
revoke all on function public.aesthetic_new_code() from public, anon, authenticated;

create or replace function public.aesthetic_create_couple(p_nickname text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare cp public.aesthetic_couples; m public.aesthetic_members;
begin
  p_nickname := btrim(coalesce(p_nickname, ''));
  if char_length(p_nickname) not between 1 and 20 then
    raise exception 'bad_nickname' using errcode = 'P0001';
  end if;
  insert into public.aesthetic_couples (code, seed)
    values (public.aesthetic_new_code(), floor(random() * 2147483647)::int)
    returning * into cp;
  insert into public.aesthetic_members (couple_id, nickname)
    values (cp.id, p_nickname) returning * into m;
  return jsonb_build_object('token', m.token, 'code', cp.code);
end $$;

create or replace function public.aesthetic_join_couple(p_code text, p_nickname text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare cp public.aesthetic_couples; m public.aesthetic_members; n integer;
begin
  p_nickname := btrim(coalesce(p_nickname, ''));
  if char_length(p_nickname) not between 1 and 20 then
    raise exception 'bad_nickname' using errcode = 'P0001';
  end if;
  select * into cp from public.aesthetic_couples
    where code = upper(btrim(coalesce(p_code, ''))) for update;
  if cp.id is null then
    raise exception 'no_couple' using errcode = 'P0001';
  end if;
  select count(*) into n from public.aesthetic_members where couple_id = cp.id;
  if n >= 2 then
    raise exception 'couple_full' using errcode = 'P0001';
  end if;
  insert into public.aesthetic_members (couple_id, nickname)
    values (cp.id, p_nickname) returning * into m;
  return jsonb_build_object('token', m.token, 'code', cp.code);
end $$;

-- 화면에 필요한 상태 전체. 상대가 먼저 고른 문제는 선택을 숨긴다.
create or replace function public.aesthetic_state(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me public.aesthetic_members; cp public.aesthetic_couples; pt public.aesthetic_members;
begin
  me := public.aesthetic_member_by_token(p_token);
  select * into cp from public.aesthetic_couples where id = me.couple_id;
  select * into pt from public.aesthetic_members
    where couple_id = me.couple_id and id <> me.id limit 1;
  return jsonb_build_object(
    'me', jsonb_build_object('id', me.id, 'nickname', me.nickname),
    'partner', case when pt.id is null then null
                    else jsonb_build_object('id', pt.id, 'nickname', pt.nickname) end,
    'couple', jsonb_build_object('id', cp.id, 'code', cp.code, 'seed', cp.seed),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('no', q.question_no, 'spec', q.spec)
                                            order by q.question_no)
                           from public.aesthetic_questions q where q.couple_id = cp.id), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('no', a.question_no, 'choice', a.choice,
                                                          'reason', a.reason, 'at', a.created_at)
                                       order by a.question_no)
                      from public.aesthetic_answers a where a.member_id = me.id), '[]'::jsonb),
    'theirs', coalesce((select jsonb_agg(
                          case when exists (select 1 from public.aesthetic_answers x
                                            where x.member_id = me.id and x.couple_id = a.couple_id
                                              and x.question_no = a.question_no)
                               then jsonb_build_object('no', a.question_no, 'choice', a.choice,
                                                       'reason', a.reason, 'at', a.created_at)
                               else jsonb_build_object('no', a.question_no) end
                          order by a.question_no)
                        from public.aesthetic_answers a
                        where a.couple_id = cp.id and a.member_id <> me.id), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.path,
                                                            'w', p.width, 'h', p.height,
                                                            'by', p.member_id)
                                         order by p.created_at)
                        from public.aesthetic_photos p
                        where p.couple_id = cp.id and p.active), '[]'::jsonb)
  );
end $$;

-- 문제 번호에 대한 문제 정의를 고정한다. 먼저 도착한 쪽의 정의가 저장되고 둘 다 그것을 쓴다.
create or replace function public.aesthetic_ensure_question(p_token uuid, p_no integer, p_spec jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare me public.aesthetic_members; mx integer; s jsonb;
begin
  me := public.aesthetic_member_by_token(p_token);
  select spec into s from public.aesthetic_questions
    where couple_id = me.couple_id and question_no = p_no;
  if s is not null then return s; end if;
  select coalesce(max(question_no), 0) into mx from public.aesthetic_questions
    where couple_id = me.couple_id;
  if p_no <> mx + 1 then
    raise exception 'bad_question_no' using errcode = 'P0001';
  end if;
  if p_spec is null or pg_column_size(p_spec) > 16000 then
    raise exception 'bad_spec' using errcode = 'P0001';
  end if;
  insert into public.aesthetic_questions (couple_id, question_no, spec)
    values (me.couple_id, p_no, p_spec)
    on conflict (couple_id, question_no) do nothing;
  select spec into s from public.aesthetic_questions
    where couple_id = me.couple_id and question_no = p_no;
  return s;
end $$;

create or replace function public.aesthetic_answer(p_token uuid, p_no integer, p_choice text, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare me public.aesthetic_members;
begin
  me := public.aesthetic_member_by_token(p_token);
  p_reason := nullif(left(btrim(coalesce(p_reason, '')), 100), '');
  insert into public.aesthetic_answers (couple_id, question_no, member_id, choice, reason)
    values (me.couple_id, p_no, me.id, p_choice, p_reason)
    on conflict (couple_id, question_no, member_id) do nothing;
  return public.aesthetic_state(p_token);
end $$;

create or replace function public.aesthetic_add_photo(p_token uuid, p_path text, p_w integer, p_h integer)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare me public.aesthetic_members; n integer;
begin
  me := public.aesthetic_member_by_token(p_token);
  if p_path is null or p_path not like me.couple_id::text || '/%' then
    raise exception 'bad_path' using errcode = 'P0001';
  end if;
  select count(*) into n from public.aesthetic_photos where couple_id = me.couple_id;
  if n >= 300 then
    raise exception 'too_many_photos' using errcode = 'P0001';
  end if;
  insert into public.aesthetic_photos (couple_id, member_id, path, width, height)
    values (me.couple_id, me.id, p_path, p_w, p_h);
  return public.aesthetic_state(p_token);
end $$;

create or replace function public.aesthetic_hide_photo(p_token uuid, p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare me public.aesthetic_members;
begin
  me := public.aesthetic_member_by_token(p_token);
  update public.aesthetic_photos set active = false
    where id = p_id and couple_id = me.couple_id;
  return public.aesthetic_state(p_token);
end $$;

create or replace function public.aesthetic_rename(p_token uuid, p_nickname text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare me public.aesthetic_members;
begin
  me := public.aesthetic_member_by_token(p_token);
  p_nickname := btrim(coalesce(p_nickname, ''));
  if char_length(p_nickname) not between 1 and 20 then
    raise exception 'bad_nickname' using errcode = 'P0001';
  end if;
  update public.aesthetic_members set nickname = p_nickname where id = me.id;
  return public.aesthetic_state(p_token);
end $$;

-- 저장소 업로드 경로의 첫 폴더가 실제 커플 id인지 확인 (커플 id는 회원만 안다)
create or replace function public.aesthetic_folder_ok(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.aesthetic_couples
    where id::text = split_part(p_name, '/', 1)
  ) and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|webp)$';
$$;

revoke all on function
  public.aesthetic_create_couple(text),
  public.aesthetic_join_couple(text, text),
  public.aesthetic_state(uuid),
  public.aesthetic_ensure_question(uuid, integer, jsonb),
  public.aesthetic_answer(uuid, integer, text, text),
  public.aesthetic_add_photo(uuid, text, integer, integer),
  public.aesthetic_hide_photo(uuid, uuid),
  public.aesthetic_rename(uuid, text),
  public.aesthetic_folder_ok(text)
from public;

grant execute on function
  public.aesthetic_create_couple(text),
  public.aesthetic_join_couple(text, text),
  public.aesthetic_state(uuid),
  public.aesthetic_ensure_question(uuid, integer, jsonb),
  public.aesthetic_answer(uuid, integer, text, text),
  public.aesthetic_add_photo(uuid, text, integer, integer),
  public.aesthetic_hide_photo(uuid, uuid),
  public.aesthetic_rename(uuid, text),
  public.aesthetic_folder_ok(text)
to anon, authenticated;

-- 사진 버킷: 공개 읽기(추측 불가능한 경로), 업로드는 실제 커플 폴더에만, 3MB 이하 jpg/webp
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('aesthetic-photos', 'aesthetic-photos', true, 3145728, array['image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "aesthetic photos upload"
  on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'aesthetic-photos' and public.aesthetic_folder_ok(name));
