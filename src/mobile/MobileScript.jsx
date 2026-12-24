// Экран «Сценарист».
//
// Два шага внутри одной вкладки: постановка и сценарий. Переход это смена
// состояния, а не маршрут, потому что бриф между ними общий и терять его при
// возврате нельзя.

import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import {
  fetchScripts, fetchVersions, createScript, addVersion, deleteScript,
  generateScript, reviseScript, toContentPlan, toShoots,
  FORMAT_LABEL, GOAL_LABEL,
} from '../lib/aiScript'
import { loadDraft, saveDraft } from './scriptDraft'
import { fetchAvatars, knownAvatars } from '../lib/instagram'
import { duties } from '../lib/packages'
import HomeSheet from './HomeSheet'
import ScriptBrief from './ScriptBrief'
import ScriptView from './ScriptView'
import { useTopColor, Avatar, Note } from './Screen'
import { useToast } from './ui'
import { dayMonth, cap } from './words'
import './home.css'

export default function MobileScript() {
  useTopColor()
  const { profile } = useProfile()
  const [toast, flash] = useToast()

  const [draft, setDraftState] = useState(loadDraft)
  const [clients, setClients] = useState([])
  const [logos, setLogos] = useState(knownAvatars)
  const [params, setParams] = useSearchParams()
  const [step, setStep] = useState('brief')      // brief | script
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const [scriptId, setScriptId] = useState(null)
  const [script, setScript] = useState(null)     // { title, lines }
  const [version, setVersion] = useState(1)
  const [versions, setVersions] = useState([])
  const [exporting, setExporting] = useState(false)

  const [recent, setRecent] = useState([])
  const [recentOpen, setRecentOpen] = useState(false)
  const [killing, setKilling] = useState(null) // какой сценарий просят удалить

  /* ── Данные ─────────────────────────────────────────────────────────── */

  useEffect(() => {
    supabase
      .from('clients')
      .select('id, name, package, smm_id, operator_id, instagram_account_id, brief, brief_data')
      .eq('is_active', true)
      .order('number')
      .then(({ data }) => {
        setClients(data || [])
        fetchAvatars((data || []).filter(c => c.instagram_account_id).map(c => c.id)).then(setLogos)
      })
  }, [])

  const loadRecent = useCallback(async () => {
    const { data } = await fetchScripts()
    setRecent(data)
  }, [])

  useEffect(() => { loadRecent() }, [loadRecent])

  // Сотрудник ведёт своих клиентов: показывать ему все пятнадцать незачем.
  const isAdmin = profile?.role === 'admin'
  const myClients = isAdmin
    ? clients
    : profile?.employee_id
      ? clients.filter(c => duties(c, profile.employee_id).any)
      : clients

  const client = clients.find(c => c.id === draft.clientId) || null

  // Черновик пишется на каждое изменение: постановка это единственное, что
  // человек набирает руками, и терять её при уходе с вкладки нельзя.
  const setDraft = useCallback(next => {
    setDraftState(next)
    saveDraft(next)
  }, [])

  // Из карточки клиента приходит и он сам.
  const wanted = params.get('client')
  useEffect(() => {
    if (!wanted) return
    setDraftState(d => { const next = { ...d, clientId: wanted }; saveDraft(next); return next })
    setParams({}, { replace: true })
  }, [wanted, setParams])

  /* ── Действия ───────────────────────────────────────────────────────── */

  async function generate() {
    if (busy) return
    if (navigator.onLine === false) { flash('Нет сети, черновик сохранён'); return }

    setBusy(true)
    setError(null)
    setScript(null)
    setScriptId(null)
    setVersion(1)
    setVersions([])
    setStep('script')

    const { script: result, error: err } = await generateScript(draft)

    if (err) {
      setBusy(false)
      setError(err)
      setStep('brief')
      return
    }

    setScript(result)

    // Сохраняем сразу: сценарий уже написан и оплачен, терять его из-за
    // закрытой вкладки нельзя.
    const { data: row, error: saveErr } = await createScript(draft, result)
    setBusy(false)

    if (saveErr) { flash('Сценарий не сохранился, скопируйте его'); return }
    setScriptId(row.id)
    setVersions([{ version: 1, title: result.title, lines: result.lines, instruction: null, created_at: new Date().toISOString() }])
    loadRecent()
  }

  // Правка это новая версия, а не замена текущей: к любой можно вернуться,
  // и «было лучше» должно иметь куда откатиться.
  async function revise(instruction) {
    if (busy || !script) return
    setBusy(true)
    setError(null)

    const next = version + 1
    const { script: result, error: err } = await reviseScript(draft, script, instruction)

    if (err) { setBusy(false); setError(err); return }

    setScript(result)
    setVersion(next)

    if (scriptId) {
      const { error: saveErr } = await addVersion(scriptId, next, result, instruction)
      if (saveErr) flash('Версия не сохранилась')
      const { data } = await fetchVersions(scriptId)
      setVersions(data)
      loadRecent()
    }
    setBusy(false)
  }

  function pickVersion(v) {
    setScript({ title: v.title, lines: v.lines })
    setVersion(v.version)
  }

  // Подстановка уточнения правится на месте и в базу не уходит: это не новая
  // версия, а заполнение пропуска, и плодить ради него запись в истории значит
  // засорять список версий.
  function fillGap(lineIndex, label, value) {
    setScript(s => {
      const lines = s.lines.map((l, i) => {
        if (i !== lineIndex) return l
        return {
          ...l,
          text: l.text.split('[[' + label + ']]').join(value),
          gaps: (l.gaps || []).filter(g => g !== label),
        }
      })
      return { ...s, lines }
    })
    flash('Подставлено')
  }

  // Порядок и состав реплик правятся на месте, кроме «переписать»: она уходит
  // в модель и становится новой версией.
  function lineAction(index, action) {
    if (action === 'rewrite') {
      const line = script?.lines?.[index]
      if (line) revise(`Перепиши только реплику с ролью ${line.role}, которая начинается словами «${line.text.slice(0, 40)}». Остальные оставь дословно.`)
      return
    }

    setScript(s => {
      const lines = [...s.lines]
      if (action === 'delete') lines.splice(index, 1)
      if (action === 'up' && index > 0) lines.splice(index - 1, 0, lines.splice(index, 1)[0])
      if (action === 'down' && index < lines.length - 1) lines.splice(index + 1, 0, lines.splice(index, 1)[0])

      // Таймкоды пересобираем встык: после переноса или удаления прежние
      // границы показывали бы разрыв или наложение.
      let cursor = 0
      for (const l of lines) {
        const span = Math.max(1, l.to - l.from)
        l.from = cursor
        l.to = cursor + span
        cursor = l.to
      }
      return { ...s, lines }
    })
  }

  async function exportTo(where) {
    if (!script || exporting) return
    setExporting(true)
    const { date, error: err } = where === 'plan'
      ? await toContentPlan(draft, script)
      : await toShoots(draft, script)
    setExporting(false)

    if (err) { flash('Не удалось: ' + err.message.slice(0, 80)); return }
    flash(where === 'plan' ? `Пост добавлен на ${dayMonth(date)}` : `Съёмка поставлена на ${dayMonth(date)}`)
  }

  async function openScript(item) {
    setRecentOpen(false)
    setBusy(true)
    setError(null)

    const { data: list } = await fetchVersions(item.id)
    const latest = list[0]
    setBusy(false)
    if (!latest) { flash('Версии не нашлись'); return }

    setDraft({
      clientId: item.client_id,
      format: item.format,
      goal: item.goal,
      durationSec: item.duration_sec,
      topic: item.topic,
    })
    setScriptId(item.id)
    setVersions(list)
    setScript({ title: latest.title, lines: latest.lines })
    setVersion(latest.version)
    setStep('script')
  }

  async function removeScript(id) {
    setKilling(null)
    const { error: err } = await deleteScript(id)
    if (err) { flash(err.message); return }
    setRecent(rs => rs.filter(r => r.id !== id))
    if (scriptId === id) { setScriptId(null); setScript(null); setStep('brief') }
  }

  async function copy(text, message) {
    try {
      await navigator.clipboard.writeText(text)
      flash(message || 'Скопировано')
    } catch {
      flash('Не удалось скопировать')
    }
  }

  /* ── Разметка ───────────────────────────────────────────────────────── */

  return (
    <div className="nh">
      {step === 'brief' ? (
        <ScriptBrief
          draft={draft}
          setDraft={setDraft}
          clients={myClients}
          client={client}
          logos={logos}
          busy={busy}
          error={error}
          hasScript={Boolean(script)}
          onOpenRecent={() => { setKilling(null); setRecentOpen(true) }}
          onGenerate={generate}
          onBackToScript={() => setStep('script')}
        />
      ) : (
        <ScriptView
          brief={draft}
          client={client}
          logo={logos[draft.clientId]}
          script={script}
          version={version}
          versions={versions}
          busy={busy}
          exporting={exporting}
          error={error}
          onDismissError={() => setError(null)}
          onBack={() => setStep('brief')}
          onCopy={copy}
          onRevise={revise}
          onPickVersion={pickVersion}
          onFillGap={fillGap}
          onLineAction={lineAction}
          onToContentPlan={() => exportTo('plan')}
          onToShoots={() => exportTo('shoots')}
        />
      )}

      {recentOpen && (
        <HomeSheet title="Последние сценарии" onClose={() => setRecentOpen(false)} cross>
          <div className="nh-lines nh-recent">
            {recent.map(item => {
              const c = clients.find(x => x.id === item.client_id)
              return (
                <div key={item.id}>
                  <button className="open" onClick={() => openScript(item)}>
                    <Avatar name={c?.name} src={logos[item.client_id]} />
                    <span className="txt"><strong>{item.title || item.topic}</strong><span>{[c?.name, cap(FORMAT_LABEL[item.format]), cap(GOAL_LABEL[item.goal])].filter(Boolean).join(', ')}</span></span>
                  </button>
                  {killing === item.id
                    ? <button className="kill" onClick={() => removeScript(item.id)}>Удалить?</button>
                    : <button className="kill" aria-label="Удалить сценарий" onClick={() => setKilling(item.id)}><Trash2 size={18} strokeWidth={1.6} /></button>}
                </div>
              )
            })}
          </div>
          {recent.length === 0 && <p className="nh-lead" style={{ marginTop: 14 }}>Сценариев пока нет. Заполните задание и нажмите «Написать сценарий».</p>}
        </HomeSheet>
      )}

      <Note text={toast} />
    </div>
  )
}
