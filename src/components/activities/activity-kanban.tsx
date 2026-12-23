'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Activity, ActivityStatus, Department, Priority, PRIORITY_LABELS, STATUS_LABELS } from '@/lib/types'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { cn, formatDate, getInitials, isOverdue, isDueToday } from '@/lib/utils'
import { createClient } from '@/lib/supabase/client'
import { logHistory } from '@/lib/history'
import { toast } from 'sonner'
import { CalendarDays, Check, Circle, CircleDashed, Clock3, Loader2, Plus, RefreshCw, Timer, X, XCircle } from 'lucide-react'

type ColumnTheme = {
  status: ActivityStatus
  icon: typeof Circle
  gradient: string
  soft: string
  text: string
  ring: string
}

const COLUMNS: ColumnTheme[] = [
  { status: 'pendente', icon: CircleDashed, gradient: 'from-slate-500 to-slate-600', soft: 'bg-slate-50', text: 'text-slate-600', ring: 'ring-slate-300' },
  { status: 'em_andamento', icon: Timer, gradient: 'from-sky-500 to-blue-600', soft: 'bg-sky-50', text: 'text-sky-700', ring: 'ring-sky-300' },
  { status: 'aguardando', icon: Clock3, gradient: 'from-amber-400 to-orange-500', soft: 'bg-amber-50', text: 'text-amber-700', ring: 'ring-amber-300' },
  { status: 'concluida', icon: Check, gradient: 'from-emerald-500 to-teal-600', soft: 'bg-emerald-50', text: 'text-emerald-700', ring: 'ring-emerald-300' },
  { status: 'cancelada', icon: XCircle, gradient: 'from-rose-400 to-red-500', soft: 'bg-rose-50', text: 'text-rose-700', ring: 'ring-rose-300' },
]

const PRIORITY_STYLE: Record<Priority, { bar: string; chip: string }> = {
  urgente: { bar: 'bg-gradient-to-b from-red-500 to-rose-600', chip: 'bg-red-50 text-red-700' },
  alta: { bar: 'bg-gradient-to-b from-orange-400 to-orange-600', chip: 'bg-orange-50 text-orange-700' },
  media: { bar: 'bg-gradient-to-b from-yellow-300 to-amber-400', chip: 'bg-amber-50 text-amber-700' },
  baixa: { bar: 'bg-gradient-to-b from-emerald-300 to-emerald-500', chip: 'bg-emerald-50 text-emerald-700' },
}

interface ActivityKanbanProps {
  activities: Activity[]
  canEdit: boolean
  departments: Department[]
  defaultDepartmentId?: string | null
  entityId: string
  userId: string
  responsibleId?: string
  onUpdate: () => void
}

export function ActivityKanban({ activities, canEdit, departments, defaultDepartmentId, entityId, userId, responsibleId, onUpdate }: ActivityKanbanProps) {
  const supabase = createClient()
  const [items, setItems] = useState<Activity[]>(activities)
  const [dragId, setDragId] = useState<string | null>(null)
  const [overStatus, setOverStatus] = useState<ActivityStatus | null>(null)
  const [addingIn, setAddingIn] = useState<ActivityStatus | null>(null)
  const [title, setTitle] = useState('')
  const [deptId, setDeptId] = useState('')
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => setItems(activities), [activities])
  useEffect(() => { if (addingIn) inputRef.current?.focus() }, [addingIn])

  function openAdd(status: ActivityStatus) {
    setAddingIn(status)
    setTitle('')
    setDeptId(defaultDepartmentId && departments.some(d => d.id === defaultDepartmentId) ? defaultDepartmentId : departments.length === 1 ? departments[0].id : '')
  }

  async function moveTo(newStatus: ActivityStatus) {
    const id = dragId
    setDragId(null)
    setOverStatus(null)
    if (!id) return
    const current = items.find(a => a.id === id)
    if (!current || current.status === newStatus) return

    const previous = items
    setItems(items.map(a => (a.id === id ? { ...a, status: newStatus } : a)))

    const { error } = await (supabase as any)
      .from('activities')
      .update({ status: newStatus, updated_at: new Date().toISOString() })
      .eq('id', id)

    if (error) {
      setItems(previous)
      toast.error('Não foi possível mover a atividade')
    } else {
      await logHistory(id, 'status', current.status, newStatus)
      toast.success(`Movida para "${STATUS_LABELS[newStatus]}"`)
      onUpdate()
    }
  }

  async function createCard(status: ActivityStatus) {
    const text = title.trim()
    if (!text || saving) return
    if (departments.length > 0 && !deptId) {
      toast.error('Escolha o departamento')
      return
    }
    setSaving(true)
    const { data: created, error } = await (supabase as any).from('activities').insert({
      title: text,
      entity_id: entityId,
      department_id: deptId || null,
      created_by: userId,
      responsible_id: responsibleId || null,
      status,
      priority: 'media',
      updated_at: new Date().toISOString(),
    }).select('id').single()
    if (created) await logHistory(created.id, 'created')
    setSaving(false)
    if (error) {
      toast.error('Erro ao criar atividade')
      return
    }
    toast.success('Atividade criada')
    setTitle('')
    inputRef.current?.focus()
    onUpdate()
  }

  return (
    <div className="-mx-4 sm:mx-0 overflow-x-auto pb-6 snap-x snap-mandatory sm:snap-none">
      <div className="flex gap-4 px-4 sm:px-0 min-h-[65vh] items-start">
        {COLUMNS.map(({ status, icon: Icon, gradient, soft, text, ring }) => {
          const cards = items.filter(a => a.status === status)
          const isOver = overStatus === status && dragId !== null
          return (
            <section
              key={status}
              onDragOver={(e) => { if (canEdit) { e.preventDefault(); setOverStatus(status) } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverStatus(null) }}
              onDrop={(e) => { e.preventDefault(); moveTo(status) }}
              className={cn(
                'snap-center flex-shrink-0 w-[85vw] sm:w-[300px] rounded-3xl p-2.5 transition-all duration-200',
                soft,
                isOver && cn('ring-2 scale-[1.01] shadow-lg', ring),
              )}
            >
              <header className={cn('rounded-2xl bg-gradient-to-br px-4 py-3 text-white shadow-md flex items-center gap-2.5', gradient)}>
                <span className="grid place-items-center h-7 w-7 rounded-xl bg-white/20 backdrop-blur">
                  <Icon className="h-4 w-4" />
                </span>
                <h3 className="font-semibold text-sm tracking-tight">{STATUS_LABELS[status]}</h3>
                <span className="ml-auto text-xs font-bold bg-white/25 rounded-full px-2.5 py-0.5">{cards.length}</span>
                {canEdit && (
                  <button
                    onClick={() => openAdd(status)}
                    className="grid place-items-center h-7 w-7 rounded-xl bg-white/20 hover:bg-white/35 transition-colors"
                    title="Adicionar atividade"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                )}
              </header>

              <div className="mt-3 space-y-2.5">
                {addingIn === status && (
                  <div className="bg-white rounded-2xl p-3 shadow-md ring-1 ring-black/5 space-y-2.5 animate-in fade-in slide-in-from-top-1">
                    <input
                      ref={inputRef}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') createCard(status)
                        if (e.key === 'Escape') setAddingIn(null)
                      }}
                      placeholder="O que precisa ser feito?"
                      className="w-full text-sm font-medium text-gray-800 placeholder:text-gray-400 outline-none bg-transparent"
                    />
                    {departments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {departments.map(d => (
                          <button
                            key={d.id}
                            onClick={() => setDeptId(d.id)}
                            className={cn(
                              'text-[11px] font-medium px-2.5 py-1 rounded-full border transition-all',
                              deptId === d.id
                                ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                                : 'bg-gray-50 border-gray-200 text-gray-600 hover:border-indigo-300'
                            )}
                          >
                            {d.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => createCard(status)}
                        disabled={!title.trim() || saving}
                        className="flex items-center gap-1.5 text-xs font-semibold px-3.5 py-1.5 rounded-xl bg-gradient-to-br from-[#006494] to-[#13293D] text-white disabled:opacity-40 transition-opacity"
                      >
                        {saving && <Loader2 className="h-3 w-3 animate-spin" />}
                        Adicionar
                      </button>
                      <button onClick={() => setAddingIn(null)} className="grid place-items-center h-7 w-7 rounded-lg text-gray-400 hover:bg-gray-100">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}

                {cards.map(activity => (
                  <KanbanCard
                    key={activity.id}
                    activity={activity}
                    draggable={canEdit}
                    dragging={dragId === activity.id}
                    department={departments.find(d => d.id === activity.department_id)?.name}
                    onDragStart={() => setDragId(activity.id)}
                    onDragEnd={() => { setDragId(null); setOverStatus(null) }}
                  />
                ))}

                {cards.length === 0 && addingIn !== status && (
                  <div className={cn('rounded-2xl border-2 border-dashed border-current/15 h-24 grid place-items-center text-xs font-medium', text)}>
                    <span className="opacity-60">{canEdit ? 'Arraste uma atividade para cá' : 'Sem atividades'}</span>
                  </div>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function KanbanCard({
  activity, draggable, dragging, department, onDragStart, onDragEnd,
}: {
  activity: Activity
  draggable: boolean
  dragging: boolean
  department?: string
  onDragStart: () => void
  onDragEnd: () => void
}) {
  const closed = activity.status === 'concluida' || activity.status === 'cancelada'
  const overdue = !closed && isOverdue(activity.due_date)
  const today = !closed && isDueToday(activity.due_date)
  const prio = PRIORITY_STYLE[activity.priority]

  return (
    <div
      draggable={draggable}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', activity.id); onDragStart() }}
      onDragEnd={onDragEnd}
      className={cn(
        'group relative bg-white rounded-2xl shadow-sm ring-1 ring-black/5 overflow-hidden transition-all duration-200',
        'hover:shadow-xl hover:-translate-y-0.5',
        draggable && 'cursor-grab active:cursor-grabbing',
        dragging && 'opacity-40 rotate-2 scale-95',
        closed && 'opacity-80',
      )}
    >
      <span className={cn('absolute left-0 top-0 bottom-0 w-1.5', prio.bar)} />
      <Link href={`/activities/${activity.id}`} draggable={false} className="block pl-5 pr-4 py-3.5 space-y-3">
        <div className="flex items-start gap-2">
          <h4 className={cn('text-[13.5px] font-semibold leading-snug text-gray-800 line-clamp-3', activity.status === 'concluida' && 'line-through text-gray-400')}>
            {activity.title}
          </h4>
          {activity.is_recurring && <RefreshCw className="h-3.5 w-3.5 text-indigo-400 shrink-0 mt-0.5" />}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn('text-[10.5px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full', prio.chip)}>
            {PRIORITY_LABELS[activity.priority]}
          </span>
          {department && (
            <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 truncate max-w-[120px]">{department}</span>
          )}
          {activity.tags?.slice(0, 2).map(t => (
            <span key={t.id} className="text-[10.5px] font-medium px-2 py-0.5 rounded-full text-white" style={{ background: t.color || '#64748b' }}>{t.name}</span>
          ))}
        </div>

        <div className="flex items-center justify-between pt-0.5">
          {activity.due_date ? (
            <span className={cn(
              'flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-lg',
              overdue ? 'bg-red-50 text-red-600' : today ? 'bg-amber-50 text-amber-700' : 'bg-gray-50 text-gray-500',
            )}>
              <CalendarDays className="h-3 w-3" />
              {overdue ? 'Atrasada · ' : today ? 'Hoje · ' : ''}{formatDate(activity.due_date)}
            </span>
          ) : <span />}
          {activity.responsible && (
            <Avatar className="h-7 w-7 ring-2 ring-white shadow-sm">
              {activity.responsible.avatar_url && <AvatarImage src={activity.responsible.avatar_url} />}
              <AvatarFallback className="bg-gradient-to-br from-sky-400 to-indigo-500 text-white text-[10px] font-bold">
                {getInitials(activity.responsible.full_name)}
              </AvatarFallback>
            </Avatar>
          )}
        </div>
      </Link>
    </div>
  )
}
