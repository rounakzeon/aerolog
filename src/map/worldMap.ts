import * as d3 from 'd3';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countries110m from 'world-atlas/countries-110m.json';
import type { Airline, Airport, CorridorGroup, FlightRecord } from '../types';
import { getAirlineMeta } from '../data/airlines';
import { escapeHtml, formatDateShort, getTodayIso, haversineKm, isFlightUpcoming } from '../utils/flightMath';
import { ISO2_TO_NUMERIC } from './countryIsoMap';
import { buildCorridors } from './corridors';
import { CABIN_CLASSES, CABIN_COLORS, CABIN_SHORT_LABELS, normalizeCabin } from '../data/cabins';

type CountryFeature = GeoJSON.Feature<GeoJSON.Geometry, { name?: string }>;

export interface MapControllerState {
  flights: FlightRecord[];
  airports: Record<string, Airport>;
  airlines: Record<string, Airline>;
  mapFilter: 'all' | 'past' | 'upcoming';
  mapAirlineFilter: string | null;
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
  private replayTimer: number | null = null;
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
    const { flights, airports, mapFilter, mapAirlineFilter, todayIso } = this.getState();
    return flights.filter((f) => {
      if (!airports[f.from] || !airports[f.to]) return false;
      if (mapFilter === 'past' && isFlightUpcoming(f, todayIso)) return false;
      if (mapFilter === 'upcoming' && !isFlightUpcoming(f, todayIso)) return false;
      if (mapAirlineFilter && f.airline !== mapAirlineFilter) return false;
      return true;
    });
  }

  renderRoutes(subsetFlights: FlightRecord[] | null = null): void {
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

  replayRoutes(): void {
    if (this.replayTimer) {
      window.clearInterval(this.replayTimer);
      this.replayTimer = null;
    }
    const sorted = this.getFilteredFlights().slice().sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.length === 0) {
      this.onToast('No flights to replay in current filter');
      return;
    }
    let step = 1;
    this.onToast(`Replaying ${sorted.length} flights chronologically...`);
    this.renderRoutes(sorted.slice(0, step));
    this.replayTimer = window.setInterval(() => {
      step += 1;
      if (step > sorted.length) {
        if (this.replayTimer) window.clearInterval(this.replayTimer);
        this.replayTimer = null;
        this.onToast('Route replay complete');
        return;
      }
      this.renderRoutes(sorted.slice(0, step));
    }, 260);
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
      this.onToast('Rendering AeroLog Share Card...');
      const svgEl = document.getElementById('worldMapSvg') as SVGSVGElement | null;
      if (!svgEl) return;
      const vb = svgEl.viewBox.baseVal;
      const svgW = vb && vb.width ? vb.width : svgEl.clientWidth || 720;
      const svgH = vb && vb.height ? vb.height : svgEl.clientHeight || 420;

      const clone = svgEl.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(svgW));
      clone.setAttribute('height', String(svgH));
      const styleNode = document.createElementNS('http://www.w3.org/2000/svg', 'style');
      styleNode.textContent =
        '.country-land{fill:#17233c;stroke:#263656;stroke-width:0.55px}.country-land.visited-country{fill:#1e355c;stroke:#38bdf8;stroke-opacity:.45}.graticule{fill:none;stroke:rgba(148,163,184,.08);stroke-width:.5px}.route-arc{fill:none;stroke-linecap:round}.route-arc.upcoming-arc{stroke-dasharray:5 4}';
      clone.insertBefore(styleNode, clone.firstChild);

      const svgXml = new XMLSerializer().serializeToString(clone);
      const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
      const svgUrl = URL.createObjectURL(svgBlob);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('SVG render failed'));
        img.src = svgUrl;
      });
      URL.revokeObjectURL(svgUrl);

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
      ctx.fillText('AEROLOG FLIGHT RADAR', 64, 118);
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
      ctx.fillText('Generated privately on-device · AeroLog PWA', 64, 1840);

      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `aerolog_share_${getTodayIso()}.png`;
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
