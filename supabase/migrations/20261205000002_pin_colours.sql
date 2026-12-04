-- Pin colours: the map shows a place in purple while anything is flagged on it.

-- Same as before, plus 'flagged': an open flag (or one waiting for the admin), a pending "not halal any more"
-- vote, or more "it closed" than "still open" reports.
create or replace function public._place_json(p public.places, me uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'name', p.name, 'type', p.type, 'lat', p.lat, 'lng', p.lng,
    'address', p.address, 'level', p.level, 'unit', p.unit, 'note', p.note,
    'status', p.status, 'removedReason', p.removed_reason,
    'certified', p.certified, 'certifiedConfirmed', p.certified_confirmed, 'certBody', p.cert_body,
    'muslimOwned', p.muslim_owned, 'muslimConfirmed', p.muslim_confirmed,
    'ownerConfirmed', p.owner_set_at is not null, 'hasOwner', p.owner_id is not null,
    'isOwner', me is not null and p.owner_id = me,
    'votes', coalesce((select jsonb_object_agg(claim, n) from
      (select claim, count(*) as n from badge_votes where place_id = p.id group by claim) v), '{}'::jsonb),
    'myVotes', coalesce((select jsonb_agg(claim) from badge_votes where place_id = p.id and user_id = me), '[]'::jsonb),
    'worth', jsonb_build_object(
      'one', (select count(*) from worth where place_id = p.id and level = 1),
      'two', (select count(*) from worth where place_id = p.id and level = 2)),
    'myWorth', coalesce((select level from worth where place_id = p.id and user_id = me), 0),
    'closedNet', greatest(0, coalesce((select sum(value) from closed_reports where place_id = p.id), 0)),
    'myClosed', coalesce((select value from closed_reports where place_id = p.id and user_id = me), 0),
    'mine', me is not null and p.created_by = me,
    'by', (select name from profiles where id = p.created_by),
    'muis', p.muis_cert is not null,
    'myFavourite', me is not null and exists (select 1 from favourites f where f.place_id = p.id and f.user_id = me),
    'flagged', exists (select 1 from flags f where f.place_id = p.id and f.status in ('open', 'admin'))
      or exists (select 1 from badge_votes b where b.place_id = p.id and b.claim in ('lost_certified', 'lost_muslim_owned', 'not_halal'))
      or coalesce((select sum(value) from closed_reports where place_id = p.id), 0) > 0,
    'posts', (select count(*) from posts po join bloggers b on b.user_id = po.blogger_id
              where po.place_id = p.id and not po.hidden and b.status = 'approved'),
    'createdAt', p.created_at)
$$;
