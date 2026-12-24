// Сценарист, шаг второй: прочитать, поправить и отправить в работу.
//
// Реплики стоят отдельными блоками: каждую можно скопировать, переписать,
// подвинуть или убрать. Правки всего текста внизу, под сценарием.

import { useState } from 'react'
import { ArrowUp, Camera, ChevronLeft, Copy, Ellipsis, FileText } from 'lucide-react'
import { roleLabel, FORMAT_LABEL, GOAL_LABEL, mmss, splitGaps, plainLine, estimateSec, gapCount, renderScriptText } from '../lib/aiScript'
import HomeSheet from './HomeSheet'
import { Avatar } from './Screen'
import { plural, cap } from './words'

const FIXES = ['короче', 'другой хук', 'проще', 'жёстче', 'добавить цифры', 'убрать канцелярит', 'под сторис']

export default function ScriptView({
  brief, client, logo, script, version, versions, busy, exporting, error, onDismissError,
  onBack, onCopy, onRevise, onPickVersion, onFillGap, onLineAction, onToContentPlan, onToShoots,
}) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false) // список версий
  const [line, setLine] = useState(null) // у какой реплики открыто меню
  const [gap, setGap] = useState(null) // { line, label, value }

  const lines = script?.lines || []
  const seconds = estimateSec(lines)
  const gaps = gapCount(lines)
  // Больше чем на пятую часть от заказанного: в ролик такой текст не влезет.
  const off = lines.length > 0 && brief.durationSec > 0 && Math.abs(seconds - brief.durationSec) / brief.durationSec > 0.2
  const locked = busy || exporting

  const send = value => {
    if (!value.trim() || locked) return
    setText('')
    onRevise(value.trim())
  }
  const act = action => { onLineAction(line, action); setLine(null) }

  return (
    <>
      <header className="nh-top">
        <button className="nh-look" aria-label="Назад к заданию" onClick={onBack}><ChevronLeft size={21} strokeWidth={1.7} /></button>
        <div><h1>Сценарий</h1><p>{cap(FORMAT_LABEL[brief.format])}, {GOAL_LABEL[brief.goal]?.toLowerCase()}, {brief.durationSec} сек</p></div>
        <button className="nh-look" aria-label="Скопировать весь сценарий" disabled={locked || !lines.length} onClick={() => onCopy(renderScriptText(script?.title, lines), 'Сценарий скопирован')}><Copy size={18} strokeWidth={1.6} /></button>
      </header>

      {error && <div className="nh-card nh-note" role="alert"><span className="miss">Правка не применена: {error}</span> <button className="nh-more" onClick={onDismissError}>Скрыть</button></div>}

      <section className="nh-card nh-script" aria-busy={busy}>
        <header>
          <Avatar name={client?.name} src={logo} />
          <span className="txt two"><strong>{script?.title || (busy ? 'Пишем сценарий' : 'Сценарий')}</strong><span>{client?.name}{lines.length > 0 && <>, <em className={off ? 'up' : ''}>около {seconds} сек</em></>}</span></span>
          {versions.length > 1 && <button className="ver" disabled={locked} onClick={() => setOpen(true)}>Версия {version}</button>}
        </header>
        {busy && !lines.length && <div className="wait" role="status" aria-label="Пишем сценарий"><i /><i /><i /><i /></div>}
        {lines.map((l, i) => (
          <div key={i} className={`say${busy ? ' dim' : ''}`}>
            <div><b>{cap(roleLabel(l.role))}</b><span>{mmss(l.from)}–{mmss(l.to)}</span><button aria-label={`Действия с репликой ${i + 1}`} disabled={locked} onClick={() => setLine(i)}><Ellipsis size={20} strokeWidth={1.7} /></button></div>
            <p>{splitGaps(l.text).map((part, n) => (part.gap
              ? <button key={n} className="gap" onClick={() => setGap({ line: i, label: part.text, value: '' })}>{part.text}</button>
              : <span key={n}>{part.text}</span>))}</p>
          </div>
        ))}
        {gaps > 0 && <p className="ask">Спросить у клиента: {gaps} {plural(gaps, 'уточнение', 'уточнения', 'уточнений')}. Нажмите на выделенное слово, чтобы подставить ответ.</p>}
      </section>

      <section>
        <div className="nh-head"><h2>Поправить</h2>{busy && lines.length > 0 && <span>Пишем новую версию</span>}</div>
        <div className="nh-crew">{FIXES.map(f => <button key={f} disabled={locked || !lines.length} onClick={() => send(f)}>{cap(f)}</button>)}</div>
        <form className="nh-send" onSubmit={e => { e.preventDefault(); send(text) }}>
          <input className="nh-in" aria-label="Что поправить" value={text} disabled={locked || !lines.length} onChange={e => setText(e.target.value)} placeholder="Или своими словами" />
          <button aria-label="Отправить правку" disabled={locked || !text.trim()}><ArrowUp size={20} strokeWidth={2} /></button>
        </form>
      </section>

      <section>
        <div className="nh-head"><h2>В работу</h2></div>
        <div className="nh-duo" style={{ marginTop: 0 }}>
          <button className="nh-card" disabled={locked || !lines.length} onClick={onToContentPlan}><FileText size={19} strokeWidth={1.6} />В контент-план</button>
          <button className="nh-card" disabled={locked || !lines.length} onClick={onToShoots}><Camera size={19} strokeWidth={1.6} />В съёмки</button>
        </div>
        <p className="nh-lead tail">Встанет на ближайший свободный день клиента, текст сохранится в заметках.</p>
      </section>

      {open && (
        <HomeSheet title="Версии" onClose={() => setOpen(false)} cross>
          <div className="nh-who">
            {versions.map(v => (
              <button key={v.version} aria-current={v.version === version || undefined} onClick={() => { onPickVersion(v); setOpen(false) }}>
                <span className="txt"><strong>Версия {v.version}</strong><span>{v.instruction ? cap(v.instruction) : 'Первая'}</span></span>
                {v.version === version && <small className="miss">Открыта</small>}
              </button>
            ))}
          </div>
        </HomeSheet>
      )}

      {line !== null && lines[line] && (
        <HomeSheet title={cap(roleLabel(lines[line].role))} onClose={() => setLine(null)} cross>
          <div className="nh-who">
            <button onClick={() => { onCopy(plainLine(lines[line].text), 'Реплика скопирована'); setLine(null) }}><strong>Скопировать</strong></button>
            <button onClick={() => act('rewrite')}><strong>Переписать только её</strong></button>
            {line > 0 && <button onClick={() => act('up')}><strong>Поднять выше</strong></button>}
            {line < lines.length - 1 && <button onClick={() => act('down')}><strong>Опустить ниже</strong></button>}
            <button className="bad" onClick={() => act('delete')}><strong>Удалить</strong></button>
          </div>
        </HomeSheet>
      )}

      {gap && (
        <HomeSheet title="Уточнение" onClose={() => setGap(null)} cross>
          <form onSubmit={e => { e.preventDefault(); onFillGap(gap.line, gap.label, gap.value.trim()); setGap(null) }}>
            <p className="nh-lead">{gap.label}</p>
            <input className="nh-in" autoFocus aria-label={gap.label} value={gap.value} onChange={e => setGap({ ...gap, value: e.target.value })} placeholder="Что подставить в текст" />
            <button className="nh-cta" disabled={!gap.value.trim()}>Подставить</button>
          </form>
        </HomeSheet>
      )}
    </>
  )
}
