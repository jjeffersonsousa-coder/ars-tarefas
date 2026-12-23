'use client'

import { useState } from 'react'
import { Activity, ActivityHistory as ActivityHistoryType, ChecklistItem, UserRole } from '@/lib/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Separator } from '@/components/ui/separator'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  PRIORITY_LABELS,
  PRIORITY_COLORS,
  STATUS_LABELS,
  STATUS_COLORS,
} from '@/lib/types'
import { formatDate, formatDateTime, getInitials, cn } from '@/lib/utils'
import { Calendar, Clock, User, UserCheck, Edit, ArrowLeft, RefreshCw, Pencil, Check, X, Share2, CheckCheck, Link2, Trash2, ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import Link from 'next/link'
import { Checklist } from './checklist'
import { ActivityHistoryLog } from './activity-history'
import { RichEditor } from '@/components/ui/rich-editor'
import { createClient } from '@/lib/supabase/client'
import { logHistory } from '@/lib/history'
import { toast } from 'sonner'

interface ActivityDetailProps {
  activity: Activity
  history: ActivityHistoryType[]
  checklistItems: ChecklistItem[]
  userRole: UserRole
  currentUserId: string
}

export function ActivityDetail({
  activity,
  history,
  checklistItems,
  userRole,
  currentUserId,
}: ActivityDetailProps) {
  const canEdit = ['super_admin', 'admin', 'gestor', 'editor'].includes(userRole)
  const canDelete = ['super_admin', 'admin'].includes(userRole)
  const supabase = createClient()
  const [notes, setNotes] = useState(activity.rich_notes ?? '')
  const [editingNotes, setEditingNotes] = useState(false)
  const [savingNotes, setSavingNotes] = useState(false)
  const [shareToken, setShareToken] = useState<string | null>((activity as any).share_token ?? null)
  const [sharing, setSharing] = useState(false)
  const [copied, setCopied] = useState(false)
  const [currentStatus, setCurrentStatus] = useState(activity.status)
  const [completingStatus, setCompletingStatus] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)

  async function shareActivity() {
    setSharing(true)
    let token = shareToken
    if (!token) {
      token = crypto.randomUUID()
      const { error } = await (supabase as any)
        .from('activities')
        .update({ share_token: token })
        .eq('id', activity.id)
      if (error) { toast.error('Erro ao gerar link'); setSharing(false); return }
      setShareToken(token)
    }
    const url = `${window.location.origin}/share/${token}`
    await navigator.clipboard.writeText(url)
    setCopied(true)
    toast.success('Link copiado!')
    setTimeout(() => setCopied(false), 3000)
    setSharing(false)
  }

  async function removeShare() {
    const { error } = await (supabase as any)
      .from('activities')
      .update({ share_token: null })
      .eq('id', activity.id)
    if (error) { toast.error('Erro ao remover link'); return }
    setShareToken(null)
    toast.success('Link de compartilhamento removido.')
  }

  async function toggleComplete() {
    setCompletingStatus(true)
    const newStatus = currentStatus === 'concluida' ? 'pendente' : 'concluida'
    const { error } = await supabase
      .from('activities')
      .update({ status: newStatus, updated_at: new Date().toISOString() })
      .eq('id', activity.id)
    if (error) toast.error('Erro ao atualizar status')
    else {
      await logHistory(activity.id, 'status', currentStatus, newStatus)
      setCurrentStatus(newStatus)
      toast.success(newStatus === 'concluida' ? 'Atividade concluída!' : 'Atividade reaberta.')
    }
    setCompletingStatus(false)
  }

  async function deleteActivity() {
    setDeleting(true)
    const { error } = await supabase
      .from('activities')
      .delete()
      .eq('id', activity.id)
    if (error) {
      toast.error('Erro ao excluir atividade')
      setDeleting(false)
    } else {
      toast.success('Atividade excluída.')
      window.location.href = '/activities'
    }
  }

  async function saveNotes() {
    setSavingNotes(true)
    const { error } = await supabase
      .from('activities')
      .update({ rich_notes: notes || null, updated_at: new Date().toISOString() })
      .eq('id', activity.id)
    if (error) toast.error('Erro ao salvar nota')
    else { await logHistory(activity.id, 'rich_notes'); toast.success('Nota salva!'); setEditingNotes(false) }
    setSavingNotes(false)
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/activities">
            <ArrowLeft className="h-4 w-4 mr-1" />
            Voltar
          </Link>
        </Button>
      </div>

      <div className="bg-white rounded-lg border p-4 sm:p-6">
        <div className="flex flex-col gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center flex-wrap gap-2 mb-2">
              <Badge className={cn('border text-xs', PRIORITY_COLORS[activity.priority])}>
                {PRIORITY_LABELS[activity.priority]}
              </Badge>
              <Badge className={cn('border text-xs', STATUS_COLORS[currentStatus])}>
                {STATUS_LABELS[currentStatus]}
              </Badge>
              {activity.is_recurring && (
                <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-600 border border-indigo-200">
                  <RefreshCw className="h-3 w-3" />
                  {activity.recurrence_type === 'daily' ? 'Diária' : activity.recurrence_type === 'weekly' ? 'Semanal' : activity.recurrence_type === 'monthly' ? 'Mensal' : 'Anual'}
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-2xl font-bold text-gray-900 break-words">{activity.title}</h1>
            {activity.context && (
              <p className="text-sm text-indigo-600 mt-1 font-medium">{activity.context}</p>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {shareToken ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="border-green-300 text-green-700 hover:bg-green-50 gap-1.5">
                    {copied
                      ? <><CheckCheck className="h-3.5 w-3.5" />Copiado!</>
                      : <><Link2 className="h-3.5 w-3.5" />Link ativo<ChevronDown className="h-3 w-3 opacity-60" /></>
                    }
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onClick={shareActivity} className="gap-2 cursor-pointer">
                    <Link2 className="h-4 w-4 text-gray-500" />
                    Copiar link
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={removeShare} className="gap-2 cursor-pointer text-red-600 focus:text-red-600">
                    <Trash2 className="h-4 w-4" />
                    Remover link
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button variant="outline" size="sm" onClick={shareActivity} disabled={sharing}>
                {copied
                  ? <><CheckCheck className="h-4 w-4 mr-1 text-green-600" /><span className="text-green-600">Copiado!</span></>
                  : <><Share2 className="h-4 w-4 mr-1" />Compartilhar</>
                }
              </Button>
            )}
            {canEdit && currentStatus !== 'cancelada' && (
              <Button
                size="sm"
                variant={currentStatus === 'concluida' ? 'outline' : 'default'}
                onClick={toggleComplete}
                disabled={completingStatus}
                className={cn(
                  'gap-1.5',
                  currentStatus === 'concluida'
                    ? 'border-green-300 text-green-700 hover:bg-green-50'
                    : 'bg-green-600 hover:bg-green-700 text-white'
                )}
              >
                <Check className="h-4 w-4" />
                {currentStatus === 'concluida' ? 'Concluída' : 'Concluir'}
              </Button>
            )}
            {canEdit && (
              <Button asChild size="sm">
                <Link href={`/activities/${activity.id}/edit`}>
                  <Edit className="h-4 w-4 mr-1" />
                  Editar
                </Link>
              </Button>
            )}
            {canDelete && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowDeleteConfirm(true)}
                className="border-red-300 text-red-600 hover:bg-red-50 gap-1.5"
              >
                <Trash2 className="h-4 w-4" />
                Excluir
              </Button>
            )}
          </div>
        </div>

        {showDeleteConfirm && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm space-y-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold text-gray-900">Excluir atividade</h2>
                <p className="text-sm text-gray-500">
                  Tem certeza que deseja excluir <span className="font-medium text-gray-700">&quot;{activity.title}&quot;</span>? Esta ação não pode ser desfeita.
                </p>
              </div>
              <div className="flex gap-3 justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowDeleteConfirm(false)}
                  disabled={deleting}
                >
                  Cancelar
                </Button>
                <Button
                  size="sm"
                  onClick={deleteActivity}
                  disabled={deleting}
                  className="bg-red-600 hover:bg-red-700 text-white gap-1.5"
                >
                  <Trash2 className="h-4 w-4" />
                  {deleting ? 'Excluindo...' : 'Excluir'}
                </Button>
              </div>
            </div>
          </div>
        )}

        {activity.description && (
          <p className="text-gray-700 mt-4 text-sm leading-relaxed">{activity.description}</p>
        )}

        <Separator className="my-4" />

        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {activity.start_date && (
            <div>
              <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
                <Calendar className="h-3 w-3" /> Início
              </p>
              <p className="text-sm font-medium text-gray-800">{formatDate(activity.start_date)}</p>
            </div>
          )}
          <div>
            <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
              <Calendar className="h-3 w-3" /> {activity.start_date ? 'Término' : 'Vencimento'}
            </p>
            <p className="text-sm font-medium text-gray-800">
              {formatDate(activity.due_date)}
            </p>
          </div>
          <div>
            <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
              <Clock className="h-3 w-3" /> Follow-up
            </p>
            <p className="text-sm font-medium text-gray-800">
              {formatDate(activity.follow_up_date)}
            </p>
          </div>
          <div>
            <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
              <User className="h-3 w-3" /> Responsável
            </p>
            {activity.responsible ? (
              <div className="flex items-center gap-1">
                <Avatar className="h-5 w-5">
                  {activity.responsible.avatar_url && <AvatarFallback>{getInitials(activity.responsible.full_name)}</AvatarFallback>}
                  <AvatarFallback className="bg-indigo-100 text-indigo-700 text-xs">
                    {getInitials(activity.responsible.full_name)}
                  </AvatarFallback>
                </Avatar>
                <span className="text-sm font-medium text-gray-800">
                  {activity.responsible.full_name}
                </span>
              </div>
            ) : (
              <p className="text-sm text-gray-400">—</p>
            )}
          </div>
          <div>
            <p className="text-xs text-gray-500 mb-1 flex items-center gap-1">
              <UserCheck className="h-3 w-3" /> Delegado para
            </p>
            {activity.delegated_to ? (
              <div className="flex items-center gap-1">
                <Avatar className="h-5 w-5">
                  <AvatarFallback className="bg-blue-100 text-blue-800 text-xs">
                    {getInitials(activity.delegated_to.full_name)}
                  </AvatarFallback>
                </Avatar>
                <span className="text-sm font-medium text-gray-800">
                  {activity.delegated_to.full_name}
                </span>
              </div>
            ) : (
              <p className="text-sm text-gray-400">—</p>
            )}
          </div>
        </div>

        {activity.tags && activity.tags.length > 0 && (
          <div className="mt-4">
            <p className="text-xs text-gray-500 mb-2">Etiquetas</p>
            <div className="flex flex-wrap gap-1">
              {activity.tags.map((tag) => (
                <span
                  key={tag.id}
                  className="text-xs px-2.5 py-1 rounded-full text-white font-medium"
                  style={{ backgroundColor: tag.color }}
                >
                  {tag.name}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="mt-4 text-xs text-gray-400 flex gap-4">
          <span>Criado em {formatDateTime(activity.created_at)}</span>
          <span>Atualizado em {formatDateTime(activity.updated_at)}</span>
        </div>
      </div>

      <Tabs defaultValue="checklist">
        <TabsList>
          <TabsTrigger value="checklist">
            Checklist ({checklistItems.filter((i) => i.completed).length}/{checklistItems.length})
          </TabsTrigger>
          <TabsTrigger value="notes">Notas</TabsTrigger>
          <TabsTrigger value="history">Histórico ({history.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="checklist">
          <div className="bg-white rounded-lg border p-6">
            <Checklist
              activityId={activity.id}
              items={checklistItems}
              canEdit={canEdit}
            />
          </div>
        </TabsContent>

        <TabsContent value="notes">
          <div className="bg-white rounded-lg border p-6 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-gray-400 font-medium">Notas</span>
              {editingNotes && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={saveNotes}
                    disabled={savingNotes}
                    className="flex items-center gap-1 text-xs font-medium text-green-600 hover:text-green-700 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Salvar
                  </button>
                  <button
                    onClick={() => { setEditingNotes(false); setNotes(activity.rich_notes ?? '') }}
                    className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600"
                  >
                    <X className="h-3.5 w-3.5" />
                    Cancelar
                  </button>
                </div>
              )}
            </div>

            {editingNotes ? (
              <RichEditor value={notes} onChange={setNotes} placeholder="Escreva suas notas aqui..." minHeight="180px" />
            ) : notes ? (
              <div
                onClick={() => canEdit && setEditingNotes(true)}
                className={cn(
                  'prose prose-sm max-w-none text-gray-700 rounded-lg transition-colors',
                  '[&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-2',
                  '[&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-2',
                  '[&_li]:my-0.5',
                  '[&_p]:my-1 [&_p]:leading-relaxed',
                  '[&_strong]:font-semibold',
                  '[&_em]:italic',
                  '[&_h1]:text-lg [&_h1]:font-bold [&_h1]:mt-3 [&_h1]:mb-1',
                  '[&_h2]:text-base [&_h2]:font-bold [&_h2]:mt-3 [&_h2]:mb-1',
                  '[&_h3]:text-sm [&_h3]:font-bold [&_h3]:mt-2 [&_h3]:mb-0.5',
                  '[&_br]:block',
                  canEdit && 'cursor-pointer hover:bg-gray-50 p-3 -mx-3 rounded-lg group relative',
                )}
                dangerouslySetInnerHTML={{ __html: notes }}
              />
            ) : (
              <button
                onClick={() => canEdit && setEditingNotes(true)}
                className={cn('w-full text-sm text-gray-400 text-center py-8 rounded-lg border-2 border-dashed border-gray-100 transition-colors', canEdit && 'hover:border-blue-200 hover:text-blue-500 cursor-pointer')}
              >
                {canEdit ? '+ Clique para adicionar uma nota' : 'Nenhuma nota adicionada'}
              </button>
            )}
            {canEdit && notes && !editingNotes && (
              <p className="text-[11px] text-gray-300 text-right">Clique na nota para editar</p>
            )}
          </div>
        </TabsContent>

        <TabsContent value="history">
          <div className="bg-white rounded-lg border p-6">
            <ActivityHistoryLog history={history} />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
