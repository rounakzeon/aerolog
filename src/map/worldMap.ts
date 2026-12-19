import * as d3 from 'd3';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countries110m from 'world-atlas/countries-110m.json';
import type { Airline, Airport, CorridorGroup, FlightRecord } from '../types';
import { getAirlineMeta } from '../data/airlines';
import { escapeHtml, formatDateShort, getTodayIso, haversineKm, isFlightUpcoming } from '../utils/flightMath';
import { ISO2_TO_NUMERIC } from './countryIsoMap';
import { buildCorridors, corridorKey } from './corridors';
import { computeReplayStats, replayStatTiles, type StatTile } from '../utils/replayStats';
import { CABIN_CLASSES, CABIN_COLORS, CABIN_SHORT_LABELS, normalizeCabin } from '../data/cabins';

type CountryFeature = GeoJSON.Feature<GeoJSON.Geometry, { name?: string }>;

export interface MapControllerState {
  flights: FlightRecord[];
  airports: Record<string, Airport>;
  airlines: Record<string, Airline>;
  mapFilter: 'all' | 'past' | 'upcoming';
  mapAirlineFilter: string | null;
  /** Four-digit year (e.g. "2024"), or null for every year. */
  mapYearFilter: string | null;
  showSymbols: boolean;
  showLabels: boolean;
  todayIso: string;
}

export class WorldMapController {
  private svg: d3.Selection<SVGSVGElement, unknown, null, undefined> | null = null;
  private g: d3.Selection<SVGGElement, unknown, null, undefined> | null = null;
  private projection: d3.GeoProjection | null = null;
  private path: d3.GeoPath | null = null;
  private zoom: d3.ZoomBehavior<SVGSVGElement, unknown> | null = null;
  private worldFeatures: CountryFeature[] = [];
  private world50mLoaded = false;
  private world50mLoading = false;
  private currentTransform: d3.ZoomTransform = d3.zoomIdentity;
  private currentRegion: 'india' | 'asia' | 'world' | null = 'india';
  /** Bumped to cancel a running replay (on-screen or recording). */
  private replayToken = 0;
  private recording = false;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: number | null = null;
  private initialized = false;

  constructor(
    private getState: () => MapControllerState,
    private onToast: (msg: string) => void,
    private onOpenRouteInspector: (corridor: CorridorGroup) => void,
    private onOpenAirportInspector: (code: string) => void,
    private onRenderChips: () => void
  ) {}

  init(): void {
    const container = document.getElementById('mapWrapper');
    const svgEl = document.getElementById('worldMapSvg') as SVGSVGElement | null;
    if (!container || !svgEl) return;

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 420;

    this.svg = d3.select(svgEl).attr('viewBox', `0 0 ${width} ${height}`);
    this.svg.selectAll('*').remove();

    this.projection = d3
      .geoNaturalEarth1()
      .scale(width / 5.4)
      .translate([width / 2, height / 1.92]);
    this.path = d3.geoPath().projection(this.projection);

    this.g = this.svg.append('g').attr('class', 'map-viewport');
    this.g.append('path').datum(d3.geoGraticule10()).attr('class', 'graticule').attr('d', this.path);
    this.g.append('g').attr('class', 'countries-layer');
    this.g.append('g').attr('class', 'routes-layer');
    this.g.append('g').attr('class', 'airports-layer');
    this.g.append('g').attr('class', 'symbols-layer');
    this.g.append('g').attr('class', 'plane-layer');

    this.zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 14])
      .on('zoom', (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
        if (event.sourceEvent) {
          this.currentRegion = null;
        }
        this.currentTransform = event.transform;
        if (!this.g) return;
        this.g.attr('transform', event.transform.toString());
        const k = event.transform.k;
        if (k > 2.5 && !this.world50mLoaded && !this.world50mLoading) {
          void this.upgradeTo50m();
        }
        this.g
          .selectAll<SVGCircleElement, unknown>('.airport-dot')
          .attr('r', 3.4 / Math.pow(k, 0.65))
          .attr('stroke-width', 1.3 / Math.pow(k, 0.65));
        this.g
          .selectAll<SVGTextElement, unknown>('.airport-label')
          .attr('x', 4.6 / Math.pow(k, 0.68))
          .attr('y', -3.2 / Math.pow(k, 0.68))
          .attr('font-size', `${Math.max(3.0, 8.2 / Math.pow(k, 0.78))}px`)
          .attr('stroke-width', 1.8 / Math.pow(k, 0.75));
        this.g.selectAll<SVGPathElement, unknown>('.route-arc').attr('stroke-width', function () {
          const base = parseFloat(this.getAttribute('data-base-width') || '1.6');
          return base / Math.pow(k, 0.72);
        });
        this.g.selectAll<SVGGElement, unknown>('.airline-map-badge').attr('transform', function () {
          const x = this.getAttribute('data-x') || '0';
          const y = this.getAttribute('data-y') || '0';
          const s = 0.68 / Math.pow(k, 0.82);
          return `translate(${x},${y}) scale(${s})`;
        });
        this.g.selectAll<SVGGElement, unknown>('.replay-plane').attr('transform', function () {
          const x = this.getAttribute('data-x') || '0';
          const y = this.getAttribute('data-y') || '0';
          const a = this.getAttribute('data-angle') || '0';
          return `translate(${x},${y}) rotate(${a}) scale(${PLANE_SCALE / Math.pow(k, 0.82)})`;
        });
      });

    this.svg.call(this.zoom);

    if (this.worldFeatures.length === 0) {
      const topo = countries110m as unknown as Topology<{
        countries: GeometryCollection<{ name?: string }>;
      }>;
      const fc = feature(topo, topo.objects.countries) as GeoJSON.FeatureCollection<
        GeoJSON.Geometry,
        { name?: string }
      >;
      this.worldFeatures = fc.features;
    }

    document.getElementById('mapLoadingOverlay')?.classList.add('hidden');
    this.drawCountries();
    this.renderRoutes();

    if (!this.initialized) {
      this.zoomToRegion('india', false);
      this.initialized = true;
      this.attachResizeObserver(container);
    } else if (this.currentRegion) {
      this.zoomToRegion(this.currentRegion, false);
    } else {
      this.svg.call(this.zoom.transform, this.currentTransform);
    }
  }

  private attachResizeObserver(container: HTMLElement): void {
    if (this.resizeObserver || typeof ResizeObserver === 'undefined') return;
    let lastW = container.clientWidth;
    let lastH = container.clientHeight;
    this.resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      if (w < 50 || h < 50) return;
      // Ignore mobile URL bar height-only micro-jitter when width unchanged
      if (w === lastW && Math.abs(h - lastH) < 30) return;
      lastW = w;
      lastH = h;
      if (this.resizeTimer) window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.relayoutPreservingZoom(w, h);
      }, 150);
    });
    this.resizeObserver.observe(container);
  }

  private relayoutPreservingZoom(width: number, height: number): void {
    if (!this.svg || !this.g || !this.projection || !this.path || !this.zoom) return;
    const savedTransform = this.currentTransform;
    this.svg.attr('viewBox', `0 0 ${width} ${height}`);
    this.projection.scale(width / 5.4).translate([width / 2, height / 1.92]);
    this.path = d3.geoPath().projection(this.projection);
    this.g.select<SVGPathElement>('.graticule').datum(d3.geoGraticule10()).attr('d', this.path);
    this.drawCountries();
    this.renderRoutes();
    if (this.currentRegion) {
      this.zoomToRegion(this.currentRegion, false);
    } else {
      this.svg.call(this.zoom.transform, savedTransform);
    }
  }

  private async upgradeTo50m(): Promise<void> {
    if (this.world50mLoaded || this.world50mLoading) return;
    this.world50mLoading = true;
    try {
      const mod = await import('world-atlas/countries-50m.json');
      const topo = (mod.default || mod) as unknown as Topology<{
        countries: GeometryCollection<{ name?: string }>;
      }>;
      const fc = feature(topo, topo.objects.countries) as GeoJSON.FeatureCollection<
        GeoJSON.Geometry,
        { name?: string }
      >;
      this.worldFeatures = fc.features;
      this.world50mLoaded = true;
      this.drawCountries();
    } catch {
      // keep 110m geometry on failure
    } finally {
      this.world50mLoading = false;
    }
  }

  drawCountries(): void {
    if (!this.g || !this.path || this.worldFeatures.length === 0) return;
    const { flights, airports } = this.getState();
    const visitedNames = new Set<string>();
    const visitedNumericIds = new Set<string>();

    flights.forEach((f) => {
      const fromAp = airports[f.from];
      const toAp = airports[f.to];
      if (fromAp) {
        if (fromAp.countryName) visitedNames.add(fromAp.countryName);
        if (ISO2_TO_NUMERIC[fromAp.country]) visitedNumericIds.add(ISO2_TO_NUMERIC[fromAp.country]);
      }
      if (toAp) {
        if (toAp.countryName) visitedNames.add(toAp.countryName);
        if (ISO2_TO_NUMERIC[toAp.country]) visitedNumericIds.add(ISO2_TO_NUMERIC[toAp.country]);
      }
    });

    this.g
      .select('.countries-layer')
      .selectAll<SVGPathElement, CountryFeature>('path')
      .data(this.worldFeatures)
      .join('path')
      .attr('class', (d) => {
        const idStr = d.id !== undefined && d.id !== null ? String(d.id).padStart(3, '0') : '';
        const nm = d.properties?.name || '';
        const isVisited = visitedNumericIds.has(idStr) || visitedNames.has(nm);
        return isVisited ? 'country-land visited-country' : 'country-land';
      })
      .attr('d', this.path);
  }

  getFilteredFlights(): FlightRecord[] {
    const { flights, airports, mapFilter, mapAirlineFilter, mapYearFilter, todayIso } = this.getState();
    return flights.filter((f) => {
      if (!airports[f.from] || !airports[f.to]) return false;
      if (mapFilter === 'past' && isFlightUpcoming(f, todayIso)) return false;
      if (mapFilter === 'upcoming' && !isFlightUpcoming(f, todayIso)) return false;
      if (mapAirlineFilter && f.airline !== mapAirlineFilter) return false;
      if (mapYearFilter && f.date.slice(0, 4) !== mapYearFilter) return false;
      return true;
    });
  }

  renderRoutes(subsetFlights: FlightRecord[] | null = null): void {
    if (!subsetFlights && !this.recording) this.hideReplayStats();
    if (!this.g || !this.projection || !this.svg) return;
    const st = this.getState();
    const flights = subsetFlights || this.getFilteredFlights();

    const corridors = buildCorridors(flights, st.todayIso);
    const routesLayer = this.g.select('.routes-layer');
    const airportsLayer = this.g.select('.airports-layer');
    const symbolsLayer = this.g.select('.symbols-layer');

    routesLayer.selectAll('*').remove();
    airportsLayer.selectAll('*').remove();
    symbolsLayer.selectAll('*').remove();

    const node = this.svg.node();
    const currentK = (node ? d3.zoomTransform(node).k : 1) || 1;

    const pairTotals = new Map<string, number>();
    const pairSeen = new Map<string, number>();
    corridors.forEach((c) => {
      const pk = [c.from, c.to].sort().join('-');
      pairTotals.set(pk, (pairTotals.get(pk) || 0) + 1);
    });

    corridors.forEach((c) => {
      const a = st.airports[c.from];
      const b = st.airports[c.to];
      if (!a || !b || !this.projection) return;
      const pk = [c.from, c.to].sort().join('-');
      const totalOnPair = pairTotals.get(pk) || 1;
      const slotIdx = pairSeen.get(pk) || 0;
      pairSeen.set(pk, slotIdx + 1);

      const interp = d3.geoInterpolate([a.lng, a.lat], [b.lng, b.lat]);
      const pts = d3
        .range(0, 1.02, 0.04)
        .map((t) => this.projection!(interp(Math.min(1, t))))
        .filter((p): p is [number, number] => Boolean(p));
      if (pts.length < 2) return;

      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const spread = (slotIdx - (totalOnPair - 1) / 2) * Math.min(16, len * 0.24);
      const curvedPts: [number, number][] = pts.map((pt, i) => {
        const t = i / (pts.length - 1);
        const arch = Math.sin(Math.PI * t) * spread;
        return [pt[0] + nx * arch, pt[1] + ny * arch];
      });

      const lineGen = d3.line<[number, number]>().curve(d3.curveBasis);
      const dStr = lineGen(curvedPts) || '';
      const meta = getAirlineMeta(c.airline, st.airlines);
      // Each travel class has its own colour; upcoming flights are dashed (see .upcoming-arc)
      const strokeColor = CABIN_COLORS[c.cabin];
      const baseWidth = Math.min(2.6, 1.15 + c.flights.length * 0.22);

      routesLayer
        .append('path')
        .attr('d', dStr)
        .attr('class', `route-arc ${c.upcoming ? 'upcoming-arc' : ''}`)
        .attr('data-cabin', c.cabin)
        .attr('data-key', corridorKey(c.flights[0], st.todayIso))
        .attr('data-from', c.from)
        .attr('data-base-width', baseWidth)
        .attr('stroke', strokeColor)
        .attr('stroke-width', baseWidth / Math.pow(currentK, 0.72))
        .attr('stroke-opacity', c.upcoming ? 0.92 : 0.76);

      routesLayer
        .append('path')
        .attr('d', dStr)
        .attr('class', 'route-arc-hit')
        .on('click', () => this.onOpenRouteInspector(c));

      if (st.showSymbols) {
        const tPos = totalOnPair === 1 ? 0.5 : 0.36 + (slotIdx / Math.max(1, totalOnPair - 1)) * 0.28;
        const ptIdx = Math.min(curvedPts.length - 1, Math.max(0, Math.round(tPos * (curvedPts.length - 1))));
        const midPt = curvedPts[ptIdx];
        if (midPt) {
          const s = 0.68 / Math.pow(currentK, 0.82);
          const g = symbolsLayer
            .append('g')
            .attr('class', 'airline-map-badge')
            .attr('data-x', midPt[0])
            .attr('data-y', midPt[1])
            .attr('transform', `translate(${midPt[0]},${midPt[1]}) scale(${s})`)
            .on('click', () => this.onOpenRouteInspector(c));

          g.append('rect')
            .attr('x', -12)
            .attr('y', -9)
            .attr('width', 24)
            .attr('height', 18)
            .attr('rx', 5)
            .attr('fill', meta.color)
            .attr('stroke', strokeColor)
            .attr('stroke-width', 1.5);

          g.append('text')
            .attr('x', 0)
            .attr('y', 3.2)
            .attr('text-anchor', 'middle')
            .attr('font-family', "'JetBrains Mono Variable', 'JetBrains Mono', monospace")
            .attr('font-size', '8.5px')
            .attr('font-weight', '700')
            .attr('fill', meta.textColor)
            .text(c.airline);
        }
      }
    });

    const usedAirports = new Set<string>();
    flights.forEach((f) => {
      usedAirports.add(f.from);
      usedAirports.add(f.to);
    });

    usedAirports.forEach((code) => {
      const ap = st.airports[code];
      if (!ap || !this.projection) return;
      const pt = this.projection([ap.lng, ap.lat]);
      if (!pt) return;

      const pinG = airportsLayer
        .append('g')
        .attr('class', 'airport-pin')
        .attr('transform', `translate(${pt[0]},${pt[1]})`)
        .on('click', () => this.onOpenAirportInspector(code));

      pinG
        .append('circle')
        .attr('class', 'airport-dot')
        .attr('r', 3.4 / Math.pow(currentK, 0.65))
        .attr('fill', '#ffffff')
        .attr('stroke', '#64748b') // neutral: blue is the Economy route colour
        .attr('stroke-width', 1.3 / Math.pow(currentK, 0.65));

      if (st.showLabels) {
        pinG
          .append('text')
          .attr('class', 'airport-label')
          .attr('x', 4.6 / Math.pow(currentK, 0.68))
          .attr('y', -3.2 / Math.pow(currentK, 0.68))
          .attr('font-family', "'JetBrains Mono Variable', 'JetBrains Mono', monospace")
          .attr('font-size', `${Math.max(3.0, 8.2 / Math.pow(currentK, 0.78))}px`)
          .attr('font-weight', '700')
          .attr('fill', '#e2e8f0')
          .attr('stroke', '#060913')
          .attr('stroke-width', 1.8 / Math.pow(currentK, 0.75))
          .attr('paint-order', 'stroke')
          .text(code);
      }
    });

    renderCabinLegend(flights);
    this.onRenderChips();
  }

  zoomToRegion(region: 'india' | 'asia' | 'world', animate = true): void {
    if (!this.svg || !this.zoom || !this.projection) return;
    this.currentRegion = region;
    const container = document.getElementById('mapWrapper');
    const width = container?.clientWidth || 720;
    const height = container?.clientHeight || 420;
    let targetTransform = d3.zoomIdentity;

    if (region === 'india') {
      const center = this.projection([81.5, 18.5]);
      if (center) {
        const k = 4.4;
        targetTransform = d3.zoomIdentity.translate(width / 2 - center[0] * k, height / 2 - center[1] * k).scale(k);
      }
    } else if (region === 'asia') {
      const center = this.projection([92.0, 19.0]);
      if (center) {
        const k = 2.4;
        targetTransform = d3.zoomIdentity.translate(width / 2 - center[0] * k, height / 2 - center[1] * k).scale(k);
      }
    }

    if (animate) {
      this.svg.transition().duration(650).call(this.zoom.transform, targetTransform);
    } else {
      this.svg.call(this.zoom.transform, targetTransform);
    }

    document.querySelectorAll('.zoom-preset-btn').forEach((btn) => {
      const active = btn.getAttribute('data-zoom-region') === region;
      btn.className = active
        ? 'zoom-preset-btn rounded-lg border border-sky-500/50 bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 backdrop-blur-md transition active:scale-95'
        : 'zoom-preset-btn rounded-lg border border-slate-700/80 bg-slate-950/85 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 backdrop-blur-md transition hover:bg-slate-800 active:scale-95';
    });
  }

  zoomBy(factor: number): void {
    if (!this.svg || !this.zoom) return;
    this.currentRegion = null;
    this.svg.transition().duration(250).call(this.zoom.scaleBy, factor);
  }

  isRecording(): boolean {
    return this.recording;
  }

  private stopReplay(): void {
    this.replayToken += 1;
    this.clearPlane();
    this.hideReplayStats();
  }

  hideReplayStats(): void {
    document.getElementById('replayStatsPanel')?.classList.add('hidden');
  }

  /** Shows the recap of the replayed flights beside the map. */
  private showReplayStats(flights: FlightRecord[], filterLabel: string): void {
    const panel = document.getElementById('replayStatsPanel');
    if (!panel) return;
    const st = this.getState();
    const stats = computeReplayStats(flights, st.airports, st.airlines, st.todayIso);
    const { hero, facts } = replayStatTiles(stats);
    const span =
      stats.firstDate && stats.lastDate && stats.firstDate !== stats.lastDate
        ? `${formatDateShort(stats.firstDate)} – ${formatDateShort(stats.lastDate)}`
        : formatDateShort(stats.firstDate);
    const counts = facts.slice(0, 4);
    const rows = facts.slice(4);
    panel.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-sky-400">Replay recap</p>
          <p class="mt-0.5 truncate text-[11px] text-slate-400">${escapeHtml(filterLabel || 'All flights')}</p>
          <p class="text-[10px] text-slate-500">${escapeHtml(span)}</p>
        </div>
        <button type="button" data-close-replay-stats aria-label="Close replay stats" class="shrink-0 rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-400 hover:text-white">
          <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="mt-2.5 space-y-1.5">
        ${hero
          .map(
            (t, i) => `<div class="rounded-xl border ${i === 0 ? 'border-amber-500/40 bg-amber-500/10' : 'border-slate-800 bg-slate-900/70'} px-2.5 py-2">
              <p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">${escapeHtml(t.label)}</p>
              <p class="text-lg font-bold leading-tight ${i === 0 ? 'text-amber-300' : 'text-white'}">${escapeHtml(t.value)}</p>
              ${t.note ? `<p class="text-[11px] text-slate-400">${escapeHtml(t.note)}</p>` : ''}
            </div>`
          )
          .join('')}
      </div>
      <div class="mt-1.5 grid grid-cols-4 gap-1.5">
        ${counts
          .map(
            (t) => `<div class="rounded-lg border border-slate-800 bg-slate-900/70 px-1 py-1.5 text-center">
              <p class="text-base font-bold leading-none text-sky-300">${escapeHtml(t.value)}</p>
              <p class="mt-1 text-[9px] uppercase tracking-wide text-slate-400">${escapeHtml(t.label)}</p>
            </div>`
          )
          .join('')}
      </div>
      <dl class="mt-2 divide-y divide-slate-800/80">
        ${rows
          .map(
            (t) => `<div class="flex items-baseline justify-between gap-2 py-1.5">
              <dt class="shrink-0 text-[11px] text-slate-400">${escapeHtml(t.label)}</dt>
              <dd class="min-w-0 text-right">
                <span class="block truncate text-[12px] font-semibold text-slate-100">${escapeHtml(t.value)}</span>
                ${t.note ? `<span class="block text-[10px] text-slate-500">${escapeHtml(t.note)}</span>` : ''}
              </dd>
            </div>`
          )
          .join('')}
      </dl>`;
    panel.querySelector('[data-close-replay-stats]')?.addEventListener('click', () => this.hideReplayStats());
    panel.scrollTop = 0;
    panel.classList.remove('hidden');
  }

  replayRoutes(filterLabel = ''): void {
    if (this.recording) {
      this.onToast('A replay video is being recorded, please wait');
      return;
    }
    this.stopReplay();
    const sorted = this.getFilteredFlights().slice().sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.length === 0) {
      this.onToast('No flights to replay in current filter');
      return;
    }
    const token = this.replayToken;
    const { airports } = this.getState();
    this.onToast(`Replaying ${sorted.length} flights chronologically...`);
    void (async () => {
      for (let step = 1; step <= sorted.length; step++) {
        if (token !== this.replayToken) return;
        const started = performance.now();
        const stepMs = replayFlightMs(sorted[step - 1], airports);
        this.renderRoutes(sorted.slice(0, step));
        const fly = this.preparePlane(sorted, step);
        if (fly) {
          await new Promise<void>((resolve) => {
            const flyMs = stepMs * REPLAY_FLY_SHARE;
            const tick = (now: number): void => {
              if (token !== this.replayToken) return resolve();
              const t = Math.min(1, (now - started) / flyMs);
              fly(easeInOut(t));
              if (t < 1) requestAnimationFrame(tick);
              else resolve();
            };
            requestAnimationFrame(tick);
          });
        }
        const wait = stepMs - (performance.now() - started);
        if (wait > 0) await sleep(wait);
      }
      if (token !== this.replayToken) return;
      this.clearPlane();
      this.showReplayStats(sorted, filterLabel);
    })();
  }

  private clearPlane(): void {
    this.g?.select('.plane-layer').selectAll('*').remove();
  }

  /**
   * Puts a plane at the start of the newest flight of the replay (sorted[step - 1]) and returns a
   * function that moves it to progress t (0 to 1) along that flight's arc. A route flown for the
   * first time is drawn in behind the plane.
   */
  private preparePlane(sorted: FlightRecord[], step: number): ((t: number) => void) | null {
    if (!this.g || !this.svg) return null;
    const f = sorted[step - 1];
    if (!f) return null;
    const { todayIso } = this.getState();
    const key = corridorKey(f, todayIso);
    const arc = this.g
      .selectAll<SVGPathElement, unknown>('.route-arc')
      .filter(function () {
        return this.getAttribute('data-key') === key;
      })
      .node();
    this.clearPlane();
    if (!arc) return null;
    const len = arc.getTotalLength();
    if (!len) return null;
    const forward = arc.getAttribute('data-from') === f.from;
    const firstTime = !sorted.slice(0, step - 1).some((o) => corridorKey(o, todayIso) === key);
    const reveal = firstTime && !arc.classList.contains('upcoming-arc');

    const node = this.svg.node();
    const k = (node ? d3.zoomTransform(node).k : 1) || 1;
    const plane = this.g
      .select('.plane-layer')
      .append('g')
      .attr('class', 'replay-plane')
      .attr('pointer-events', 'none');
    plane
      .append('path')
      .attr('d', PLANE_PATH)
      .attr('fill', '#ffffff')
      .attr('stroke', '#0f172a')
      .attr('stroke-width', 1)
      .attr('stroke-linejoin', 'round');

    return (t: number) => {
      const along = forward ? t : 1 - t;
      const s = along * len;
      const p = arc.getPointAtLength(s);
      // heading: towards a point slightly further along in the direction of travel
      const eps = Math.min(2, len / 10);
      const dir = forward ? 1 : -1;
      let ahead = s + dir * eps;
      let from = p;
      if (ahead < 0 || ahead > len) {
        ahead = s;
        from = arc.getPointAtLength(Math.max(0, Math.min(len, s - dir * eps)));
      }
      const q = arc.getPointAtLength(ahead);
      const angle = (Math.atan2(q.y - from.y, q.x - from.x) * 180) / Math.PI;
      plane
        .attr('data-x', p.x)
        .attr('data-y', p.y)
        .attr('data-angle', angle)
        .attr('transform', `translate(${p.x},${p.y}) rotate(${angle}) scale(${PLANE_SCALE / Math.pow(k, 0.82)})`)
        .attr('opacity', t >= 1 ? 0 : 1);
      if (reveal) {
        if (t >= 1) {
          arc.style.removeProperty('stroke-dasharray');
          arc.style.removeProperty('stroke-dashoffset');
        } else {
          // draw the route from the departure end up to the plane
          arc.style.strokeDasharray = `${t * len} ${len}`;
          arc.style.strokeDashoffset = forward ? '0' : `${-(1 - t) * len}`;
        }
      }
    };
  }

  /**
   * Records the chronological route replay of the currently filtered flights as a video
   * (WebM, or MP4 where that is all the browser records) and downloads it.
   * `filterLabel` describes the active filters and is printed in the video's header.
   */
  async downloadReplayVideo(filterLabel: string, fileTag: string): Promise<void> {
    if (this.recording) {
      this.onToast('A replay video is already being recorded');
      return;
    }
    const svgEl = document.getElementById('worldMapSvg') as SVGSVGElement | null;
    if (!svgEl || !this.svg) return;
    const canRecord =
      typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function';
    const mimeType = canRecord ? pickReplayMimeType() : null;
    if (!canRecord || !mimeType) {
      this.onToast('This browser cannot record videos');
      return;
    }
    const sorted = this.getFilteredFlights().slice().sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.length === 0) {
      this.onToast('No flights to replay in current filter');
      return;
    }

    this.stopReplay();
    this.recording = true;
    const st = this.getState();
    const vb = svgEl.viewBox.baseVal;
    const svgW = vb && vb.width ? vb.width : svgEl.clientWidth || 720;
    const svgH = vb && vb.height ? vb.height : svgEl.clientHeight || 420;

    // Video frame: a header strip with the filter and the current flight, then the map
    const W = 1280;
    const mapH = evenPx((W * svgH) / svgW);
    const headerH = 104;
    const H = evenPx(headerH + mapH);

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const frame = document.createElement('canvas');
    frame.width = W;
    frame.height = H;
    const fctx = frame.getContext('2d');
    if (!ctx || !fctx) {
      this.recording = false;
      return;
    }

    const total = sorted.length;

    const compose = (img: HTMLImageElement, step: number): void => {
      fctx.fillStyle = '#060913';
      fctx.fillRect(0, 0, W, H);
      fctx.drawImage(img, 0, headerH, W, mapH);
      fctx.fillStyle = '#081226';
      fctx.fillRect(0, 0, W, headerH);
      fctx.fillStyle = 'rgba(56,189,248,0.28)';
      fctx.fillRect(0, headerH - 2, W, 2);

      fctx.fillStyle = '#38bdf8';
      fctx.font = '700 20px "Inter Variable", Inter, sans-serif';
      fctx.fillText('STUBATLAS ROUTE REPLAY', 32, 38);
      fctx.fillStyle = '#94a3b8';
      fctx.font = '500 18px "Inter Variable", Inter, sans-serif';
      fctx.fillText(filterLabel, 32, 70);

      // Only a flight counter: no route, date or airline, so the video can be shared privately
      fctx.textAlign = 'right';
      fctx.fillStyle = '#ffffff';
      fctx.font = '700 26px "Inter Variable", Inter, sans-serif';
      fctx.fillText(`${Math.min(step, total)} / ${total}`, W - 32, 46);
      fctx.fillStyle = '#64748b';
      fctx.font = '600 14px "Inter Variable", Inter, sans-serif';
      fctx.fillText('FLIGHTS', W - 32, 72);
      fctx.textAlign = 'left';

      // progress bar along the bottom of the header
      fctx.fillStyle = '#f59e0b';
      fctx.fillRect(0, headerH - 2, Math.round((W * Math.min(step, total)) / total), 2);
    };

    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });

    // Repaint the latest composed frame steadily so the recorder keeps receiving frames
    const paint = (): void => {
      ctx.drawImage(frame, 0, 0);
    };
    let painter: number | null = null;

    try {
      this.onToast(`Recording replay of ${total} flight${total === 1 ? '' : 's'}...`);
      this.renderRoutes(sorted.slice(0, 1));
      this.preparePlane(sorted, 1)?.(0);
      compose(await rasterizeMapSvg(svgEl, svgW, svgH), 1);
      paint();
      recorder.start(250);
      painter = window.setInterval(paint, 1000 / 30);

      for (let step = 1; step <= total; step++) {
        const started = performance.now();
        const frameMs = replayFlightMs(sorted[step - 1], st.airports);
        if (step > 1) this.renderRoutes(sorted.slice(0, step));
        const fly = this.preparePlane(sorted, step);
        // plane positions captured per flight (each is a full map render, so keep it modest)
        const frames = fly ? Math.max(4, Math.round(frameMs / 70)) : 1;
        for (let i = 1; i <= frames; i++) {
          fly?.(easeInOut(i / frames));
          compose(await rasterizeMapSvg(svgEl, svgW, svgH), step);
          paint();
          // the plane lands just before the flight's time is up, then the map holds briefly
          const due = started + (fly ? frameMs * REPLAY_FLY_SHARE * (i / frames) : frameMs);
          const wait = due - performance.now();
          if (wait > 0) await sleep(wait);
        }
        const rest = started + frameMs - performance.now();
        if (rest > 0) await sleep(rest);
      }
      this.clearPlane();
      const finalMap = await rasterizeMapSvg(svgEl, svgW, svgH);
      compose(finalMap, total);
      paint();
      await sleep(300);
      // then slide in the recap beside the map and hold it
      const tiles = replayStatTiles(computeReplayStats(sorted, st.airports, st.airlines, st.todayIso));
      const slideFrames = 9;
      for (let i = 1; i <= slideFrames; i++) {
        compose(finalMap, total);
        drawReplayStatsPanel(fctx, tiles, W, headerH, mapH, easeInOut(i / slideFrames));
        paint();
        await sleep(1000 / 30);
      }
      await sleep(2000); // the recap stays on screen for 2 s

      window.clearInterval(painter);
      painter = null;
      recorder.stop();
      await stopped;
      stream.getTracks().forEach((t) => t.stop());

      const blob = new Blob(chunks, { type: mimeType.split(';')[0] });
      if (blob.size === 0) throw new Error('empty recording');
      const ext = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `stubatlas_replay_${fileTag ? `${fileTag}_` : ''}${getTodayIso()}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      this.onToast('Replay video downloaded');
    } catch {
      if (recorder.state !== 'inactive') recorder.stop();
      stream.getTracks().forEach((t) => t.stop());
      this.onToast('Could not record the replay video');
    } finally {
      if (painter) window.clearInterval(painter);
      this.clearPlane();
      this.recording = false;
      this.renderRoutes();
    }
  }

  async exportShareCardPng(statsSummary: {
    total: number;
    upcomingCount: number;
    totalKm: number;
    earthLaps: string;
    airportsCount: number;
    countriesCount: number;
    worldAirlinesFlownCount: number;
    worldAirlinesTotalCount: number;
  }): Promise<void> {
    try {
      this.onToast('Rendering StubAtlas Share Card...');
      const svgEl = document.getElementById('worldMapSvg') as SVGSVGElement | null;
      if (!svgEl) return;
      const vb = svgEl.viewBox.baseVal;
      const svgW = vb && vb.width ? vb.width : svgEl.clientWidth || 720;
      const svgH = vb && vb.height ? vb.height : svgEl.clientHeight || 420;

      const img = await rasterizeMapSvg(svgEl, svgW, svgH);

      const W = 1080;
      const H = 1920;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#081226');
      bg.addColorStop(1, '#050811');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = '#38bdf8';
      ctx.font = '700 32px "Inter Variable", Inter, sans-serif';
      ctx.fillText('STUBATLAS FLIGHT RADAR', 64, 118);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 62px "Inter Variable", Inter, sans-serif';
      ctx.fillText('Personal Flight Map', 64, 192);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 26px "Inter Variable", Inter, sans-serif';
      ctx.fillText(`Updated ${formatDateShort(getTodayIso())}`, 64, 238);

      const mapY = 290;
      const mapH = 820;
      ctx.fillStyle = '#0b1428';
      ctx.fillRect(48, mapY, W - 96, mapH);
      ctx.strokeStyle = 'rgba(56,189,248,0.28)';
      ctx.lineWidth = 2;
      ctx.strokeRect(48, mapY, W - 96, mapH);
      ctx.drawImage(img, 56, mapY + 12, W - 112, mapH - 24);

      // Class colour key, so the shared image explains its route colours
      const shownCabins = new Set(this.getFilteredFlights().map((f) => normalizeCabin(f.cabin)));
      let keyX = 64;
      ctx.font = '600 24px "Inter Variable", Inter, sans-serif';
      CABIN_CLASSES.filter((c) => shownCabins.has(c)).forEach((c) => {
        ctx.fillStyle = CABIN_COLORS[c];
        ctx.fillRect(keyX, mapY + mapH + 22, 34, 6);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(c, keyX + 46, mapY + mapH + 34);
        keyX += 46 + ctx.measureText(c).width + 40;
      });

      const pct = Math.round(
        (statsSummary.worldAirlinesFlownCount / Math.max(1, statsSummary.worldAirlinesTotalCount)) * 100
      );
      const cards: [string, string, string][] = [
        ['FLIGHTS LOGGED', String(statsSummary.total), `${statsSummary.upcomingCount} upcoming`],
        ['DISTANCE FLOWN', `${statsSummary.totalKm.toLocaleString()} km`, `${statsSummary.earthLaps}x Earth`],
        ['AIRPORTS / COUNTRIES', String(statsSummary.airportsCount), `${statsSummary.countriesCount} countries`],
        ['WORLD AIRLINES', `${statsSummary.worldAirlinesFlownCount} / ${statsSummary.worldAirlinesTotalCount}`, `${pct}% complete`]
      ];

      cards.forEach((st, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const bx = 48 + col * 504;
        const by = 1170 + row * 250;
        ctx.fillStyle = '#0e172c';
        ctx.fillRect(bx, by, 480, 215);
        ctx.strokeStyle = 'rgba(148,163,184,0.22)';
        ctx.strokeRect(bx, by, 480, 215);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 22px "Inter Variable", Inter, sans-serif';
        ctx.fillText(st[0], bx + 28, by + 56);
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 54px monospace';
        ctx.fillText(st[1], bx + 28, by + 130);
        ctx.fillStyle = '#38bdf8';
        ctx.font = '600 24px "Inter Variable", Inter, sans-serif';
        ctx.fillText(st[2], bx + 28, by + 178);
      });

      ctx.fillStyle = '#64748b';
      ctx.font = '500 22px monospace';
      ctx.fillText('Generated privately on-device · StubAtlas PWA', 64, 1840);

      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `stubatlas_share_${getTodayIso()}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        this.onToast('Share card saved as PNG!');
      }, 'image/png');
    } catch {
      this.onToast('Could not render share card');
    }
  }
}

const MAP_EXPORT_CSS =
  '.country-land{fill:#17233c;stroke:#263656;stroke-width:0.55px}.country-land.visited-country{fill:#1e355c;stroke:#38bdf8;stroke-opacity:.45}.graticule{fill:none;stroke:rgba(148,163,184,.08);stroke-width:.5px}.route-arc{fill:none;stroke-linecap:round}.route-arc.upcoming-arc{stroke-dasharray:5 4}.route-arc-hit{display:none}';

/** Draws the live map SVG (with the styles it needs inlined) into an image. */
async function rasterizeMapSvg(svgEl: SVGSVGElement, width: number, height: number): Promise<HTMLImageElement> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  const styleNode = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  styleNode.textContent = MAP_EXPORT_CSS;
  clone.insertBefore(styleNode, clone.firstChild);

  const svgXml = new XMLSerializer().serializeToString(clone);
  const svgUrl = URL.createObjectURL(new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' }));
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG render failed'));
      img.src = svgUrl;
    });
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
  return img;
}

function pickReplayMimeType(): string | null {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4'];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || null;
}

function evenPx(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

/** Airliner silhouette, nose pointing along +x, about 22 units long, centred on the origin. */
const PLANE_PATH =
  'M11,0C11,-1 10,-1.6 8,-1.6L3,-1.6L-3,-9L-5.5,-9L-2,-1.6L-7,-1.6L-9.2,-4.2L-11,-4.2L-9.6,0L-11,4.2L-9.2,4.2L-7,1.6L-2,1.6L-5.5,9L-3,9L3,1.6L8,1.6C10,1.6 11,1 11,0Z';
const PLANE_SCALE = 1.05;

/**
 * Paints the replay recap as a panel on the right of the video's map area.
 * `appear` (0 to 1) slides and fades it in.
 */
function drawReplayStatsPanel(
  ctx: CanvasRenderingContext2D,
  tiles: { hero: StatTile[]; facts: StatTile[] },
  W: number,
  top: number,
  mapH: number,
  appear: number
): void {
  const font = '"Inter Variable", Inter, sans-serif';
  const pw = 400;
  const counts = tiles.facts.slice(0, 4);
  const rows = tiles.facts.slice(4);
  const contentH = 56 + tiles.hero.length * 92 + 82 + rows.length * 50 + 20;
  const scale = Math.min(1, (mapH - 36) / contentH);
  const x0 = W - 18 - pw * scale + (1 - appear) * 60;
  const y0 = top + 18;

  ctx.save();
  ctx.globalAlpha = appear;
  ctx.translate(x0, y0);
  ctx.scale(scale, scale);
  const roundRect = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  };
  roundRect(0, 0, pw, contentH, 22, 'rgba(2,6,23,0.92)', 'rgba(56,189,248,0.35)');

  ctx.fillStyle = '#38bdf8';
  ctx.font = `700 15px ${font}`;
  ctx.fillText('REPLAY RECAP', 22, 36);

  let y = 56;
  tiles.hero.forEach((t, i) => {
    roundRect(16, y, pw - 32, 80, 14, i === 0 ? 'rgba(245,158,11,0.13)' : 'rgba(15,23,42,0.85)', i === 0 ? 'rgba(245,158,11,0.45)' : 'rgba(51,65,85,0.7)');
    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 13px ${font}`;
    ctx.fillText(t.label.toUpperCase(), 32, y + 22);
    ctx.fillStyle = i === 0 ? '#fcd34d' : '#ffffff';
    ctx.font = `700 28px ${font}`;
    ctx.fillText(t.value, 32, y + 52);
    if (t.note) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = `500 13px ${font}`;
      ctx.fillText(t.note, 32, y + 70);
    }
    y += 92;
  });

  const cw = (pw - 32 - 3 * 8) / 4;
  counts.forEach((t, i) => {
    const cx = 16 + i * (cw + 8);
    roundRect(cx, y, cw, 70, 12, 'rgba(15,23,42,0.85)', 'rgba(51,65,85,0.7)');
    ctx.textAlign = 'center';
    ctx.fillStyle = '#7dd3fc';
    ctx.font = `700 24px ${font}`;
    ctx.fillText(t.value, cx + cw / 2, y + 34);
    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 11px ${font}`;
    ctx.fillText(t.label.toUpperCase(), cx + cw / 2, y + 56);
    ctx.textAlign = 'left';
  });
  y += 82;

  rows.forEach((t, i) => {
    if (i > 0) {
      ctx.fillStyle = 'rgba(51,65,85,0.6)';
      ctx.fillRect(22, y, pw - 44, 1);
    }
    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 14px ${font}`;
    ctx.fillText(t.label, 22, y + 22);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f1f5f9';
    ctx.font = `700 16px ${font}`;
    let value = t.value;
    const maxW = pw - 44 - ctx.measureText(t.label).width - 16;
    while (value.length > 4 && ctx.measureText(value).width > maxW) value = value.slice(0, -2);
    if (value !== t.value) value = `${value.trimEnd()}…`;
    ctx.fillText(value, pw - 22, y + 22);
    if (t.note) {
      ctx.fillStyle = '#64748b';
      ctx.font = `500 12px ${font}`;
      ctx.fillText(t.note, pw - 22, y + 40);
    }
    ctx.textAlign = 'left';
    y += 50;
  });
  ctx.restore();
}

/** Share of a flight's replay time the plane spends flying; the rest is a short pause. */
const REPLAY_FLY_SHARE = 0.9;

/**
 * Replay time for one flight: about half a second, a little shorter for short hops and
 * longer for long-haul (0.4 s for a short domestic flight up to 0.7 s for 16,000 km).
 */
export function replayFlightMs(f: FlightRecord | undefined, airports: Record<string, Airport>): number {
  const km = f ? haversineKm(f.from, f.to, airports) : 0;
  return Math.round(Math.max(400, Math.min(700, 380 + km / 50)));
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** Fills the map's colour key: one entry per class with how many shown flights flew it. */
export function renderCabinLegend(flights: FlightRecord[]): void {
  const el = document.getElementById('mapCabinLegend');
  if (!el) return;
  const counts = new Map<string, number>();
  flights.forEach((f) => {
    const c = normalizeCabin(f.cabin);
    counts.set(c, (counts.get(c) || 0) + 1);
  });
  el.innerHTML = CABIN_CLASSES.map((c) => {
    const n = counts.get(c) || 0;
    return `<span class="flex items-center gap-1.5${n ? '' : ' opacity-45'}" title="${c}: ${n} flight${n === 1 ? '' : 's'} on the map"><span class="h-[3px] w-3.5 shrink-0 rounded-full" style="background:${CABIN_COLORS[c]}"></span><span class="sm:hidden">${CABIN_SHORT_LABELS[c]}</span><span class="hidden sm:inline">${c}</span><span class="font-mono-code text-slate-500">${n}</span></span>`;
  }).join('');
}

/** A small coloured dot + class name, used in flight lists. */
export function cabinChipHtml(cabin: string): string {
  const c = normalizeCabin(cabin);
  return `<span class="inline-flex items-center gap-1"><span class="h-2 w-2 shrink-0 rounded-full" style="background:${CABIN_COLORS[c]}" aria-hidden="true"></span>${c}</span>`;
}

export function renderRouteListHtml(
  flights: FlightRecord[],
  airlines: Record<string, Airline>,
  todayIso: string,
  showDistance = false,
  airports: Record<string, Airport> = {}
): string {
  return flights
    .slice()
    .sort((x, y) => y.date.localeCompare(x.date))
    .map((f) => {
      const meta = getAirlineMeta(f.airline, airlines);
      const up = isFlightUpcoming(f, todayIso);
      const badge = showDistance
        ? `<span class="font-mono-code text-[11px] text-slate-400">${haversineKm(f.from, f.to, airports).toLocaleString()} km</span>`
        : `<span class="rounded-md px-2 py-0.5 text-[10px] font-semibold ${up ? 'bg-amber-500/20 text-amber-300' : 'bg-sky-500/15 text-sky-300'}">${up ? 'Upcoming' : 'Flown'}</span>`;
      const svg = `<span class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono-code text-[10px] font-bold" style="background:${meta.color};color:${meta.textColor}">${escapeHtml(f.airline)}</span>`;
      return `
        <div class="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs">
          <div class="flex items-center gap-2.5">
            ${svg}
            <div>
              <div class="font-semibold text-white font-mono-code">${escapeHtml(f.flightNo)} · ${escapeHtml(f.from)} → ${escapeHtml(f.to)}</div>
              <div class="flex flex-wrap items-center gap-x-1 text-[11px] text-slate-400"><span>${formatDateShort(f.date)}${f.depTime ? ` · ${escapeHtml(f.depTime)}–${escapeHtml(f.arrTime || '')}` : ''}${f.pnr ? ` · PNR ${escapeHtml(f.pnr)}` : ''} ·</span>${cabinChipHtml(f.cabin)}</div>
            </div>
          </div>
          ${badge}
        </div>`;
    })
    .join('');
}
