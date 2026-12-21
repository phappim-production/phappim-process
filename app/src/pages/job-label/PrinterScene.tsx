import { TONE, type Tone } from '../../components/tone'
import { IconAlert, IconBluetooth, IconCheck } from '../../components/icons'

export type SceneLink = 'off' | 'searching' | 'on' | 'broken'

export function PrinterScene({ link, tone, paper }: { link: SceneLink; tone: Tone; paper: { url: string; percent: number } | null }) {
  const Mark = link === 'on' ? IconCheck : link === 'broken' ? IconAlert : IconBluetooth
  const dot = link === 'off' ? 'bg-line' : TONE[tone].dot
  const signal = (i: number) => (
    <span key={i} className={`size-2 rounded-full ${dot} ${link === 'searching' ? 'motion-safe:animate-signal' : ''} ${link === 'broken' ? 'opacity-30' : ''}`}
      style={{ animationDelay: `${i * 0.18}s` }} />
  )
  return (
    <div aria-hidden className={`flex items-end justify-center gap-3 rounded-t-2xl px-4 pb-6 motion-safe:transition-[height,background-color] motion-safe:duration-500 ${paper ? 'h-56' : 'h-40'} ${link === 'off' ? 'bg-brand-soft' : TONE[tone].soft}`}>
      <svg viewBox="0 0 52 92" className="h-23 w-13 shrink-0">
        <rect x="1.5" y="1.5" width="49" height="89" rx="9" className="fill-ink" />
        <rect x="5" y="8" width="42" height="74" rx="4" className="fill-card" />
        <rect x="11" y="15" width="30" height="42" rx="2.5" className="fill-paper stroke-line" />
        <path d="M15 21h15M15 27h20M15 32h12" className="stroke-muted" strokeWidth="2" strokeLinecap="round" />
        <rect x="15" y="39" width="12" height="12" rx="1" className="fill-ink" />
        <rect x="11" y="64" width="30" height="10" rx="3.5" className="fill-brand" />
      </svg>
      <div className="mb-7 flex items-center gap-1.5">
        {[0, 1].map(signal)}
        <span className={`mx-1 grid size-10 place-items-center rounded-full bg-card shadow-card ${link === 'off' ? 'text-brand' : TONE[tone].text}`}><Mark className="size-5" /></span>
        {[2, 3].map(signal)}
      </div>
      <div className="relative w-28 shrink-0">
        {paper && (
          <div className="absolute inset-x-4 bottom-[calc(100%-8px)] h-28 overflow-hidden">
            <img src={paper.url} alt="" className="block w-full rounded-t-sm bg-card motion-safe:transition-transform motion-safe:duration-700 motion-safe:ease-linear"
              style={{ transform: `translateY(${100 - paper.percent}%)` }} />
          </div>
        )}
        <svg viewBox="0 0 112 74" className="relative block w-full">
          <rect x="1" y="4" width="110" height="69" rx="17" className="fill-card stroke-line" strokeWidth="2" />
          <rect x="11" y="7" width="90" height="6" rx="3" className="fill-ink" />
          <path d="M1.5 47h109" className="stroke-line" strokeWidth="2" />
          <circle cx="22" cy="60" r="4.5" className={link === 'off' ? 'fill-line' : `fill-current ${TONE[tone].text}`} />
          <rect x="66" y="56" width="28" height="8" rx="4" className="fill-line" />
          <path d={`M42 26v6M70 26v6${link === 'broken' ? 'M51 36q5-5 10 0' : 'M50 32q6 5 12 0'}`} className="fill-none stroke-brand" strokeWidth="3" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  )
}
