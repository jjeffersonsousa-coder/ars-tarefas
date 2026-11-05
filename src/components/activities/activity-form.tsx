'use client'

import { useState, useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/client'
import { Activity, Tag, UserProfile, Department, RecurrenceType, WeekendHandling } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useRouter } from 'next/navigation'
import { Loader2, FileText, Tag as TagIcon, Users, Calendar, StickyNote, Layers, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { RichEditor } from '@/components/ui/rich-editor'

const activitySchema = z.object({
  title: z.string().min(1, 'Título obrigatório'),
  description: z.string().optional(),
  context: z.string().optional(),
  responsible_id: z.string().optional(),
  delegated_to_id: z.string().optional(),
  priority: z.enum(['urgente', 'alta', 'media', 'baixa']),
  status: z.enum(['pendente', 'em_andamento', 'aguardando', 'concluida', 'cancelada']),
  rich_notes: z.string().optional(),
  start_date: z.string().optional(),
  due_date: z.string().optional(),
  due_time: z.string().optional(),
  follow_up_date: z.string().optional(),
  follow_up_time: z.string().optional(),
})

type ActivityFormData = z.infer<typeof activitySchema>

interface ActivityFormProps {
  activity?: Activity
  entityId: string
  userId: string
  userDepartmentId?: string | null
  userRole?: string
  onSuccess?: () => void
}

function toLocalDatetime(iso?: string | null): { date: string; time: string } {
  if (!iso) return { date: '', time: '' }
  const d = new Date(iso)
  // Use local getters so UTC midnight (+00:00) maps to the correct local date
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const time = d.toTimeString().slice(0, 5)
  return { date, time }
}

function buildISOString(date: string, time: string): string | null {
  if (!date) return null
  const timeStr = time || '00:00'
  return new Date(`${date}T${timeStr}`).toISOString()
}

export function ActivityForm({ activity, entityId, userId, userDepartmentId, userRole, onSuccess }: ActivityFormProps) {
  const [users, setUsers] = useState<UserProfile[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [selectedDeptId, setSelectedDeptId] = useState<string>(activity?.department_id || userDepartmentId || '')
  const [selectedTags, setSelectedTags] = useState<string[]>(
    activity?.tags?.map((t) => t.id) || []
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [recurringModal, setRecurringModal] = useState<{ data: ActivityFormData } | null>(null)
  // Recurrence state
  const [allDay, setAllDay] = useState(() => {
    if (!activity?.due_date) return true
    const raw = activity.due_date
    if (!raw.includes('T')) return true
    // Extract only the time portion from the raw string (before any offset)
    const timePart = raw.split('T')[1]?.split('+')[0].split('-')[0].replace('Z', '') ?? ''
    return timePart.startsWith('00:00')
  })
  const [isRecurring, setIsRecurring] = useState(activity?.is_recurring ?? false)
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>(activity?.recurrence_type ?? 'weekly')
  const [recurrenceInterval, setRecurrenceInterval] = useState(activity?.recurrence_interval ?? 1)
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>(activity?.recurrence_days ?? [])
  const [recurrenceEndDate, setRecurrenceEndDate] = useState(activity?.recurrence_end_date?.split('T')[0] ?? '')
  const [weekendHandling, setWeekendHandling] = useState<WeekendHandling>(activity?.weekend_handling ?? 'none')
  const supabase = createClient()
  const router = useRouter()

  const dueDT = toLocalDatetime(activity?.due_date)
  const followDT = toLocalDatetime(activity?.follow_up_date)
  const startDT = toLocalDatetime(activity?.start_date)

  const { register, handleSubmit, setValue, watch, formState: { errors } } = useForm<ActivityFormData>({
    resolver: zodResolver(activitySchema),
    defaultValues: {
      title: activity?.title || '',
      description: activity?.description || '',
      context: activity?.context || '',
      responsible_id: activity?.responsible_id || '',
      delegated_to_id: activity?.delegated_to_id || '',
      priority: activity?.priority || 'media',
      status: activity?.status || 'pendente',
      rich_notes: activity?.rich_notes || '',
      start_date: startDT.date,
      due_date: dueDT.date,
      due_time: dueDT.time,
      follow_up_date: followDT.date,
      follow_up_time: followDT.time,
    },
  })

  useEffect(() => {
    supabase.from('user_profiles').select('*').eq('entity_id', entityId)
      .then(({ data }) => data && setUsers(data as UserProfile[]))
    supabase.from('tags').select('*').eq('entity_id', entityId)
      .then(({ data }) => data && setTags(data as Tag[]))
    supabase.from('departments').select('*').eq('entity_id', entityId).order('name')
      .then(({ data }) => data && setDepartments(data as Department[]))
  }, [entityId])

  function toggleTag(tagId: string) {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId]
    )
  }

  async function onSubmit(data: ActivityFormData) {
    if (departments.length > 0 && !selectedDeptId) {
      setError('Selecione um departamento antes de continuar.')
      return
    }
    // For recurring activities being edited, ask about scope before saving
    if (activity?.is_recurring && activity?.id) {
      setRecurringModal({ data })
      return
    }
    await doSave(data, 'current')
  }

  async function doSave(data: ActivityFormData, scope: 'current' | 'future') {
    setSaving(true)
    setError(null)
    setRecurringModal(null)
    try {
      const payload = {
        ...data,
        entity_id: entityId,
        responsible_id: data.responsible_id || null,
        delegated_to_id: data.delegated_to_id || null,
        start_date: data.start_date ? data.start_date + 'T00:00:00' : null,
        due_date: data.due_date ? (allDay ? data.due_date + 'T00:00:00' : buildISOString(data.due_date, data.due_time || '')) : null,
        follow_up_date: buildISOString(data.follow_up_date || '', data.follow_up_time || ''),
        updated_at: new Date().toISOString(),
        due_time: undefined,
        follow_up_time: undefined,
      }

      let activityId = activity?.id
      const db = supabase as ReturnType<typeof import('@/lib/supabase/client').createClient>

      if (activity) {
        const changes: Array<{ field: string; old_value: string | null; new_value: string | null }> = []
        const fields = ['title', 'description', 'context', 'priority', 'status', 'due_date', 'follow_up_date'] as const
        for (const field of fields) {
          const oldVal = String(activity[field as keyof Activity] || '')
          const newVal = String((data as Record<string, unknown>)[field] || '')
          if (oldVal !== newVal) changes.push({ field, old_value: oldVal || null, new_value: newVal || null })
        }
        const recurrencePayload = isRecurring ? { is_recurring: true, recurrence_type: recurrenceType, recurrence_interval: recurrenceInterval, recurrence_days: recurrenceDays, recurrence_end_date: recurrenceEndDate || null, weekend_handling: weekendHandling } : { is_recurring: false, recurrence_type: null, recurrence_interval: null, recurrence_days: null, recurrence_end_date: null, weekend_handling: null }
        const updatePayload = { title: payload.title, description: payload.description, context: payload.context, responsible_id: payload.responsible_id, delegated_to_id: payload.delegated_to_id, priority: payload.priority, status: payload.status, rich_notes: payload.rich_notes, start_date: payload.start_date, due_date: payload.due_date, follow_up_date: payload.follow_up_date, updated_at: payload.updated_at, department_id: selectedDeptId || null, ...recurrencePayload }
        const { error: updateError } = await (db as any).from('activities').update(updatePayload).eq('id', activity.id)
        if (updateError) throw updateError
        for (const change of changes) {
          await db.from('activity_history').insert({ activity_id: activity.id, user_id: userId, field_changed: change.field, old_value: change.old_value, new_value: change.new_value })
        }

        // If scope = future, also update all pending future occurrences of this recurring series
        if (scope === 'future' && activity.is_recurring && activity.due_date) {
          const futurePayload = { title: payload.title, description: payload.description, context: payload.context, responsible_id: payload.responsible_id, priority: payload.priority, department_id: selectedDeptId || null, ...recurrencePayload, updated_at: payload.updated_at }
          await (db as any).from('activities')
            .update(futurePayload)
            .eq('entity_id', activity.entity_id)
            .eq('title', activity.title)
            .eq('is_recurring', true)
            .eq('status', 'pendente')
            .gt('due_date', activity.due_date)
            .neq('id', activity.id)
        }
      } else {
        const insertPayload = { entity_id: payload.entity_id, department_id: selectedDeptId || userDepartmentId || null, title: payload.title, description: payload.description, context: payload.context, responsible_id: payload.responsible_id, delegated_to_id: payload.delegated_to_id, priority: payload.priority, status: payload.status, rich_notes: payload.rich_notes, start_date: payload.start_date, due_date: payload.due_date, follow_up_date: payload.follow_up_date, created_by: userId, updated_at: payload.updated_at }
        const recurrencePayload2 = isRecurring ? { is_recurring: true, recurrence_type: recurrenceType, recurrence_interval: recurrenceInterval, recurrence_days: recurrenceDays, recurrence_end_date: recurrenceEndDate || null, weekend_handling: weekendHandling } : { is_recurring: false }
        Object.assign(insertPayload, recurrencePayload2)
        const { data: created, error: insertError } = await (db as any).from('activities').insert(insertPayload).select().single()
        if (insertError) throw insertError
        activityId = created.id
        await db.from('activity_history').insert({ activity_id: activityId!, user_id: userId, field_changed: 'created', old_value: null, new_value: null })
      }

      if (activityId) {
        await supabase.from('activity_tags').delete().eq('activity_id', activityId)
        if (selectedTags.length > 0) {
          await supabase.from('activity_tags').insert(selectedTags.map((tagId) => ({ activity_id: activityId!, tag_id: tagId })))
        }
      }

      toast.success(activity ? 'Atividade atualizada!' : 'Atividade criada!', {
        description: activity ? 'As alterações foram salvas.' : 'Nova atividade adicionada com sucesso.',
      })
      if (onSuccess) {
        onSuccess()
      } else {
        router.push(activityId ? `/activities/${activityId}` : '/activities')
        router.refresh()
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar'
      setError(msg)
      toast.error('Erro ao salvar', { description: msg })
    } finally {
      setSaving(false)
    }
  }

  const priority = watch('priority')
  const status = watch('status')

  const SECTION = 'bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-4'
  const SECTION_TITLE = 'flex items-center gap-2 font-semibold text-gray-800 text-sm uppercase tracking-wide mb-1'

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-xl">
          {error}
        </div>
      )}

      {/* Basic Info */}
      <div className={SECTION}>
        <div className={SECTION_TITLE}>
          <FileText className="h-4 w-4 text-blue-600" />
          Informações Básicas
        </div>
        <div>
          <Label htmlFor="title" className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Título *</Label>
          <Input id="title" {...register('title')} placeholder="Ex: Reunião com cliente, Enviar relatório..." className="mt-1.5 h-11 rounded-xl" />
          {errors.title && <p className="text-red-500 text-xs mt-1">{errors.title.message}</p>}
        </div>
        <div>
          <Label htmlFor="description" className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Descrição</Label>
          <Textarea id="description" {...register('description')} placeholder="Descreva a atividade com detalhes..." rows={3} className="mt-1.5 rounded-xl" />
        </div>
        <div>
          <Label htmlFor="context" className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Contexto</Label>
          <Input id="context" {...register('context')} placeholder="Ex: Projeto Alpha, Cliente XYZ, Financeiro..." className="mt-1.5 h-11 rounded-xl" />
        </div>
        {/* Departamento — obrigatório */}
        {departments.length > 0 && (
          <div>
            <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5" style={{ color: '#9B59B6' }} />
              Departamento
              <span className="text-red-500 text-sm leading-none">*</span>
            </Label>
            {['super_admin', 'admin', 'gestor'].includes(userRole ?? '') ? (
              <>
                <Select value={selectedDeptId || ''} onValueChange={(v) => { setSelectedDeptId(v); setError(null) }}>
                  <SelectTrigger className={cn('mt-1.5 h-11 rounded-xl', !selectedDeptId && 'border-red-300 focus:ring-red-300')}>
                    <SelectValue placeholder="Selecione o departamento…" />
                  </SelectTrigger>
                  <SelectContent>
                    {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {!selectedDeptId && <p className="text-xs text-red-500 mt-1">Departamento obrigatório</p>}
              </>
            ) : (
              <div className="mt-1.5 h-11 rounded-xl border bg-gray-50 flex items-center px-3 text-sm text-gray-600">
                {departments.find(d => d.id === (selectedDeptId || userDepartmentId))?.name || 'Sem departamento'}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Classification */}
      <div className={SECTION}>
        <div className={SECTION_TITLE}>
          <Calendar className="h-4 w-4 text-blue-600" />
          Classificação & Datas
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Prioridade</Label>
            <Select value={priority} onValueChange={(v) => setValue('priority', v as ActivityFormData['priority'])}>
              <SelectTrigger className="mt-1.5 h-11 rounded-xl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="urgente">🔴 Urgente</SelectItem>
                <SelectItem value="alta">🟠 Alta</SelectItem>
                <SelectItem value="media">🟡 Média</SelectItem>
                <SelectItem value="baixa">🟢 Baixa</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Status</Label>
            <Select value={status} onValueChange={(v) => setValue('status', v as ActivityFormData['status'])}>
              <SelectTrigger className="mt-1.5 h-11 rounded-xl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pendente">⏳ Pendente</SelectItem>
                <SelectItem value="em_andamento">▶️ Em Andamento</SelectItem>
                <SelectItem value="aguardando">⏸️ Aguardando</SelectItem>
                <SelectItem value="concluida">✅ Concluída</SelectItem>
                <SelectItem value="cancelada">❌ Cancelada</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Start date + Due date side by side */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Datas</Label>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <span className="text-xs text-gray-500 font-medium">Dia inteiro</span>
              <button
                type="button"
                onClick={() => setAllDay(v => !v)}
                className={cn('relative w-9 h-5 rounded-full transition-colors', allDay ? 'bg-blue-600' : 'bg-gray-300')}
              >
                <span className={cn('absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform', allDay ? 'translate-x-4' : 'translate-x-0')} />
              </button>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs text-gray-500">Início</Label>
              <Input type="date" {...register('start_date')} className="mt-1 h-11 rounded-xl w-full" />
            </div>
            <div>
              <Label className="text-xs text-gray-500">Término</Label>
              <div className="flex gap-2 mt-1">
                <Input type="date" {...register('due_date')} className="flex-1 h-11 rounded-xl" />
                {!allDay && <Input type="time" {...register('due_time')} className="w-28 h-11 rounded-xl" />}
              </div>
            </div>
          </div>
        </div>

        {/* Follow-up date with time */}
        <div>
          <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Data e Horário de Follow-up</Label>
          <div className="flex gap-2 mt-1.5">
            <Input type="date" {...register('follow_up_date')} className="flex-1 h-11 rounded-xl" />
            <Input type="time" {...register('follow_up_time')} className="w-32 h-11 rounded-xl" />
          </div>
        </div>
      </div>

      {/* Responsibility */}
      <div className={SECTION}>
        <div className={SECTION_TITLE}>
          <Users className="h-4 w-4 text-blue-600" />
          Responsabilidade
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Responsável</Label>
            <Select value={watch('responsible_id') || 'none'} onValueChange={(v) => setValue('responsible_id', v === 'none' ? '' : v)}>
              <SelectTrigger className="mt-1.5 h-11 rounded-xl"><SelectValue placeholder="Nenhum" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nenhum</SelectItem>
                {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Delegado para</Label>
            <Select value={watch('delegated_to_id') || 'none'} onValueChange={(v) => setValue('delegated_to_id', v === 'none' ? '' : v)}>
              <SelectTrigger className="mt-1.5 h-11 rounded-xl"><SelectValue placeholder="Nenhum" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nenhum</SelectItem>
                {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Tags */}
      {tags.length > 0 && (
        <div className={SECTION}>
          <div className={SECTION_TITLE}>
            <TagIcon className="h-4 w-4 text-blue-600" />
            Etiquetas
          </div>
          <div className="flex flex-wrap gap-2">
            {tags.map((tag) => (
              <button
                type="button"
                key={tag.id}
                onClick={() => toggleTag(tag.id)}
                className={cn(
                  'text-sm px-3.5 py-1.5 rounded-full border-2 font-medium transition-all duration-150',
                  selectedTags.includes(tag.id) ? 'text-white border-transparent shadow-sm scale-105' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                )}
                style={selectedTags.includes(tag.id) ? { backgroundColor: tag.color, borderColor: tag.color } : {}}
              >
                {tag.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Notes */}
      <div className={SECTION}>
        <div className={SECTION_TITLE}>
          <StickyNote className="h-4 w-4 text-blue-600" />
          Notas & Observações
        </div>
        <RichEditor
          value={watch('rich_notes') || ''}
          onChange={(html) => setValue('rich_notes', html)}
          placeholder="Adicione notas, instruções ou qualquer informação relevante..."
          minHeight="140px"
        />
      </div>

      {/* Recurrence */}
      <div className={SECTION}>
        <div className={SECTION_TITLE}>
          <RefreshCw className="h-4 w-4 text-blue-600" />
          Recorrência
        </div>
        <label className="flex items-center gap-3 cursor-pointer">
          <div
            onClick={() => setIsRecurring(!isRecurring)}
            style={{
              width: '44px', height: '24px', borderRadius: '12px', position: 'relative', cursor: 'pointer', flexShrink: 0,
              background: isRecurring ? '#006494' : '#D1D5DB', transition: 'background 0.2s',
            }}
          >
            <div style={{
              width: '20px', height: '20px', borderRadius: '50%', background: 'white', position: 'absolute',
              top: '2px', left: isRecurring ? '22px' : '2px', transition: 'left 0.2s',
              boxShadow: '0 1px 4px rgba(0,0,0,0.2)',
            }} />
          </div>
          <span className="text-sm font-medium text-gray-700">Atividade recorrente</span>
        </label>

        {isRecurring && (
          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Frequência</Label>
                <Select value={recurrenceType} onValueChange={(v) => setRecurrenceType(v as RecurrenceType)}>
                  <SelectTrigger className="mt-1.5 h-10 rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">Diária</SelectItem>
                    <SelectItem value="weekly">Semanal</SelectItem>
                    <SelectItem value="monthly">Mensal</SelectItem>
                    <SelectItem value="yearly">Anual</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">
                  A cada (
                  {recurrenceType === 'daily' ? 'dias' : recurrenceType === 'weekly' ? 'semanas' : recurrenceType === 'monthly' ? 'meses' : 'anos'}
                  )
                </Label>
                <Input
                  type="number" min={1} max={99}
                  value={recurrenceInterval}
                  onChange={(e) => setRecurrenceInterval(Math.max(1, parseInt(e.target.value) || 1))}
                  className="mt-1.5 h-10 rounded-xl"
                />
              </div>
            </div>

            {(recurrenceType === 'weekly' || recurrenceType === 'daily') && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">
                    {recurrenceType === 'daily' ? 'Repetir apenas nestes dias' : 'Dias da semana'}
                  </Label>
                  {recurrenceType === 'daily' && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setRecurrenceDays([1, 2, 3, 4, 5])}
                        className="text-[11px] text-indigo-600 hover:underline font-medium"
                      >Dias úteis</button>
                      <button
                        type="button"
                        onClick={() => setRecurrenceDays([])}
                        className="text-[11px] text-gray-400 hover:underline font-medium"
                      >Todos</button>
                    </div>
                  )}
                </div>
                <div className="flex gap-2 flex-wrap">
                  {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((day, i) => {
                    const isWeekend = i === 0 || i === 6
                    const active = recurrenceDays.length === 0 ? true : recurrenceDays.includes(i)
                    const selected = recurrenceDays.includes(i)
                    return (
                      <button
                        type="button" key={i}
                        onClick={() => setRecurrenceDays((prev) => prev.includes(i) ? prev.filter((d) => d !== i) : [...prev, i])}
                        style={{
                          width: '40px', height: '40px', borderRadius: '10px', fontSize: '12px', fontWeight: 600,
                          cursor: 'pointer', border: '2px solid',
                          borderColor: selected ? '#006494' : '#E5E7EB',
                          background: selected ? '#006494' : recurrenceType === 'daily' && isWeekend && recurrenceDays.length === 0 ? '#FEF2F2' : 'white',
                          color: selected ? 'white' : recurrenceType === 'daily' && isWeekend && recurrenceDays.length === 0 ? '#FCA5A5' : '#6B7280',
                        }}
                      >{day}</button>
                    )
                  })}
                </div>
                {recurrenceType === 'daily' && recurrenceDays.length === 0 && (
                  <p className="text-[11px] text-gray-400 mt-1.5">Sem seleção = repete todos os dias. Clique em &quot;Dias úteis&quot; para excluir fins de semana.</p>
                )}
              </div>
            )}

            <div>
              <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Data de término (opcional)</Label>
              <Input type="date" value={recurrenceEndDate} onChange={(e) => setRecurrenceEndDate(e.target.value)} className="mt-1.5 h-10 rounded-xl" />
            </div>

            <div>
              <Label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Se cair no final de semana</Label>
              <div className="flex gap-2 mt-2">
                {[
                  { value: 'none', label: '📅 Manter data', desc: 'Não alterar' },
                  { value: 'before', label: '⬅️ Antecipar', desc: 'Mover para sexta' },
                  { value: 'after', label: '➡️ Postergar', desc: 'Mover para segunda' },
                ].map((opt) => (
                  <button
                    type="button" key={opt.value}
                    onClick={() => setWeekendHandling(opt.value as WeekendHandling)}
                    style={{
                      flex: 1, padding: '10px 8px', borderRadius: '10px', cursor: 'pointer',
                      border: '2px solid', fontSize: '11px', fontWeight: 600, textAlign: 'center',
                      borderColor: weekendHandling === opt.value ? '#006494' : '#E5E7EB',
                      background: weekendHandling === opt.value ? '#EFF6FF' : 'white',
                      color: weekendHandling === opt.value ? '#006494' : '#6B7280',
                    }}
                  >
                    <div>{opt.label}</div>
                    <div style={{ fontWeight: 400, color: '#9CA3AF', marginTop: '2px' }}>{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-3 pb-6">
        <Button type="button" variant="outline" onClick={() => onSuccess ? onSuccess() : router.back()} className="rounded-xl px-6">
          Cancelar
        </Button>
        <Button type="submit" disabled={saving} className="rounded-xl px-8 bg-gradient-to-r from-blue-700 to-blue-700 hover:from-blue-800 hover:to-blue-800 shadow-md shadow-blue-200">
          {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          {activity ? 'Salvar Alterações' : '✨ Criar Atividade'}
        </Button>
      </div>

      {/* Recurring scope modal */}
      {recurringModal && (
        <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm space-y-4 mb-safe">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-indigo-50 flex items-center justify-center shrink-0">
                <RefreshCw className="h-5 w-5 text-indigo-600" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-900 text-sm">Editar atividade recorrente</h3>
                <p className="text-xs text-gray-500 mt-0.5">Esta alteração se aplica a:</p>
              </div>
            </div>
            <div className="space-y-2">
              <button
                onClick={() => doSave(recurringModal.data, 'current')}
                disabled={saving}
                className="w-full text-left px-4 py-3 rounded-xl border-2 border-gray-200 hover:border-indigo-400 hover:bg-indigo-50 transition-colors group"
              >
                <div className="text-sm font-semibold text-gray-800 group-hover:text-indigo-700">Apenas esta ocorrência</div>
                <div className="text-xs text-gray-500 mt-0.5">Somente a atividade atual será alterada</div>
              </button>
              <button
                onClick={() => doSave(recurringModal.data, 'future')}
                disabled={saving}
                className="w-full text-left px-4 py-3 rounded-xl border-2 border-gray-200 hover:border-indigo-400 hover:bg-indigo-50 transition-colors group"
              >
                <div className="text-sm font-semibold text-gray-800 group-hover:text-indigo-700">Esta e todas as futuras</div>
                <div className="text-xs text-gray-500 mt-0.5">Todas as próximas ocorrências pendentes serão atualizadas</div>
              </button>
            </div>
            <Button
              variant="outline" size="sm"
              onClick={() => setRecurringModal(null)}
              className="w-full rounded-xl"
              disabled={saving}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}
    </form>
  )
}
