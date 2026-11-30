import type { Airline, Airport, AmbiguousDuplicateGroup } from '../types';
import { getAirlineMeta, getAirlineSymbolSvg } from '../data/airlines';
import { escapeHtml, formatDateShort, haversineKm } from '../utils/flightMath';

export function renderDuplicateReviewHtml(
  groups: AmbiguousDuplicateGroup[],
  selectedIds: Set<string>,
  airports: Record<string, Airport>,
  airlines: Record<string, Airline>
): string {
  return groups
    .map((group) => {
      const flightsHtml = group.flights
        .map((f) => {
          const isKeepRec = f.id === group.recommendedKeepId;
          const isChecked = selectedIds.has(f.id);
          const air = getAirlineMeta(f.airline, airlines);
          const a = airports[f.from];
          const b = airports[f.to];
          const dist = haversineKm(f.from, f.to, airports);

          const metaParts: string[] = [
            formatDateShort(f.date),
            f.depTime ? `${f.depTime}–${f.arrTime || ''}` : 'No time',
            f.pnr ? `PNR ${f.pnr}` : 'No PNR',
            f.seat ? `Seat ${f.seat}` : '',
            f.aircraft || '',
            f.cabin || '',
            dist > 0 ? `${dist.toLocaleString()} km` : ''
          ].filter(Boolean);

          return `
            <div class="flex items-start gap-2.5 rounded-xl border ${
              isChecked
                ? 'border-rose-500/45 bg-rose-500/10'
                : isKeepRec
                  ? 'border-emerald-500/30 bg-slate-900/90'
                  : 'border-slate-800 bg-slate-900/75'
            } p-2.5 transition">
              <label class="flex items-start gap-2.5 flex-1 min-w-0 cursor-pointer">
                <input
                  type="checkbox"
                  class="dup-flight-check mt-1 h-4 w-4 shrink-0 rounded border-slate-600 bg-slate-950 text-rose-500 focus:ring-rose-500"
                  data-dup-flight-id="${escapeHtml(f.id)}"
                  aria-label="Select ${escapeHtml(f.flightNo)} on ${escapeHtml(formatDateShort(f.date))} for removal"
                  ${isChecked ? 'checked' : ''}
                />
                <div class="flex items-start gap-2.5 flex-1 min-w-0">
                  ${getAirlineSymbolSvg(f.airline, airlines, 30)}
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span class="font-mono-code font-bold text-white tabular-nums">${escapeHtml(f.flightNo)}</span>
                      <span class="text-slate-400">·</span>
                      <span class="text-slate-300 truncate">${escapeHtml(air.name)}</span>
                      <span class="text-slate-500">·</span>
                      <span class="font-mono-code font-semibold text-sky-300">${escapeHtml(f.from)} → ${escapeHtml(f.to)}</span>
                      ${
                        a && b
                          ? `<span class="text-[11px] text-slate-400 truncate">(${escapeHtml(a.city)} to ${escapeHtml(b.city)})</span>`
                          : ''
                      }
                    </div>
                    <div class="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                      ${metaParts.map((p) => escapeHtml(p)).join(' · ')}
                    </div>
                    <div class="mt-1 text-[11px] font-medium ${
                      isKeepRec ? 'text-emerald-300' : 'text-amber-300'
                    }">
                      ${isKeepRec ? 'Recommended to keep (most complete)' : 'Suggested duplicate to remove'}
                    </div>
                  </div>
                </div>
              </label>
              <button
                type="button"
                data-dup-remove-one="${escapeHtml(f.id)}"
                aria-label="Remove ${escapeHtml(f.flightNo)} on ${escapeHtml(formatDateShort(f.date))}"
                class="shrink-0 whitespace-nowrap rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/25 active:scale-95"
              >
                Remove
              </button>
            </div>`;
        })
        .join('');

      return `
        <div class="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2.5" data-dup-group="${escapeHtml(group.groupId)}">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0">
              <div class="text-xs font-bold text-amber-300">${escapeHtml(group.reasonLabel)}</div>
              <p class="mt-0.5 text-[11px] text-slate-300 leading-relaxed">${escapeHtml(group.explanation)}</p>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-dup-keep-best="${escapeHtml(group.groupId)}"
                class="whitespace-nowrap shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25 active:scale-95"
              >
                Keep Best
              </button>
              <button
                type="button"
                data-dup-dismiss="${escapeHtml(group.groupId)}"
                class="whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-500 hover:text-white active:scale-95"
              >
                Not Duplicates
              </button>
            </div>
          </div>
          <div class="space-y-2">
            ${flightsHtml}
          </div>
        </div>`;
    })
    .join('');
}
