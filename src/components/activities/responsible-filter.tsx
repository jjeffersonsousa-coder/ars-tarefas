'use client'

import { useEffect, useState } from 'react'
import { UserRound } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

interface ResponsibleFilterProps {
  entityId?: string | null
  value: string
  onChange: (value: string) => void
}

export function ResponsibleFilter({ entityId, value, onChange }: ResponsibleFilterProps) {
  const [users, setUsers] = useState<{ id: string; full_name: string }[]>([])

  useEffect(() => {
    if (!entityId) return
    createClient()
      .from('user_profiles')
      .select('id, full_name')
      .eq('entity_id', entityId)
      .order('full_name')
      .then(({ data }) => setUsers((data as { id: string; full_name: string }[]) ?? []))
  }, [entityId])

  if (users.length === 0) return null

  return (
    <div className="flex items-center gap-1.5 bg-white border border-gray-200 rounded-xl px-3 py-1.5">
      <UserRound className="h-3.5 w-3.5 text-sky-600 shrink-0" />
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="border-0 shadow-none h-auto p-0 text-xs font-medium text-gray-600 w-44 focus:ring-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todos os responsáveis</SelectItem>
          {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}
