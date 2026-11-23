import { supabase } from './supabase';

// Shared photo gallery of a club. RLS: club members + admin read/add; owner, club admin or site admin delete.
export const getClubPhotos = (clubId) =>
  supabase
    .from('club_photos')
    .select('id, user_id, photo_url, caption, created_at, profiles:user_id(full_name, photo_url)')
    .eq('club_id', clubId)
    .order('created_at', { ascending: false })
    .limit(200);

export const addClubPhoto = (clubId, userId, { photo_url, caption = null }) =>
  supabase.from('club_photos').insert({ club_id: clubId, user_id: userId, photo_url, caption: caption || null });

export const deleteClubPhoto = (id) =>
  supabase.from('club_photos').delete().eq('id', id);
