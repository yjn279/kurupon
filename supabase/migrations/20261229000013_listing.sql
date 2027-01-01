-- 機械の一覧は1ページずつ返し、1台の中身は機械ごとに返す。
-- list_machines は一覧の24台、get_machine は1台の全部、my_machines は手元に関わる機械の全部

create index on public.sets (created_at desc, id) where status = 'live';
create index on public.sets (creator_id);
create index on public.set_labels (label_id);

create function public.holds_capsule(viewer uuid, set_id uuid) returns boolean
language sql stable
return exists (
  select from public.capsules c join public.items i on i.id = c.item_id
  where i.set_id = holds_capsule.set_id and c.owner_id = viewer
);

-- theme、note、残りの回数は、作った本人にだけ返す
create function public.machine_json(set_id uuid, viewer uuid) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'id', s.id,
    'name', s.name,
    'color', s.color,
    'capsuleColor', s.capsule_color,
    'shape', s.shape,
    'theme', case when s.creator_id = viewer then s.theme end,
    'official', s.creator_id is null,
    'mine', s.creator_id is not distinct from viewer,
    'status', s.status,
    'note', case when s.creator_id = viewer then s.note end,
    'makesLeft', case when s.creator_id = viewer then public.makes_left(s.id) end,
    'items', (
      select coalesce(jsonb_agg(public.item_json(i.id, viewer) order by i.secret, i.position), '[]')
      from public.items i where i.set_id = s.id
    )
  )
  from public.sets s
  where s.id = machine_json.set_id
$$;

-- 一覧に並ぶのは、並んでいる機械。ブロックした人の機械は、カプセルを持つ物だけが残り、
-- ラベルの絞り込みと台数には出ない。label は大分類か小分類の番号、after は前の返事の next。
-- 最初の返事には、台数と、機械が1台以上あるラベルも入れる
drop function public.list_machines();
create function public.list_machines(label int default null, after jsonb default null) returns jsonb
language sql stable security definer set search_path = ''
as $$
  -- ブロックの確かめは、行ごとに関数を呼ばず、まとめて突き合わせる
  with hidden as (select b.creator_id from public.blocks b where b.user_id = auth.uid()),
  found as (
    select s.id, s.name, s.color, s.capsule_color, s.shape, s.created_at
    from public.sets s
    where s.status = 'live'
      and (
        not exists (select from hidden h where h.creator_id = s.creator_id)
        or (list_machines.label is null and public.holds_capsule(auth.uid(), s.id))
      )
      and (list_machines.label is null or exists (
        select from public.set_labels x join public.labels l on l.id = x.label_id
        where x.set_id = s.id and list_machines.label in (l.id, l.parent_id)
      ))
      -- 続きは、作った日時と番号で決める。途中で機械が増えても、重ならない
      and (list_machines.after is null
        or s.created_at < (list_machines.after ->> 'at')::timestamptz
        or (s.created_at = (list_machines.after ->> 'at')::timestamptz
          and s.id > (list_machines.after ->> 'id')::uuid))
    order by s.created_at desc, s.id
    limit 25
  ),
  page as (select * from found order by created_at desc, id limit 24),
  seen as (
    select s.id from public.sets s
    where list_machines.after is null and s.status = 'live'
      and not exists (select from hidden h where h.creator_id = s.creator_id)
  )
  select jsonb_build_object(
    'machines', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'color', p.color,
        'capsuleColor', p.capsule_color,
        'shape', p.shape,
        -- 窓に載せる品
        'sample', (
          select i.recipe from public.items i where i.set_id = p.id order by i.secret, i.position limit 1
        )
      ) order by p.created_at desc, p.id), '[]')
      from page p
    ),
    'next', case when (select count(*) from found) > 24 then (
      select jsonb_build_object('at', p.created_at, 'id', p.id) from page p order by p.created_at, p.id desc limit 1
    ) end
  ) || case when list_machines.after is null then jsonb_build_object(
    'total', (select count(*) from seen),
    'labels', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'parent', c.parent_id, 'name', c.name, 'machines', c.machines
      ) order by c.position, c.id), '[]')
      from (
        select l.id, l.parent_id, l.name, l.position, count(distinct v.id) as machines
        from public.labels l
        join public.labels small on l.id in (small.id, small.parent_id)
        join public.set_labels x on x.label_id = small.id
        join seen v on v.id = x.set_id
        group by l.id
      ) c
    )
  ) else '{}' end
$$;

-- 見えるのは、自分の、並んでいてブロックしていない、カプセルを持つ機械。ほかは null
create function public.get_machine(machine_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.machine_json(s.id, auth.uid())
  from public.sets s
  where s.id = machine_id and (
    s.creator_id = auth.uid()
    or (s.status = 'live' and not exists (
      select from public.blocks b where b.user_id = auth.uid() and b.creator_id = s.creator_id
    ))
    or public.holds_capsule(auth.uid(), s.id)
  )
$$;

-- 自分の機械、カプセルか「ほしい」品がある機械、一覧の新しい24台、いちばん新しい運営の1台。見える決まりは get_machine と同じ
create function public.my_machines() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select s.id from public.sets s where s.creator_id = auth.uid()
    union
    select i.set_id from public.capsules c join public.items i on i.id = c.item_id where c.owner_id = auth.uid()
    union
    select i.set_id from public.wants w join public.items i on i.id = w.item_id where w.user_id = auth.uid()
    union
    (select s.id from public.sets s
      where s.status = 'live' and not exists (
        select from public.blocks b where b.user_id = auth.uid() and b.creator_id = s.creator_id
      )
      order by s.created_at desc, s.id limit 24)
    union
    (select s.id from public.sets s
      where s.status = 'live' and s.creator_id is null
      order by s.created_at desc, s.id limit 1)
  )
  select coalesce(jsonb_agg(m.json order by s.created_at desc, s.id), '[]')
  from mine
  join public.sets s on s.id = mine.id
  cross join lateral (select public.get_machine(s.id) as json) m
  where m.json is not null
$$;

grant execute on function
  public.list_machines(int, jsonb),
  public.get_machine(uuid),
  public.my_machines()
to authenticated;
