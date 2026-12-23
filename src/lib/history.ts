import { createClient } from '@/lib/supabase/client'

export async function logHistory(
  activityId: string,
  field: string,
  oldValue: string | null = null,
  newValue: string | null = null,
) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return
  const { error } = await (supabase as any).from('activity_history').insert({
    activity_id: activityId,
    user_id: user.id,
    field_changed: field,
    old_value: oldValue,
    new_value: newValue,
  })
  if (error) console.error('activity_history', error.message)
}
