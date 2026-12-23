'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { logHistory } from '@/lib/history'
import { Activity, ActivityFilters, Department } from '@/lib/types'
import { ActivityFiltersBar } from '@/components/activities/activity-filters'
import { ActivityCard } from '@/components/activities/activity-card'
import { ActivityKanban } from '@/components/activities/activity-kanban'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Plus, LayoutList, KanbanSquare, ArrowUpDown, Upload, Loader2, FileSpreadsheet, FileText, Layers, X } from 'lucide-react'
import Link from 'next/link'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { nextRecurrenceDate, buildNextOccurrence, skipToMonday } from '@/lib/recurrence'
import { useEffectiveEntity } from '@/lib/hooks/use-effective-entity'
import { ActivityForm } from '@/components/activities/activity-form'

import { ResponsibleFilter } from '@/components/activities/responsible-filter'
type SortKey = 'created_at' | 'due_date' | 'priority' | 'title'
type ViewMode = 'list' | 'kanban'

const PRIORITY_ORDER: Record<string, number> = { urgente: 0, alta: 1, media: 2, baixa: 3 }

export default function ActivitiesPage() {
  const [activities, setActivities] = useState<Activity[]>([])
  const [filters, setFilters] = useState<ActivityFilters>({})
  const [showClosed, setShowClosed] = useState(false)
  const [closedCount, setClosedCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const { profile, effectiveEntityId, userDeptIds } = useEffectiveEntity()
  const [view, setView] = useState<ViewMode>('kanban')
  const [sortKey, setSortKey] = useState<SortKey>('created_at')
  const [sortAsc, setSortAsc] = useState(false)
  const [quickTitle, setQuickTitle] = useState('')
  const [quickSaving, setQuickSaving] = useState(false)
  const quickRef = useRef<HTMLInputElement>(null)
  const [departments, setDepartments] = useState<Department[]>([])
  const [selectedDept, setSelectedDept] = useState<string>('all')
  const [newActivityModal, setNewActivityModal] = useState(false)
  const [quickPendingData, setQuickPendingData] = useState<{ title: string; due_date: string | null } | null>(null)
  const [quickDeptId, setQuickDeptId] = useState<string>('')
  const supabase = createClient()

  // On load: recover any recurring activities that were concluded but whose next
  // occurrence was never generated (e.g. completed before this feature was deployed,
  // or a network failure during the insert).
  const recoverMissingRecurrences = useCallback(async (entityId: string) => {
    const today = new Date().toISOString().split('T')[0]

    // Find all unique recurring series that have concluded activities
    const { data: concluded } = await (supabase as any)
      .from('activities')
      .select('*')
      .eq('entity_id', entityId)
      .eq('is_recurring', true)
      .eq('status', 'concluida')
      .order('due_date', { ascending: false }) // most recent first

    if (!concluded?.length) return

    // Track which series we've already processed to avoid duplicates
    const processed = new Set<string>()

    for (const act of concluded as Activity[]) {
      const seriesKey = `${act.entity_id}::${act.title}`
      if (processed.has(seriesKey)) continue
      processed.add(seriesKey)

      // Check if there's ANY active (non-concluded, non-cancelled) occurrence for this series
      const { data: existing } = await (supabase as any)
        .from('activities')
        .select('id')
        .eq('entity_id', act.entity_id)
        .eq('title', act.title)
        .eq('is_recurring', true)
        .not('status', 'in', '("concluida","cancelada")')
        .limit(1)

      if (existing?.length) continue // series already has an active occurrence

      // Generate next occurrence — preserve original day for non-daily; advance until future if needed
      const nextDate = nextRecurrenceDate(act)
      if (!nextDate) continue
      const isDaily = act.recurrence_type === 'daily'
      let effectiveDate = (isDaily && nextDate < today) ? today : nextDate
      if (!isDaily && effectiveDate < today) {
        let candidateDate = effectiveDate
        while (candidateDate < today) {
          const syn = { ...act, due_date: candidateDate + 'T12:00:00' }
          const advanced = nextRecurrenceDate(syn as Activity)
          if (!advanced || advanced === candidateDate) break
          candidateDate = advanced
        }
        effectiveDate = candidateDate
      }
      effectiveDate = skipToMonday(effectiveDate)

      const payload = buildNextOccurrence(act, effectiveDate)

      // Try direct insert first; fall back to API route for super_admin cross-entity
      const { error: insertErr } = await (supabase as any).from('activities').insert(payload)
      if (insertErr) {
        const token = (await supabase.auth.getSession()).data.session?.access_token
        await fetch('/api/activities/insert-occurrence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({ occurrence: payload }),
        })
      }
    }
  }, [supabase])

  useEffect(() => {
    if (effectiveEntityId) {
      recoverMissingRecurrences(effectiveEntityId);
      (supabase as any).from('departments').select('*').eq('entity_id', effectiveEntityId).order('name')
        .then(({ data }: { data: Department[] | null }) => setDepartments(data ?? []))
    }
  }, [effectiveEntityId, recoverMissingRecurrences])

  const fetchActivities = useCallback(async () => {
    if (userDeptIds === null || !effectiveEntityId) return
    setLoading(true)
    let query = (supabase as any)
      .from('activities')
      .select(`*, responsible:responsible_id(id, full_name, avatar_url), delegated_to:delegated_to_id(id, full_name, avatar_url), activity_tags(tag_id, tags(*))`)
      .eq('entity_id', effectiveEntityId)

    if (userDeptIds.length > 0) {
      query = query.in('department_id', userDeptIds)
    } else if (userDeptIds.length === 0 && profile && profile.role !== 'super_admin' && profile.role !== 'admin') {
      query = query.eq('id', 'no-match')
    }

    if (selectedDept !== 'all') query = query.eq('department_id', selectedDept)
    if (filters.search) query = query.ilike('title', `%${filters.search}%`)
    if (filters.context) query = query.ilike('context', `%${filters.context}%`)
    if (filters.responsible_id) query = query.eq('responsible_id', filters.responsible_id)
    if (filters.status?.length) {
      query = query.in('status', filters.status)
    } else if (!showClosed && view !== 'kanban') {
      // Default: hide concluded and cancelled (Kanban shows every column)
      query = query.not('status', 'in', '("concluida","cancelada")')
    }
    if (filters.priority?.length) query = query.in('priority', filters.priority)
    if (filters.due_date_from) query = query.gte('due_date', filters.due_date_from)
    if (filters.due_date_to) query = query.lte('due_date', filters.due_date_to + 'T23:59:59')

    query = query.order('created_at', { ascending: false })

    const { data } = await query
    if (data) {
      let mapped = data.map((a: Record<string, unknown>) => ({
        ...a,
        tags: ((a.activity_tags as Array<{ tags: unknown }>) || []).map((at) => at.tags).filter(Boolean),
      })) as Activity[]

      if (filters.tag_ids?.length) {
        mapped = mapped.filter((a) => a.tags?.some((t) => filters.tag_ids!.includes(t.id)))
      }

      // Count closed for the badge (only when hidden)
      if (!showClosed && view !== 'kanban' && !filters.status?.length) {
        const closed = mapped.filter((a) => a.status === 'concluida' || a.status === 'cancelada')
        // closed won't appear in mapped since filtered server-side; fetch count separately
        const { count } = await (supabase as any)
          .from('activities')
          .select('id', { count: 'exact', head: true })
          .eq('entity_id', effectiveEntityId)
          .in('status', ['concluida', 'cancelada'])
        setClosedCount(count ?? 0)
      } else {
        setClosedCount(0)
      }

      // client-side sort
      mapped = mapped.sort((a, b) => {
        let cmp = 0
        if (sortKey === 'due_date') {
          cmp = (a.due_date || '9999') < (b.due_date || '9999') ? -1 : 1
        } else if (sortKey === 'priority') {
          cmp = (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9)
        } else if (sortKey === 'title') {
          cmp = a.title.localeCompare(b.title, 'pt-BR')
        } else {
          cmp = a.created_at < b.created_at ? -1 : 1
        }
        return sortAsc ? cmp : -cmp
      })

      setActivities(mapped)
    }
    setLoading(false)
  }, [filters, sortKey, sortAsc, showClosed, view, selectedDept, userDeptIds, profile, effectiveEntityId])

  useEffect(() => { fetchActivities() }, [fetchActivities])

  const canEdit = profile?.role === 'super_admin' || profile?.role === 'admin' || profile?.role === 'gestor' || profile?.role === 'editor'

  function parseQuickInput(raw: string): { title: string; due_date: string | null } {
    // Format: "15/10; Título" or "15/10/2026; Título"
    const parts = raw.split(';')
    if (parts.length < 2) return { title: raw.trim(), due_date: null }
    const datePart = parts[0].trim()
    const title = parts.slice(1).join(';').trim()
    const dateMatch = datePart.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/)
    if (!dateMatch) return { title: raw.trim(), due_date: null }
    const day = dateMatch[1].padStart(2, '0')
    const month = dateMatch[2].padStart(2, '0')
    const year = dateMatch[3] ?? new Date().getFullYear().toString()
    return { title, due_date: `${year}-${month}-${day}T09:00:00` }
  }

  async function handleQuickCreate(e: React.KeyboardEvent) {
    if (e.key !== 'Enter' || !quickTitle.trim() || !profile || !effectiveEntityId) return
    const parsed = parseQuickInput(quickTitle)
    // Se usuário não tem departamento no perfil e há departamentos cadastrados, pede escolha
    if (!profile.department_id && departments.length > 0) {
      setQuickPendingData(parsed)
      setQuickDeptId('')
      return
    }
    await doQuickInsert(parsed, profile.department_id || null)
  }

  async function doQuickInsert(parsed: { title: string; due_date: string | null }, deptId: string | null) {
    setQuickSaving(true)
    const { data: created, error } = await (supabase as any).from('activities').insert({
      title: parsed.title,
      due_date: parsed.due_date || undefined,
      entity_id: effectiveEntityId,
      department_id: deptId,
      created_by: profile!.id,
      status: 'pendente',
      priority: 'media',
      updated_at: new Date().toISOString(),
    }).select('id').single()
    if (created) await logHistory(created.id, 'created')
    if (!error) {
      toast.success('Atividade criada!', { description: parsed.due_date ? `${parsed.title} • ${parsed.due_date.split('T')[0].split('-').reverse().join('/')}` : parsed.title })
      setQuickTitle('')
      setQuickPendingData(null)
      setQuickDeptId('')
      fetchActivities()
    } else {
      toast.error('Erro ao criar atividade')
    }
    setQuickSaving(false)
  }

  const hasActiveFilters = filters.search || filters.context || filters.responsible_id ||
    filters.status?.length || filters.priority?.length || filters.due_date_from || filters.due_date_to || filters.tag_ids?.length

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900">Atividades</h1>
          <p className="text-gray-500 text-xs sm:text-sm mt-0.5">
            {loading ? '...' : `${activities.length} atividade${activities.length !== 1 ? 's' : ''} encontrada${activities.length !== 1 ? 's' : ''}`}
          </p>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <Button variant="outline" size="sm" className="rounded-xl gap-1.5 border-green-200 text-green-700 hover:bg-green-50 hidden sm:flex"
            onClick={() => import('@/lib/export').then(m => m.exportToExcel(activities))}>
            <FileSpreadsheet className="h-3.5 w-3.5" /><span className="hidden md:inline">Excel</span>
          </Button>
          <Button variant="outline" size="sm" className="rounded-xl gap-1.5 border-red-200 text-red-700 hover:bg-red-50 hidden sm:flex"
            onClick={() => import('@/lib/export').then(m => m.exportToPDF(activities))}>
            <FileText className="h-3.5 w-3.5" /><span className="hidden md:inline">PDF</span>
          </Button>
          {canEdit && (
            <Button asChild variant="outline" size="sm" className="rounded-xl gap-1.5 hidden sm:flex">
              <Link href="/activities/import">
                <Upload className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Importar</span>
              </Link>
            </Button>
          )}
          {canEdit && (
            <Button size="sm" className="rounded-xl" style={{ background: 'linear-gradient(135deg, #006494, #13293D)' }} onClick={() => setNewActivityModal(true)}>
              <Plus className="h-4 w-4 sm:mr-2" /><span className="hidden sm:inline">Nova Atividade</span>
            </Button>
          )}
        </div>
      </div>

      {/* Quick create */}
      {canEdit && (
        <>
          <div className="flex items-center gap-2 bg-white rounded-2xl border border-gray-100 px-4 py-3 shadow-sm">
            <Plus className="h-4 w-4 text-gray-300 shrink-0" />
            <Input
              ref={quickRef}
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              onKeyDown={handleQuickCreate}
              placeholder="Criação rápida — Ex: 15/10; Buscar Materiais — pressione Enter..."
              className="border-0 shadow-none focus-visible:ring-0 p-0 text-sm"
              disabled={quickSaving}
            />
            {quickSaving && <Loader2 className="h-4 w-4 animate-spin text-blue-600 shrink-0" />}
          </div>

          {/* Seletor inline de departamento para criação rápida */}
          {quickPendingData && (
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-3 space-y-2">
              <p className="text-xs font-semibold text-indigo-700 uppercase tracking-wide flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5" />
                Qual departamento para &quot;{quickPendingData.title}&quot;?
              </p>
              <div className="flex flex-wrap gap-2">
                {departments.map((d) => (
                  <button
                    key={d.id}
                    onClick={() => setQuickDeptId(d.id)}
                    className={cn(
                      'text-xs font-medium px-3 py-1.5 rounded-full border transition-all',
                      quickDeptId === d.id
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-white border-gray-200 text-gray-700 hover:border-indigo-400 hover:text-indigo-600'
                    )}
                  >
                    {d.name}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={() => quickDeptId && doQuickInsert(quickPendingData, quickDeptId)}
                  disabled={!quickDeptId || quickSaving}
                  className="text-xs font-semibold px-4 py-1.5 rounded-lg bg-indigo-600 text-white disabled:opacity-40 hover:bg-indigo-700 transition-colors"
                >
                  {quickSaving ? 'Criando…' : 'Criar atividade'}
                </button>
                <button
                  onClick={() => { setQuickPendingData(null); setQuickDeptId('') }}
                  className="text-xs text-gray-500 hover:text-gray-700"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-2">
        <ActivityFiltersBar filters={filters} onChange={setFilters} entityId={effectiveEntityId || undefined} />
        <div className="flex items-center gap-2 flex-wrap">
          {departments.length > 0 && (
            <div className="flex items-center gap-1.5 bg-white border border-gray-200 rounded-xl px-3 py-1.5">
              <Layers className="h-3.5 w-3.5 text-purple-500 shrink-0" />
              <Select value={selectedDept} onValueChange={setSelectedDept}>
                <SelectTrigger className="border-0 shadow-none h-auto p-0 text-xs font-medium text-gray-600 w-32 focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os departamentos</SelectItem>
                  {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <ResponsibleFilter
            entityId={effectiveEntityId}
            value={filters.responsible_id || 'all'}
            onChange={(v) => setFilters(f => ({ ...f, responsible_id: v === 'all' ? undefined : v }))}
          />

          {!filters.status?.length && view !== 'kanban' && (
            <button
              onClick={() => setShowClosed(v => !v)}
              className={cn(
                'flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-xl border transition-colors shrink-0',
                showClosed
                  ? 'bg-gray-100 border-gray-300 text-gray-700'
                  : 'bg-white border-gray-200 text-gray-500 hover:text-gray-700 hover:border-gray-300'
              )}
            >
              {showClosed ? 'Ocultar encerradas' : (
                <>
                  Mostrar encerradas
                  {closedCount > 0 && (
                    <span className="bg-gray-200 text-gray-600 text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none">
                      {closedCount}
                    </span>
                  )}
                </>
              )}
            </button>
          )}

          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            {/* Sort */}
            <div className="flex items-center gap-1.5 bg-white rounded-xl border border-gray-200 px-2 sm:px-3 py-2">
              <ArrowUpDown className="h-3.5 w-3.5 text-gray-400" />
              <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
                <SelectTrigger className="border-0 shadow-none h-auto p-0 text-xs font-medium text-gray-600 w-24 sm:w-28 focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="created_at">Mais recentes</SelectItem>
                  <SelectItem value="due_date">Vencimento</SelectItem>
                  <SelectItem value="priority">Prioridade</SelectItem>
                  <SelectItem value="title">Título A-Z</SelectItem>
                </SelectContent>
              </Select>
              <button
                onClick={() => setSortAsc(v => !v)}
                className="text-xs text-gray-400 hover:text-gray-700 font-mono"
                title={sortAsc ? 'Crescente' : 'Decrescente'}
              >
                {sortAsc ? '↑' : '↓'}
              </button>
            </div>

            {/* View toggle */}
            <div className="flex bg-white rounded-xl border border-gray-200 p-1">
              <button
                onClick={() => setView('list')}
                className={cn('p-1.5 rounded-lg transition-colors', view === 'list' ? 'bg-blue-100 text-blue-800' : 'text-gray-400 hover:text-gray-600')}
                title="Lista"
              >
                <LayoutList className="h-4 w-4" />
              </button>
              <button
                onClick={() => setView('kanban')}
                className={cn('p-1.5 rounded-lg transition-colors', view === 'kanban' ? 'bg-blue-100 text-blue-800' : 'text-gray-400 hover:text-gray-600')}
                title="Kanban"
              >
                <KanbanSquare className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-xl" />)}</div>
      ) : activities.length === 0 && view !== 'kanban' ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-12 text-center">
          <p className="text-gray-500">Nenhuma atividade encontrada</p>
          {hasActiveFilters && (
            <button onClick={() => setFilters({})} className="text-xs text-blue-700 underline mt-2">Limpar filtros</button>
          )}
          {canEdit && (
            <Button asChild size="sm" className="mt-4">
              <Link href="/activities/new"><Plus className="h-4 w-4 mr-1" />Criar primeira atividade</Link>
            </Button>
          )}
        </div>
      ) : view === 'kanban' ? (
        <ActivityKanban
          activities={activities}
          canEdit={canEdit}
          departments={userDeptIds && userDeptIds.length > 0 ? departments.filter(d => userDeptIds.includes(d.id)) : departments}
          defaultDepartmentId={profile?.department_id}
          entityId={effectiveEntityId || ''}
          userId={profile?.id || ''}
          responsibleId={filters.responsible_id}
          onUpdate={fetchActivities}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {activities.map((activity) => (
            <ActivityCard key={activity.id} activity={activity} canEdit={canEdit} onUpdate={fetchActivities} />
          ))}
        </div>
      )}

      {newActivityModal && profile && (
        <div className="fixed inset-0 z-[9999] flex items-start justify-center bg-black/50 overflow-y-auto py-6 px-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl">
            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900">Nova Atividade</h2>
              <button onClick={() => setNewActivityModal(false)} className="text-gray-400 hover:text-gray-600 transition-colors">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="px-6 pb-2">
              <ActivityForm
                entityId={effectiveEntityId || profile.entity_id || ''}
                userId={profile.id}
                userDepartmentId={profile.department_id}
                userRole={profile.role}
                onSuccess={() => { setNewActivityModal(false); fetchActivities() }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
