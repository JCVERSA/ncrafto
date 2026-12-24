import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Copy,
  Crosshair,
  Database,
  Dices,
  Download,
  Eye,
  EyeOff,
  Gamepad2,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  Navigation,
  PackageCheck,
  PackagePlus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Skull,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { PanelSimulation } from '../state/usePanelSimulation.ts';
import type {
  LiveMapDeathMarker,
  LiveMapEntityMarker,
  LiveMapGuiTriggerItem,
  LiveMapPlayerMarker,
  LiveMapStructureMarker,
  LiveMapStructureType,
  LiveMapTerrainTile,
  PlayerDimension,
  PlayerWaypoint,
} from '../types/panel.ts';
import {
  DIMENSION_META,
  ENTITY_CATEGORY_META,
  STRUCTURE_META,
  generatePreviewStructures,
  getLinkedCoords,
  hashSeedString,
  isPreviewSlimeChunk,
  type PreviewStructurePoint,
} from '../data/mapDefaults.ts';
import {
  BIOME_FINDER_OPTIONS,
  BIOME_VISUALS,
  createBiomeAtlasSampler,
  findNearestBiome121,
  renderBiomeAtlasBuffer,
} from '../data/biomeEngine121.ts';
import type { BiomeWorkerRequest, BiomeWorkerResponse } from '../workers/biomeTile.worker.ts';

type CursorMode = 'inspect' | 'pin-structure' | 'pin-waypoint' | 'tp-player';

type SelectedMapItem =
  | { kind: 'player'; data: LiveMapPlayerMarker }
  | { kind: 'entity'; data: LiveMapEntityMarker }
  | { kind: 'structure'; data: LiveMapStructureMarker }
  | { kind: 'preview-structure'; data: PreviewStructurePoint }
  | { kind: 'waypoint'; data: PlayerWaypoint }
  | { kind: 'death'; data: LiveMapDeathMarker };

interface MapLayers {
  seedBiomes: boolean;
  seedStructures: boolean;
  slimeChunks: boolean;
  exploredChunks: boolean;
  structures: boolean;
  players: boolean;
  playerTrails: boolean;
  deaths: boolean;
  hostileMobs: boolean;
  passiveMobs: boolean;
  entities: boolean;
  waypoints: boolean;
  grid: boolean;
}

const DEFAULT_LAYERS: MapLayers = {
  seedBiomes: true,
  seedStructures: false,
  slimeChunks: false,
  exploredChunks: true,
  structures: true,
  players: true,
  playerTrails: true,
  deaths: true,
  hostileMobs: true,
  passiveMobs: true,
  entities: true,
  waypoints: true,
  grid: true,
};

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  if (!Number.isFinite(n)) return [90, 142, 75];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function buildShadedTerrainTileCanvas(tile: LiveMapTerrainTile): HTMLCanvasElement {
  const res = tile.res === 16 ? 16 : 4;
  const off = document.createElement('canvas');
  off.width = res;
  off.height = res;
  const octx = off.getContext('2d');
  if (!octx) return off;

  const img = octx.createImageData(res, res);
  const data = img.data;
  for (let py = 0; py < res; py += 1) {
    for (let px = 0; px < res; px += 1) {
      const idx = py * res + px;
      const h = tile.heights[idx] ?? 64;
      const leftH = px > 0 ? (tile.heights[idx - 1] ?? h) : h;
      const topH = py > 0 ? (tile.heights[idx - res] ?? h) : h;
      const slope = (h - leftH) * 0.65 + (h - topH) * 0.65;
      const shade = Math.max(-28, Math.min(28, slope * 3.2));
      const [r, g, b] = parseHexRgb(tile.colors[idx] ?? '#5A8E4B');
      const out = idx * 4;
      data[out] = Math.max(0, Math.min(255, Math.round(r + shade)));
      data[out + 1] = Math.max(0, Math.min(255, Math.round(g + shade)));
      data[out + 2] = Math.max(0, Math.min(255, Math.round(b + shade)));
      data[out + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return off;
}

export function MapView({ sim }: { sim: PanelSimulation }) {
  const canOperate = sim.capabilities.canOperate;
  const canAdmin = sim.capabilities.canAdmin;
  const liveMap = sim.liveMap;
  const packStatus = sim.liveMapPackStatus;

  const [dimension, setDimension] = useState<PlayerDimension>('overworld');
  const [depthMode, setDepthMode] = useState<'surface' | 'cave'>('surface');
  const [layers, setLayers] = useState<MapLayers>(DEFAULT_LAYERS);
  const [cursorMode, setCursorMode] = useState<CursorMode>('inspect');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState<SelectedMapItem | null>(null);
  const [pendingCoords, setPendingCoords] = useState<{ x: number; z: number } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number | null;
    z: number;
    biome: string;
    yMeasured: boolean;
    isEstimate: boolean;
  } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [packGuiModalOpen, setPackGuiModalOpen] = useState(false);
  const [guiScreen, setGuiScreen] = useState<'main' | 'base' | 'pin' | 'info' | 'delpin' | 'help'>('main');
  const [guiBaseName, setGuiBaseName] = useState('Base Principale');
  const [guiPinType, setGuiPinType] = useState<LiveMapStructureType>('village');
  const [guiPinName, setGuiPinName] = useState('');
  const [guiIncludeY, setGuiIncludeY] = useState(true);
  const [guiDeleteName, setGuiDeleteName] = useState('');
  const [packBusy, setPackBusy] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Seed & Go-to & Biome Finder controls (never fabricate a seed from world name when backend is live)
  const realWorldSeed = (liveMap.worldSeed || sim.activeWorld?.seed || sim.activeConfig.seed || '').trim();
  const worldSeed = realWorldSeed || (!sim.backendConnected ? 'nebula-craft' : '');
  const [previewSeedOverride, setPreviewSeedOverride] = useState<string>('');
  const [goToX, setGoToX] = useState('0');
  const [goToZ, setGoToZ] = useState('0');
  const [biomeFinderId, setBiomeFinderId] = useState<string>('cherry_grove');
  const [finderHighlight, setFinderHighlight] = useState<{
    x: number;
    z: number;
    name: string;
    dimension: PlayerDimension;
  } | null>(null);

  // Camera state (world coordinate at canvas center + pixels per block)
  const [camera, setCamera] = useState<{ x: number; z: number; scale: number }>({
    x: 0,
    z: 0,
    scale: 0.9,
  });

  // Pin forms
  const [pinLabel, setPinLabel] = useState('');
  const [pinType, setPinType] = useState<LiveMapStructureType>('base');
  const [pinY, setPinY] = useState('72');
  const [pinJail, setPinJail] = useState(false);
  const [tpTargetPlayer, setTpTargetPlayer] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  // Settings drafts
  const [draftRadius, setDraftRadius] = useState(liveMap.settings.sampleRadius);
  const [draftMaxEntities, setDraftMaxEntities] = useState(liveMap.settings.maxEntities);

  useEffect(() => {
    setDraftRadius(liveMap.settings.sampleRadius);
    setDraftMaxEntities(liveMap.settings.maxEntities);
  }, [liveMap.settings.maxEntities, liveMap.settings.sampleRadius]);

  // Escape exits fullscreen cleanly
  useEffect(() => {
    if (!isFullscreen || typeof window === 'undefined') return undefined;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    camX: number;
    camZ: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, camX: 0, camZ: 0 });

  // Cached biome canvas produced by Web Worker + per-tile terrain sprite cache
  const biomeCacheRef = useRef<{
    key: string;
    canvas: HTMLCanvasElement;
    camX: number;
    camZ: number;
    scale: number;
    cssW: number;
    cssH: number;
    dimension: PlayerDimension;
    seed: string;
    depthMode: 'surface' | 'cave';
  } | null>(null);
  const pendingWorkerKeyRef = useRef<string>('');
  const workerRequestIdRef = useRef(0);
  const biomeWorkerRef = useRef<Worker | null>(null);
  const tileSpriteCacheRef = useRef<Map<string, { sig: string; canvas: HTMLCanvasElement }>>(new Map());
  const lastPreviewStructuresRef = useRef<PreviewStructurePoint[]>([]);
  const userMovedCameraRef = useRef(false);
  const autoCenteredKeyRef = useRef<string>('');
  const [atlasTick, setAtlasTick] = useState(0);

  const effectiveSeedText = (previewSeedOverride.trim() || worldSeed).trim();
  const hasKnownSeed = effectiveSeedText.length > 0;
  const seedNum = useMemo(() => hashSeedString(effectiveSeedText || 'nebula-craft'), [effectiveSeedText]);

  // Ensure biomeFinderId stays valid for active dimension
  const dimBiomeOptions = useMemo(
    () => BIOME_FINDER_OPTIONS.filter((b) => b.dimension === dimension),
    [dimension],
  );
  useEffect(() => {
    if (!dimBiomeOptions.some((b) => b.id === biomeFinderId) && dimBiomeOptions[0]) {
      setBiomeFinderId(dimBiomeOptions[0].id);
    }
  }, [biomeFinderId, dimBiomeOptions]);

  // Dimension-filtered live items
  const dimPlayers = useMemo(
    () => liveMap.players.filter((p) => p.dimension === dimension),
    [dimension, liveMap.players],
  );
  const dimEntities = useMemo(
    () => liveMap.entities.filter((e) => e.dimension === dimension),
    [dimension, liveMap.entities],
  );
  const dimStructures = useMemo(
    () => liveMap.structures.filter((s) => s.dimension === dimension),
    [dimension, liveMap.structures],
  );
  const dimWaypoints = useMemo(
    () => sim.playerRecords.waypoints.filter((w) => w.dimension === dimension),
    [dimension, sim.playerRecords.waypoints],
  );
  const dimCells = useMemo(
    () => liveMap.biomeCells.filter((c) => c.dimension === dimension),
    [dimension, liveMap.biomeCells],
  );
  const dimTerrainTiles = useMemo(
    () => liveMap.terrainTiles.filter((t) => t.dimension === dimension),
    [dimension, liveMap.terrainTiles],
  );
  const dimDeaths = useMemo(
    () => liveMap.deaths.filter((d) => d.dimension === dimension),
    [dimension, liveMap.deaths],
  );
  const dimTrails = useMemo(() => {
    const out: Array<{ name: string; points: Array<{ x: number; z: number }> }> = [];
    for (const [name, pts] of Object.entries(liveMap.playerTrails)) {
      const filtered = pts.filter((pt) => pt.dimension === dimension);
      if (filtered.length >= 2) out.push({ name, points: filtered });
    }
    return out;
  }, [dimension, liveMap.playerTrails]);

  // Fast chunk lookup for hover Y/biome precision
  const terrainTileLookup = useMemo(() => {
    const map = new Map<string, LiveMapTerrainTile>();
    for (const t of dimTerrainTiles) {
      map.set(`${t.cx}:${t.cz}`, t);
    }
    return map;
  }, [dimTerrainTiles]);

  const biomeCellLookup = useMemo(() => {
    const map = new Map<string, (typeof dimCells)[number]>();
    for (const c of dimCells) {
      map.set(`${c.cx}:${c.cz}`, c);
    }
    return map;
  }, [dimCells]);

  const counts = useMemo(() => {
    const hostile = dimEntities.filter((e) => e.category === 'hostile').length;
    const passive = dimEntities.filter((e) => e.category === 'passive').length;
    const other = dimEntities.length - hostile - passive;
    const highResTiles = dimTerrainTiles.filter((t) => t.res === 16).length;
    return {
      players: dimPlayers.length,
      hostile,
      passive,
      other,
      structures: dimStructures.length,
      waypoints: dimWaypoints.length,
      deaths: dimDeaths.length,
      trails: dimTrails.length,
      terrainTiles: Math.max(dimTerrainTiles.length, dimCells.length),
      highResTiles,
    };
  }, [
    dimCells.length,
    dimDeaths.length,
    dimEntities,
    dimPlayers.length,
    dimStructures.length,
    dimTerrainTiles,
    dimTrails.length,
    dimWaypoints.length,
  ]);

  const dimCounts = useMemo(() => ({
    overworld: liveMap.players.filter((p) => p.dimension === 'overworld').length,
    nether: liveMap.players.filter((p) => p.dimension === 'nether').length,
    the_end: liveMap.players.filter((p) => p.dimension === 'the_end').length,
  }), [liveMap.players]);

  // Web Worker setup for crisp background biome rendering
  useEffect(() => {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') return undefined;
    try {
      const worker = new Worker(new URL('../workers/biomeTile.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<BiomeWorkerResponse>) => {
        const res = event.data;
        if (res.requestId !== workerRequestIdRef.current) return;
        const off = document.createElement('canvas');
        off.width = res.cols;
        off.height = res.rows;
        const octx = off.getContext('2d');
        if (!octx) return;
        const img = octx.createImageData(res.cols, res.rows);
        img.data.set(res.rgba);
        octx.putImageData(img, 0, 0);

        const prevMeta = pendingMetaRef.current;
        biomeCacheRef.current = {
          key: res.cacheKey,
          canvas: off,
          camX: prevMeta.camX,
          camZ: prevMeta.camZ,
          scale: prevMeta.scale,
          cssW: prevMeta.cssW,
          cssH: prevMeta.cssH,
          dimension: prevMeta.dimension,
          seed: prevMeta.seed,
          depthMode: prevMeta.depthMode,
        };
        pendingWorkerKeyRef.current = '';
        setAtlasTick((t) => t + 1);
      };
      biomeWorkerRef.current = worker;
      return () => {
        worker.terminate();
        biomeWorkerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  const pendingMetaRef = useRef<{
    camX: number;
    camZ: number;
    scale: number;
    cssW: number;
    cssH: number;
    dimension: PlayerDimension;
    seed: string;
    depthMode: 'surface' | 'cave';
  }>({
    camX: 0,
    camZ: 0,
    scale: 0.9,
    cssW: 800,
    cssH: 600,
    dimension: 'overworld',
    seed: 'nebula-craft',
    depthMode: 'surface',
  });

  // Search results for quick jump
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: Array<{ key: string; label: string; sub: string; x: number; z: number; dim: PlayerDimension; item: SelectedMapItem }> = [];
    for (const p of liveMap.players) {
      if (p.name.toLowerCase().includes(q)) {
        hits.push({ key: `p:${p.name}`, label: p.name, sub: `Player · ${DIMENSION_META[p.dimension].short}`, x: p.x, z: p.z, dim: p.dimension, item: { kind: 'player', data: p } });
      }
    }
    for (const s of liveMap.structures) {
      if (s.label.toLowerCase().includes(q) || s.type.toLowerCase().includes(q)) {
        hits.push({ key: `s:${s.id}`, label: s.label, sub: `${STRUCTURE_META[s.type].label} · ${DIMENSION_META[s.dimension].short}`, x: s.x, z: s.z, dim: s.dimension, item: { kind: 'structure', data: s } });
      }
    }
    for (const d of liveMap.deaths) {
      if (d.playerName.toLowerCase().includes(q) || 'death'.includes(q)) {
        hits.push({ key: `d:${d.id}`, label: `Death: ${d.playerName}`, sub: `${DIMENSION_META[d.dimension].short} · ${Math.round(d.x)}, ${Math.round(d.z)}`, x: d.x, z: d.z, dim: d.dimension, item: { kind: 'death', data: d } });
      }
    }
    for (const w of sim.playerRecords.waypoints) {
      if (w.name.toLowerCase().includes(q)) {
        hits.push({ key: `w:${w.id}`, label: w.name, sub: `Waypoint · ${DIMENSION_META[w.dimension].short}`, x: w.x, z: w.z, dim: w.dimension, item: { kind: 'waypoint', data: w } });
      }
    }
    for (const e of liveMap.entities) {
      if (hits.length >= 12) break;
      if (e.label.toLowerCase().includes(q) || e.typeId.toLowerCase().includes(q)) {
        hits.push({ key: `e:${e.id}`, label: e.label, sub: `${ENTITY_CATEGORY_META[e.category].label} · ${Math.round(e.x)}, ${Math.round(e.z)}`, x: e.x, z: e.z, dim: e.dimension, item: { kind: 'entity', data: e } });
      }
    }
    return hits.slice(0, 10);
  }, [liveMap.deaths, liveMap.entities, liveMap.players, liveMap.structures, searchQuery, sim.playerRecords.waypoints]);

  const toggleLayer = (key: keyof MapLayers) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const focusCoords = useCallback((x: number, z: number, nextDim?: PlayerDimension, nextScale?: number) => {
    userMovedCameraRef.current = true;
    if (nextDim && nextDim !== dimension) setDimension(nextDim);
    setCamera((prev) => ({
      x: Math.round(x),
      z: Math.round(z),
      scale: nextScale ?? prev.scale,
    }));
  }, [dimension]);

  // Auto-center once on live player or world spawn if user has not manually panned yet
  useEffect(() => {
    if (userMovedCameraRef.current) return;
    const targetPlayer = dimPlayers[0] ?? liveMap.players[0];
    if (sim.backendConnected && targetPlayer) {
      const key = `player:${targetPlayer.name}:${liveMap.worldFolder ?? ''}`;
      if (autoCenteredKeyRef.current === key) return;
      autoCenteredKeyRef.current = key;
      if (targetPlayer.dimension !== dimension) setDimension(targetPlayer.dimension);
      setCamera((prev) => ({
        x: Math.round(targetPlayer.x),
        z: Math.round(targetPlayer.z),
        scale: Math.max(prev.scale, 1.1),
      }));
      return;
    }
    if (sim.backendConnected && liveMap.worldSpawn) {
      const key = `spawn:${liveMap.worldFolder ?? ''}:${liveMap.worldSpawn.x}:${liveMap.worldSpawn.z}`;
      if (autoCenteredKeyRef.current === key) return;
      autoCenteredKeyRef.current = key;
      setCamera((prev) => ({
        ...prev,
        x: Math.round(liveMap.worldSpawn!.x),
        z: Math.round(liveMap.worldSpawn!.z),
      }));
    }
  }, [dimPlayers, dimension, liveMap.players, liveMap.worldFolder, liveMap.worldSpawn, sim.backendConnected]);

  const handleGoToCoords = (e: React.FormEvent) => {
    e.preventDefault();
    const nx = Number(goToX);
    const nz = Number(goToZ);
    if (!Number.isFinite(nx) || !Number.isFinite(nz)) return;
    focusCoords(nx, nz, undefined, Math.max(camera.scale, 1.0));
  };

  const handleFindBiome = () => {
    if (!hasKnownSeed) {
      sim.notify(
        'warning',
        'World seed unavailable',
        'Start the world once to read RandomSeed from level.dat, or enter a seed in Seed Preview.',
      );
      return;
    }
    const meta = BIOME_VISUALS[biomeFinderId];
    const targetDepth = meta?.underground ? 'cave' : depthMode;
    if (meta?.underground && depthMode !== 'cave') {
      setDepthMode('cave');
    }
    const found = findNearestBiome121({
      seed: effectiveSeedText,
      dimension,
      targetBiomeId: biomeFinderId,
      originX: camera.x,
      originZ: camera.z,
      depthMode: targetDepth,
      maxRadius: 6400,
      stepBlocks: 48,
    });
    if (!found) {
      sim.notify('warning', 'Biome not within 6,400m', `Could not locate ${meta?.name ?? biomeFinderId} around current view.`);
      return;
    }
    setFinderHighlight({ x: found.x, z: found.z, name: found.name, dimension });
    focusCoords(found.x, found.z, dimension, Math.max(camera.scale, 0.7));
    sim.notify('success', `Found ${found.name}`, `${found.x}, ${found.z} (${found.distance} blocks away).`);
  };

  const handleRandomSeed = () => {
    const next = String(Math.floor((Math.random() - 0.5) * 2_000_000_000));
    setPreviewSeedOverride(next);
  };

  const handleInstallPack = async () => {
    setPackBusy(true);
    try {
      await sim.installLiveMapPackToActiveWorld();
    } finally {
      setPackBusy(false);
    }
  };

  const handleRemovePack = async () => {
    setPackBusy(true);
    try {
      await sim.removeLiveMapPackFromActiveWorld();
    } finally {
      setPackBusy(false);
    }
  };

  const handleScanWorld = async (source: 'latest-snapshot' | 'active-world') => {
    setScanBusy(true);
    try {
      await sim.scanMapWorldTerrain(source);
    } finally {
      setScanBusy(false);
    }
  };

  // Draw function (pure canvas, 60 FPS friendly)
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const cssW = Math.max(240, Math.floor(rect.width));
    const cssH = Math.max(360, Math.floor(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dimMeta = DIMENSION_META[dimension];
    ctx.fillStyle = dimMeta.bg;
    ctx.fillRect(0, 0, cssW, cssH);

    const toScreenX = (wx: number) => (wx - camera.x) * camera.scale + cssW / 2;
    const toScreenY = (wz: number) => (wz - camera.z) * camera.scale + cssH / 2;

    const minWX = camera.x - cssW / 2 / camera.scale;
    const maxWX = camera.x + cssW / 2 / camera.scale;
    const minWZ = camera.z - cssH / 2 / camera.scale;
    const maxWZ = camera.z + cssH / 2 / camera.scale;

    // 1. 1.21 Multi-Noise Biome Atlas with Hillshading (only when a real or overridden seed exists)
    if (layers.seedBiomes && liveMap.settings.seedPreviewEnabled && hasKnownSeed) {
      const stepPx = 3;
      const effectiveDepth = dimension === 'overworld' ? depthMode : 'surface';
      const cacheKey = `${dimension}:${effectiveSeedText}:${effectiveDepth}:${cssW}:${cssH}:${Math.round(camera.x * camera.scale)}:${Math.round(camera.z * camera.scale)}:${camera.scale.toFixed(3)}`;
      const cached = biomeCacheRef.current;

      if (!cached || cached.key !== cacheKey) {
        if (biomeWorkerRef.current) {
          if (pendingWorkerKeyRef.current !== cacheKey) {
            pendingWorkerKeyRef.current = cacheKey;
            const reqId = workerRequestIdRef.current + 1;
            workerRequestIdRef.current = reqId;
            pendingMetaRef.current = {
              camX: camera.x,
              camZ: camera.z,
              scale: camera.scale,
              cssW,
              cssH,
              dimension,
              seed: effectiveSeedText,
              depthMode: effectiveDepth,
            };
            const req: BiomeWorkerRequest = {
              requestId: reqId,
              cacheKey,
              seed: effectiveSeedText,
              dimension,
              depthMode: effectiveDepth,
              camX: camera.x,
              camZ: camera.z,
              scale: camera.scale,
              cssW,
              cssH,
              stepPx,
            };
            biomeWorkerRef.current.postMessage(req);
          }
        } else {
          // Synchronous fallback when Web Workers are unavailable
          const buf = renderBiomeAtlasBuffer({
            seed: effectiveSeedText,
            dimension,
            depthMode: effectiveDepth,
            width: cssW,
            height: cssH,
            camX: camera.x,
            camZ: camera.z,
            scale: camera.scale,
            cssW,
            cssH,
            stepPx: 4,
          });
          const off = document.createElement('canvas');
          off.width = buf.cols;
          off.height = buf.rows;
          const octx = off.getContext('2d');
          if (octx) {
            const img = octx.createImageData(buf.cols, buf.rows);
            img.data.set(buf.rgba);
            octx.putImageData(img, 0, 0);
          }
          biomeCacheRef.current = {
            key: cacheKey,
            canvas: off,
            camX: camera.x,
            camZ: camera.z,
            scale: camera.scale,
            cssW,
            cssH,
            dimension,
            seed: effectiveSeedText,
            depthMode: effectiveDepth,
          };
        }
      }

      const drawSrc = biomeCacheRef.current;
      if (
        drawSrc
        && drawSrc.dimension === dimension
        && drawSrc.seed === effectiveSeedText
        && drawSrc.depthMode === effectiveDepth
      ) {
        ctx.save();
        ctx.globalAlpha = dimTerrainTiles.length > 0 || dimCells.length > 0 ? 0.45 : 0.72;
        ctx.imageSmoothingEnabled = false;
        if (drawSrc.key === cacheKey) {
          ctx.drawImage(drawSrc.canvas, 0, 0, cssW, cssH);
        } else {
          // Reproject previous atlas smoothly during pan/zoom while worker renders crisp frame
          const oldMinX = drawSrc.camX - drawSrc.cssW / 2 / drawSrc.scale;
          const oldMinZ = drawSrc.camZ - drawSrc.cssH / 2 / drawSrc.scale;
          const oldW = drawSrc.cssW / drawSrc.scale;
          const oldH = drawSrc.cssH / drawSrc.scale;
          ctx.drawImage(
            drawSrc.canvas,
            toScreenX(oldMinX),
            toScreenY(oldMinZ),
            oldW * camera.scale,
            oldH * camera.scale,
          );
        }
        ctx.restore();
      }
    }

    // 2. Real Explored Terrain (legacy cells beneath + crisp 4x4/16x16 hillshaded terrainTiles on top)
    if (layers.exploredChunks) {
      const chunkPx = 16 * camera.scale;
      if (dimCells.length > 0 && dimTerrainTiles.length === 0) {
        for (const cell of dimCells) {
          const sx = toScreenX(cell.cx * 16);
          const sy = toScreenY(cell.cz * 16);
          if (sx + chunkPx < 0 || sy + chunkPx < 0 || sx > cssW || sy > cssH) continue;
          ctx.fillStyle = cell.color;
          ctx.globalAlpha = 0.88;
          ctx.fillRect(sx, sy, Math.max(1, chunkPx), Math.max(1, chunkPx));
        }
        ctx.globalAlpha = 1;
      }

      if (dimTerrainTiles.length > 0) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        for (const tile of dimTerrainTiles) {
          const sx = toScreenX(tile.cx * 16);
          const sy = toScreenY(tile.cz * 16);
          if (sx + chunkPx < 0 || sy + chunkPx < 0 || sx > cssW || sy > cssH) continue;
          const key = `${tile.dimension}:${tile.cx}:${tile.cz}`;
          const sig = `${tile.res}:${tile.updatedAt}`;
          let entry = tileSpriteCacheRef.current.get(key);
          if (!entry || entry.sig !== sig) {
            entry = { sig, canvas: buildShadedTerrainTileCanvas(tile) };
            tileSpriteCacheRef.current.set(key, entry);
          }
          ctx.globalAlpha = 0.94;
          ctx.drawImage(entry.canvas, sx, sy, Math.max(1, chunkPx), Math.max(1, chunkPx));
          if (chunkPx >= 18 && tile.source === 'leveldb') {
            ctx.strokeStyle = 'rgba(255,255,255,0.06)';
            ctx.lineWidth = 0.5;
            ctx.strokeRect(sx, sy, chunkPx, chunkPx);
          }
        }
        ctx.restore();
      }
    }

    // 2b. Optional Slime Chunk overlay
    if (layers.slimeChunks && hasKnownSeed && dimension === 'overworld' && camera.scale >= 0.45) {
      const chunkPx = 16 * camera.scale;
      const startCX = Math.floor(minWX / 16);
      const endCX = Math.ceil(maxWX / 16);
      const startCZ = Math.floor(minWZ / 16);
      const endCZ = Math.ceil(maxWZ / 16);
      ctx.save();
      ctx.fillStyle = 'rgba(130, 235, 110, 0.34)';
      ctx.strokeStyle = 'rgba(130, 235, 110, 0.55)';
      ctx.lineWidth = 0.8;
      for (let cx = startCX; cx <= endCX; cx += 1) {
        for (let cz = startCZ; cz <= endCZ; cz += 1) {
          if (!isPreviewSlimeChunk(cx, cz, seedNum)) continue;
          const sx = toScreenX(cx * 16);
          const sy = toScreenY(cz * 16);
          ctx.fillRect(sx, sy, chunkPx, chunkPx);
          if (chunkPx >= 10) ctx.strokeRect(sx + 0.5, sy + 0.5, chunkPx - 1, chunkPx - 1);
        }
      }
      ctx.restore();
    }

    // 3. Adaptive Grid & Origin Crosshair
    if (layers.grid) {
      let gridStep = 16;
      if (camera.scale < 0.35) gridStep = 512;
      else if (camera.scale < 0.65) gridStep = 256;
      else if (camera.scale < 1.2) gridStep = 128;
      else if (camera.scale < 2.2) gridStep = 64;
      else if (camera.scale < 4.0) gridStep = 32;

      ctx.strokeStyle = dimMeta.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let wx = Math.floor(minWX / gridStep) * gridStep; wx <= maxWX; wx += gridStep) {
        const sx = Math.round(toScreenX(wx)) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, cssH);
      }
      for (let wz = Math.floor(minWZ / gridStep) * gridStep; wz <= maxWZ; wz += gridStep) {
        const sy = Math.round(toScreenY(wz)) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(cssW, sy);
      }
      ctx.stroke();

      ctx.font = '10px "JetBrains Mono Variable", monospace';
      ctx.fillStyle = 'rgba(243, 238, 252, 0.45)';
      for (let wx = Math.floor(minWX / gridStep) * gridStep; wx <= maxWX; wx += gridStep) {
        const sx = toScreenX(wx);
        if (sx > 24 && sx < cssW - 24) ctx.fillText(String(wx), sx + 4, 14);
      }
      for (let wz = Math.floor(minWZ / gridStep) * gridStep; wz <= maxWZ; wz += gridStep) {
        const sy = toScreenY(wz);
        if (sy > 24 && sy < cssH - 24) ctx.fillText(String(wz), 6, sy - 4);
      }

      const ox = toScreenX(0);
      const oy = toScreenY(0);
      if (ox >= -20 && ox <= cssW + 20 && oy >= -20 && oy <= cssH + 20) {
        ctx.strokeStyle = 'rgba(243, 238, 252, 0.6)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(ox - 10, oy);
        ctx.lineTo(ox + 10, oy);
        ctx.moveTo(ox, oy - 10);
        ctx.lineTo(ox, oy + 10);
        ctx.stroke();
      }
    }

    // 4. Chunkbase-style Seed Preview Structures (approximate only; off by default)
    if (layers.seedStructures && liveMap.settings.seedPreviewEnabled && hasKnownSeed) {
      const previews = generatePreviewStructures(seedNum, dimension, minWX, maxWX, minWZ, maxWZ, 72);
      lastPreviewStructuresRef.current = previews;
      for (const st of previews) {
        const sx = toScreenX(st.x);
        const sy = toScreenY(st.z);
        const meta = STRUCTURE_META[st.type];
        const isSelected = selectedItem?.kind === 'preview-structure' && selectedItem.data.id === st.id;

        ctx.save();
        ctx.globalAlpha = isSelected ? 1 : 0.82;
        ctx.beginPath();
        ctx.arc(sx, sy, isSelected ? 11 : 8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(11, 9, 18, 0.8)';
        ctx.fill();
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = isSelected ? '#F3EEFC' : meta.color;
        ctx.lineWidth = isSelected ? 2 : 1.5;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = meta.color;
        ctx.font = 'bold 9px "JetBrains Mono Variable", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(meta.short, sx, sy + 0.5);
        ctx.restore();
      }
    } else {
      lastPreviewStructuresRef.current = [];
    }

    // 4b. Biome Finder beacon highlight
    if (finderHighlight && finderHighlight.dimension === dimension) {
      const bx = toScreenX(finderHighlight.x);
      const by = toScreenY(finderHighlight.z);
      ctx.save();
      ctx.strokeStyle = '#69E5EA';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(bx, by, 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '600 10px "Space Grotesk Variable", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#69E5EA';
      ctx.fillText(finderHighlight.name, bx, by + 24);
      ctx.restore();
    }

    // 5. Player Breadcrumb Trails
    if (layers.playerTrails && dimTrails.length > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(155, 230, 176, 0.42)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      for (const trail of dimTrails) {
        ctx.beginPath();
        trail.points.forEach((pt, idx) => {
          const tx = toScreenX(pt.x);
          const ty = toScreenY(pt.z);
          if (idx === 0) ctx.moveTo(tx, ty);
          else ctx.lineTo(tx, ty);
        });
        ctx.stroke();
      }
      ctx.restore();
    }

    // 6. Entities & Mobs
    for (const ent of dimEntities) {
      if (ent.category === 'hostile' && !layers.hostileMobs) continue;
      if (ent.category === 'passive' && !layers.passiveMobs) continue;
      if ((ent.category === 'item' || ent.category === 'vehicle' || ent.category === 'projectile' || ent.category === 'other') && !layers.entities) continue;

      const sx = toScreenX(ent.x);
      const sy = toScreenY(ent.z);
      if (sx < -24 || sy < -24 || sx > cssW + 24 || sy > cssH + 24) continue;

      const isSelected = selectedItem?.kind === 'entity' && selectedItem.data.id === ent.id;
      const color = ENTITY_CATEGORY_META[ent.category].color;

      ctx.save();
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(sx, sy, 10, 0, Math.PI * 2);
        ctx.strokeStyle = '#F3EEFC';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      ctx.fillStyle = color;
      if (ent.category === 'hostile') {
        ctx.beginPath();
        ctx.moveTo(sx, sy - 5.5);
        ctx.lineTo(sx + 5, sy + 4.5);
        ctx.lineTo(sx - 5, sy + 4.5);
        ctx.closePath();
        ctx.fill();
      } else if (ent.category === 'item' || ent.category === 'vehicle') {
        ctx.fillRect(sx - 3.5, sy - 3.5, 7, 7);
      } else {
        ctx.beginPath();
        ctx.arc(sx, sy, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      if (camera.scale >= 1.8 || isSelected) {
        ctx.font = '10px "Space Grotesk Variable", sans-serif';
        ctx.fillStyle = 'rgba(243,238,252,0.88)';
        ctx.textAlign = 'center';
        ctx.fillText(ent.label, sx, sy + 14);
      }
      ctx.restore();
    }

    // 7. Death Points (crimson X marker)
    if (layers.deaths && dimDeaths.length > 0) {
      for (const d of dimDeaths) {
        const sx = toScreenX(d.x);
        const sy = toScreenY(d.z);
        if (sx < -32 || sy < -32 || sx > cssW + 32 || sy > cssH + 32) continue;
        const isSelected = selectedItem?.kind === 'death' && selectedItem.data.id === d.id;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, isSelected ? 12 : 9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(20, 10, 16, 0.88)';
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#F3EEFC' : '#FF5C6C';
        ctx.lineWidth = isSelected ? 2.2 : 1.6;
        ctx.stroke();

        ctx.strokeStyle = '#FF5C6C';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx - 4, sy - 4);
        ctx.lineTo(sx + 4, sy + 4);
        ctx.moveTo(sx + 4, sy - 4);
        ctx.lineTo(sx - 4, sy + 4);
        ctx.stroke();

        if (camera.scale >= 0.6 || isSelected) {
          ctx.font = '600 10px "Space Grotesk Variable", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#FF8F92';
          ctx.fillText(`† ${d.playerName}`, sx, sy + 19);
        }
        ctx.restore();
      }
    }

    // 8. Verified / Manual / In-Game Chat Structures (solid hex badges)
    if (layers.structures) {
      for (const st of dimStructures) {
        const sx = toScreenX(st.x);
        const sy = toScreenY(st.z);
        if (sx < -40 || sy < -40 || sx > cssW + 40 || sy > cssH + 40) continue;
        const meta = STRUCTURE_META[st.type];
        const isSelected = selectedItem?.kind === 'structure' && selectedItem.data.id === st.id;

        ctx.save();
        if (isSelected) {
          ctx.beginPath();
          ctx.arc(sx, sy, 15, 0, Math.PI * 2);
          ctx.strokeStyle = '#F3EEFC';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.beginPath();
        for (let i = 0; i < 6; i += 1) {
          const a = (Math.PI / 3) * i - Math.PI / 6;
          const vx = sx + Math.cos(a) * 10;
          const vy = sy + Math.sin(a) * 10;
          if (i === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fillStyle = '#15111F';
        ctx.fill();
        ctx.strokeStyle = meta.color;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = meta.color;
        ctx.font = 'bold 10px "JetBrains Mono Variable", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(meta.short, sx, sy + 0.5);

        if (camera.scale >= 0.55 || isSelected) {
          ctx.font = '600 11px "Space Grotesk Variable", sans-serif';
          ctx.textBaseline = 'top';
          ctx.fillStyle = 'rgba(11, 9, 18, 0.82)';
          const tw = ctx.measureText(st.label).width;
          ctx.fillRect(sx - tw / 2 - 4, sy + 13, tw + 8, 16);
          ctx.fillStyle = '#F3EEFC';
          ctx.fillText(st.label, sx, sy + 15);
        }
        ctx.restore();
      }
    }

    // 9. Waypoints (synced from Player Manager)
    if (layers.waypoints) {
      for (const wp of dimWaypoints) {
        const sx = toScreenX(wp.x);
        const sy = toScreenY(wp.z);
        if (sx < -40 || sy < -40 || sx > cssW + 40 || sy > cssH + 40) continue;
        const isSelected = selectedItem?.kind === 'waypoint' && selectedItem.data.id === wp.id;
        const color = wp.isJail ? '#FF8F92' : '#69E5EA';

        ctx.save();
        if (isSelected) {
          ctx.beginPath();
          ctx.arc(sx, sy, 13, 0, Math.PI * 2);
          ctx.strokeStyle = '#F3EEFC';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(sx, sy - 9);
        ctx.lineTo(sx + 8, sy);
        ctx.lineTo(sx, sy + 9);
        ctx.lineTo(sx - 8, sy);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#0B0912';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        if (camera.scale >= 0.55 || isSelected) {
          ctx.font = '600 10px "Space Grotesk Variable", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = color;
          ctx.fillText(wp.name, sx, sy + 19);
        }
        ctx.restore();
      }
    }

    // 10. Pending cursor pin marker
    if (pendingCoords) {
      const px = toScreenX(pendingCoords.x);
      const py = toScreenY(pendingCoords.z);
      ctx.save();
      ctx.strokeStyle = '#A78BFA';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(px, py, 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#A78BFA';
      ctx.fill();
      ctx.restore();
    }

    // 11. Live Players
    if (layers.players) {
      for (const p of dimPlayers) {
        const sx = toScreenX(p.x);
        const sy = toScreenY(p.z);
        if (sx < -40 || sy < -40 || sx > cssW + 40 || sy > cssH + 40) continue;
        const isSelected = selectedItem?.kind === 'player' && selectedItem.data.name === p.name;

        ctx.save();
        const rad = ((p.yaw + 90) * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.arc(sx, sy, 22, rad - 0.42, rad + 0.42);
        ctx.closePath();
        ctx.fillStyle = 'rgba(155, 230, 176, 0.24)';
        ctx.fill();

        if (isSelected) {
          ctx.beginPath();
          ctx.arc(sx, sy, 14, 0, Math.PI * 2);
          ctx.strokeStyle = '#A78BFA';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(sx, sy, 8.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0B0912';
        ctx.fill();
        ctx.strokeStyle = '#9BE6B0';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        if (p.health !== null && p.maxHealth && p.maxHealth > 0) {
          const ratio = Math.max(0, Math.min(1, p.health / p.maxHealth));
          ctx.beginPath();
          ctx.arc(sx, sy, 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
          ctx.strokeStyle = ratio > 0.5 ? '#9BE6B0' : ratio > 0.25 ? '#FFB875' : '#FF8F92';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }

        ctx.font = 'bold 11px "Space Grotesk Variable", sans-serif';
        const tw = ctx.measureText(p.name).width;
        ctx.fillStyle = 'rgba(11, 9, 18, 0.88)';
        ctx.fillRect(sx - tw / 2 - 5, sy - 27, tw + 10, 16);
        ctx.strokeStyle = isSelected ? '#A78BFA' : 'rgba(155, 230, 176, 0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx - tw / 2 - 5, sy - 27, tw + 10, 16);
        ctx.fillStyle = '#F3EEFC';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.name, sx, sy - 19);
        ctx.restore();
      }
    }
  }, [
    atlasTick,
    camera,
    depthMode,
    dimCells,
    dimDeaths,
    dimEntities,
    dimPlayers,
    dimStructures,
    dimTerrainTiles,
    dimTrails,
    dimWaypoints,
    dimension,
    effectiveSeedText,
    finderHighlight,
    hasKnownSeed,
    layers,
    liveMap.settings.seedPreviewEnabled,
    pendingCoords,
    seedNum,
    selectedItem,
  ]);

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas, isFullscreen]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => renderCanvas());
    ro.observe(el);
    return () => ro.disconnect();
  }, [renderCanvas]);

  const pointerToWorld = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const wx = (sx - rect.width / 2) / camera.scale + camera.x;
    const wz = (sy - rect.height / 2) / camera.scale + camera.z;
    return { sx, sy, wx, wz, width: rect.width, height: rect.height };
  }, [camera]);

  const hitTest = useCallback((sx: number, sy: number, width: number, height: number): SelectedMapItem | null => {
    const toSX = (wx: number) => (wx - camera.x) * camera.scale + width / 2;
    const toSY = (wz: number) => (wz - camera.z) * camera.scale + height / 2;

    if (layers.players) {
      for (const p of dimPlayers) {
        if (Math.hypot(toSX(p.x) - sx, toSY(p.z) - sy) <= 15) return { kind: 'player', data: p };
      }
    }
    if (layers.deaths) {
      for (const d of dimDeaths) {
        if (Math.hypot(toSX(d.x) - sx, toSY(d.z) - sy) <= 14) return { kind: 'death', data: d };
      }
    }
    if (layers.waypoints) {
      for (const w of dimWaypoints) {
        if (Math.hypot(toSX(w.x) - sx, toSY(w.z) - sy) <= 14) return { kind: 'waypoint', data: w };
      }
    }
    if (layers.structures) {
      for (const s of dimStructures) {
        if (Math.hypot(toSX(s.x) - sx, toSY(s.z) - sy) <= 14) return { kind: 'structure', data: s };
      }
    }
    for (const e of dimEntities) {
      if (e.category === 'hostile' && !layers.hostileMobs) continue;
      if (e.category === 'passive' && !layers.passiveMobs) continue;
      if ((e.category === 'item' || e.category === 'vehicle' || e.category === 'projectile' || e.category === 'other') && !layers.entities) continue;
      if (Math.hypot(toSX(e.x) - sx, toSY(e.z) - sy) <= 11) return { kind: 'entity', data: e };
    }
    if (layers.seedStructures) {
      for (const ps of lastPreviewStructuresRef.current) {
        if (Math.hypot(toSX(ps.x) - sx, toSY(ps.z) - sy) <= 11) return { kind: 'preview-structure', data: ps };
      }
    }
    return null;
  }, [camera, dimDeaths, dimEntities, dimPlayers, dimStructures, dimWaypoints, layers]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragStateRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      camX: camera.x,
      camZ: camera.z,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = pointerToWorld(e.clientX, e.clientY);
    if (pt) {
      const ix = Math.round(pt.wx);
      const iz = Math.round(pt.wz);
      const cx = Math.floor(ix / 16);
      const cz = Math.floor(iz / 16);
      const realTile = terrainTileLookup.get(`${cx}:${cz}`);
      if (realTile) {
        const res = realTile.res === 16 ? 16 : 4;
        const lx = Math.max(0, Math.min(15, ix - cx * 16));
        const lz = Math.max(0, Math.min(15, iz - cz * 16));
        const gx = res === 16 ? lx : Math.floor(lx / 4);
        const gz = res === 16 ? lz : Math.floor(lz / 4);
        const yVal = realTile.heights[gz * res + gx] ?? 64;
        setHoverInfo({
          x: ix,
          y: yVal,
          z: iz,
          biome: realTile.biome,
          yMeasured: true,
          isEstimate: false,
        });
      } else {
        const realCell = biomeCellLookup.get(`${cx}:${cz}`);
        if (realCell) {
          setHoverInfo({
            x: ix,
            y: null,
            z: iz,
            biome: realCell.biome,
            yMeasured: true,
            isEstimate: false,
          });
        } else if (layers.seedBiomes && liveMap.settings.seedPreviewEnabled && hasKnownSeed) {
          const effectiveDepth = dimension === 'overworld' ? depthMode : 'surface';
          const sampler = createBiomeAtlasSampler(effectiveSeedText);
          const b = sampler.sample(ix, iz, dimension, effectiveDepth);
          setHoverInfo({
            x: ix,
            y: b.elevation,
            z: iz,
            biome: b.name,
            yMeasured: false,
            isEstimate: true,
          });
        } else {
          setHoverInfo({
            x: ix,
            y: null,
            z: iz,
            biome: 'Unexplored',
            yMeasured: false,
            isEstimate: false,
          });
        }
      }
    }
    const ds = dragStateRef.current;
    if (!ds.active) return;
    const dx = e.clientX - ds.startX;
    const dy = e.clientY - ds.startY;
    if (Math.hypot(dx, dy) > 4) {
      ds.moved = true;
      userMovedCameraRef.current = true;
    }
    if (ds.moved) {
      setCamera((prev) => ({
        ...prev,
        x: ds.camX - dx / prev.scale,
        z: ds.camZ - dy / prev.scale,
      }));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    dragStateRef.current.active = false;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (ds.moved) return;

    const pt = pointerToWorld(e.clientX, e.clientY);
    if (!pt) return;

    if (cursorMode === 'pin-structure' || cursorMode === 'pin-waypoint' || cursorMode === 'tp-player') {
      setPendingCoords({ x: Math.round(pt.wx), z: Math.round(pt.wz) });
      setSelectedItem(null);
      return;
    }

    const hit = hitTest(pt.sx, pt.sy, pt.width, pt.height);
    setSelectedItem(hit);
    setPendingCoords(null);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    userMovedCameraRef.current = true;
    const factor = e.deltaY < 0 ? 1.16 : 0.86;
    setCamera((prev) => ({
      ...prev,
      scale: Math.max(0.2, Math.min(8, prev.scale * factor)),
    }));
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingCoords || !pinLabel.trim()) return;
    setSavingPin(true);
    try {
      const yNum = Number(pinY);
      const safeY = Number.isFinite(yNum) ? Math.round(yNum) : 72;
      if (cursorMode === 'pin-structure') {
        const ok = await sim.addMapStructure({
          type: pinType,
          label: pinLabel.trim(),
          x: pendingCoords.x,
          y: safeY,
          z: pendingCoords.z,
          dimension,
        });
        if (ok) {
          setPinLabel('');
          setPendingCoords(null);
          setCursorMode('inspect');
        }
      } else if (cursorMode === 'pin-waypoint') {
        const ok = await sim.saveWaypoint({
          name: pinLabel.trim(),
          x: pendingCoords.x,
          y: safeY,
          z: pendingCoords.z,
          dimension,
          isJail: pinJail,
        });
        if (ok) {
          setPinLabel('');
          setPinJail(false);
          setPendingCoords(null);
          setCursorMode('inspect');
        }
      }
    } finally {
      setSavingPin(false);
    }
  };

  const handleTeleportHere = async (x: number, y: number, z: number) => {
    const targetName = tpTargetPlayer || sim.players.find((p) => p.online)?.name;
    const player = sim.players.find((p) => p.name === targetName);
    if (!player) {
      sim.notify('warning', 'Select a player', 'Pick an online player to teleport.');
      return;
    }
    await sim.runPlayerAction(player.id, { action: 'tp-coords', x: Math.round(x), y: Math.round(y), z: Math.round(z) });
  };

  const onlineRosterPlayers = useMemo(() => sim.players.filter((p) => p.online), [sim.players]);
  const linkedHover = hoverInfo ? getLinkedCoords(hoverInfo.x, hoverInfo.z, dimension) : null;
  const scaleBarBlocks = useMemo(() => {
    const targetPx = 88;
    const raw = targetPx / camera.scale;
    const steps = [8, 16, 32, 64, 128, 256, 512, 1024];
    return steps.find((s) => s >= raw) ?? 1024;
  }, [camera.scale]);
  const scaleBarPx = Math.round(scaleBarBlocks * camera.scale);

  return (
    <div className={isFullscreen ? 'fixed inset-0 z-50 overflow-y-auto bg-[#0B0912] p-4 space-y-3' : 'space-y-4'}>
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-[#F3EEFC]">Live Map</h1>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#A297BC]">
              <span
                className={`h-2 w-2 rounded-full ${
                  !liveMap.settings.enabled
                    ? 'bg-[#FFB875]'
                    : liveMap.bridgeConnected
                      ? 'bg-[#9BE6B0]'
                      : 'bg-[#A297BC]/50'
                }`}
              />
              {!sim.backendConnected
                ? 'Demo Simulation'
                : !liveMap.settings.enabled
                  ? 'Paused'
                  : liveMap.bridgeConnected
                    ? `Live Bridge v${liveMap.packVersion ?? '2.2.0'}`
                    : 'Awaiting companion pack'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#A297BC] tabular-nums">
            {sim.activeWorld?.name ?? liveMap.worldFolder ?? sim.activeConfig.levelName ?? 'No world active'}
            {' · '}
            {counts.players} players · {counts.hostile + counts.passive} mobs · {counts.structures} pins · {counts.terrainTiles} terrain tiles
            {counts.highResTiles > 0 ? ` (${counts.highResTiles} 1:1)` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {liveMap.players.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const target = dimPlayers[0] ?? liveMap.players[0];
                if (target) focusCoords(target.x, target.z, target.dimension, Math.max(camera.scale, 1.2));
              }}
              className="nether-btn nether-btn--quiet h-8 px-3 text-xs whitespace-nowrap shrink-0"
              title="Center map on active player"
            >
              <LocateFixed size={13} aria-hidden="true" />
              <span>Player</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => focusCoords(liveMap.worldSpawn?.x ?? 0, liveMap.worldSpawn?.z ?? 0, 'overworld', 0.9)}
            className="nether-btn nether-btn--quiet h-8 px-3 text-xs whitespace-nowrap shrink-0"
            title={liveMap.worldSpawn ? `Center on world spawn (${liveMap.worldSpawn.x}, ${liveMap.worldSpawn.z})` : 'Center on 0, 0'}
          >
            <Crosshair size={13} aria-hidden="true" />
            <span>Spawn</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setGuiScreen('main');
              setPackGuiModalOpen(true);
            }}
            className="nether-btn nether-btn--quiet h-8 px-3 text-xs whitespace-nowrap shrink-0"
            title="Preview & test the in-game Bedrock Pack GUI (@minecraft/server-ui)"
          >
            <Gamepad2 size={13} aria-hidden="true" />
            <span>Pack GUI</span>
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen((f) => !f)}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen map'}
            className="nether-btn nether-btn--quiet h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
          >
            {isFullscreen ? <Minimize2 size={13} aria-hidden="true" /> : <Maximize2 size={13} aria-hidden="true" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
          </button>
          {canAdmin && (
            <>
              <button
                type="button"
                disabled={scanBusy}
                onClick={() => void handleScanWorld('latest-snapshot')}
                className="nether-btn nether-btn--quiet h-8 px-3 text-xs whitespace-nowrap shrink-0"
                title="Scan latest world snapshot for 1:1 block-resolution terrain"
              >
                <Database size={13} aria-hidden="true" />
                <span>{scanBusy ? 'Scanning…' : 'Scan 1:1'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                className={`nether-btn h-8 px-3 text-xs whitespace-nowrap shrink-0 ${settingsOpen ? 'nether-btn--primary' : 'nether-btn--quiet'}`}
              >
                <Settings2 size={13} aria-hidden="true" />
                <span>Settings</span>
              </button>
              <button
                type="button"
                disabled={packBusy}
                onClick={() => void handleInstallPack()}
                className="nether-btn nether-btn--primary h-8 px-3 text-xs whitespace-nowrap shrink-0"
              >
                {packStatus.installed && packStatus.active ? (
                  <PackageCheck size={13} aria-hidden="true" />
                ) : (
                  <PackagePlus size={13} aria-hidden="true" />
                )}
                <span>
                  {packBusy
                    ? 'Installing…'
                    : packStatus.installed && packStatus.active
                      ? 'Update Pack'
                      : 'Install on World'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void sim.downloadMapCompanionPack()}
                className="nether-btn nether-btn--quiet h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
                title="Download .mcpack archive"
                aria-label="Download .mcpack"
              >
                <Download size={13} aria-hidden="true" />
                <span className="hidden sm:inline">.mcpack</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Chunkbase 1.21 Seed Preview, Biome Finder & Go-to Coordinate Bar */}
      <div className="nc-surface flex flex-col gap-2.5 rounded-2xl p-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-[#A297BC]">Seed Preview</span>
          <input
            type="text"
            value={previewSeedOverride}
            onChange={(e) => setPreviewSeedOverride(e.target.value)}
            placeholder={worldSeed || 'Unknown seed (enter seed)…'}
            aria-label="Seed preview"
            className="h-8 w-44 rounded-lg bg-[#0B0912] px-2.5 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] placeholder:text-[#A297BC]/70"
          />
          <button
            type="button"
            onClick={handleRandomSeed}
            className="nether-btn nether-btn--quiet h-8 px-2.5 text-[11px] whitespace-nowrap shrink-0"
            title="Randomize preview seed"
          >
            <Dices size={12} aria-hidden="true" />
            <span>Random</span>
          </button>
          {previewSeedOverride && (
            <button
              type="button"
              onClick={() => setPreviewSeedOverride('')}
              className="nether-btn nether-btn--quiet h-8 px-2 text-[11px]"
              title="Reset to world seed"
            >
              <RotateCcw size={12} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Biome Finder */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#A297BC]">Find Biome</span>
          <select
            aria-label="Select biome to find"
            value={biomeFinderId}
            onChange={(e) => setBiomeFinderId(e.target.value)}
            className="h-8 max-w-[190px] rounded-lg bg-[#0B0912] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
          >
            {dimBiomeOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.underground ? `${opt.name} (Cave)` : opt.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleFindBiome}
            className="nether-btn nether-btn--quiet h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
          >
            <LocateFixed size={12} aria-hidden="true" />
            <span>Find</span>
          </button>
        </div>

        <form onSubmit={handleGoToCoords} className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#A297BC]">Go to</span>
          <label className="sr-only" htmlFor="map-goto-x">X coordinate</label>
          <input
            id="map-goto-x"
            type="number"
            value={goToX}
            onChange={(e) => setGoToX(e.target.value)}
            placeholder="X"
            className="h-8 w-20 rounded-lg bg-[#0B0912] px-2 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] tabular-nums"
          />
          <label className="sr-only" htmlFor="map-goto-z">Z coordinate</label>
          <input
            id="map-goto-z"
            type="number"
            value={goToZ}
            onChange={(e) => setGoToZ(e.target.value)}
            placeholder="Z"
            className="h-8 w-20 rounded-lg bg-[#0B0912] px-2 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] tabular-nums"
          />
          <button type="submit" className="nether-btn nether-btn--quiet h-8 px-3 text-xs whitespace-nowrap shrink-0">
            Go
          </button>
        </form>
      </div>

      {/* Dimension, Depth Slice & Action Toolbar */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Dimension switcher">
            {(['overworld', 'nether', 'the_end'] as const).map((dim) => {
              const meta = DIMENSION_META[dim];
              const active = dimension === dim;
              return (
                <button
                  key={dim}
                  type="button"
                  onClick={() => {
                    setDimension(dim);
                    setSelectedItem(null);
                    setPendingCoords(null);
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#2C2140] text-[#F3EEFC] ring-1 ring-[#A78BFA]/40'
                      : 'bg-[#15111F] text-[#A297BC] hover:bg-[#1C1728] hover:text-[#F3EEFC]'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.accent }} />
                  <span>{meta.short}</span>
                  {dimCounts[dim] > 0 && (
                    <span className="font-mono text-[10px] text-[#9BE6B0] tabular-nums">{dimCounts[dim]}</span>
                  )}
                </button>
              );
            })}
          </div>

          {dimension === 'overworld' && (
            <div className="flex items-center gap-1 rounded-lg bg-[#15111F] p-0.5 ring-1 ring-white/[0.06]" role="group" aria-label="Elevation depth slice">
              <button
                type="button"
                onClick={() => setDepthMode('surface')}
                className={`h-7 rounded-md px-2.5 text-[11px] font-medium whitespace-nowrap ${
                  depthMode === 'surface' ? 'bg-[#2C2140] text-[#F3EEFC]' : 'text-[#A297BC] hover:text-[#F3EEFC]'
                }`}
              >
                Surface
              </button>
              <button
                type="button"
                onClick={() => setDepthMode('cave')}
                className={`h-7 rounded-md px-2.5 text-[11px] font-medium whitespace-nowrap ${
                  depthMode === 'cave' ? 'bg-[#2C2140] text-[#69E5EA]' : 'text-[#A297BC] hover:text-[#F3EEFC]'
                }`}
              >
                Cave (-40)
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Search box */}
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#A297BC]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Jump to player, structure, mob…"
              className="h-8 w-56 rounded-lg bg-[#0B0912] pl-8 pr-7 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] placeholder:text-[#A297BC]/70 focus:outline-none focus:ring-[#A78BFA]/60"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A297BC] hover:text-[#F3EEFC]"
                aria-label="Clear map search"
              >
                <X size={12} />
              </button>
            )}
            {searchResults.length > 0 && (
              <div className="absolute left-0 right-0 top-9 z-30 max-h-64 overflow-y-auto rounded-xl bg-[#15111F] p-1 shadow-xl ring-1 ring-white/[0.1]">
                {searchResults.map((hit) => (
                  <button
                    key={hit.key}
                    type="button"
                    onClick={() => {
                      focusCoords(hit.x, hit.z, hit.dim, Math.max(camera.scale, 1.4));
                      setSelectedItem(hit.item);
                      setSearchQuery('');
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[#241A35]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#F3EEFC]">{hit.label}</div>
                      <div className="truncate text-[10px] text-[#A297BC]">{hit.sub}</div>
                    </div>
                    <span className="font-mono text-[10px] text-[#A297BC] tabular-nums">
                      {Math.round(hit.x)}, {Math.round(hit.z)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Cursor mode buttons */}
          <div className="flex items-center gap-1 rounded-lg bg-[#15111F] p-0.5 ring-1 ring-white/[0.06]" role="group" aria-label="Map click mode">
            <button
              type="button"
              onClick={() => { setCursorMode('inspect'); setPendingCoords(null); }}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium whitespace-nowrap ${cursorMode === 'inspect' ? 'bg-[#2C2140] text-[#F3EEFC]' : 'text-[#A297BC] hover:text-[#F3EEFC]'}`}
              title="Inspect markers"
            >
              <MousePointer2 size={12} />
              <span>Inspect</span>
            </button>
            {canOperate && (
              <>
                <button
                  type="button"
                  onClick={() => { setCursorMode('pin-structure'); setSelectedItem(null); }}
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium whitespace-nowrap ${cursorMode === 'pin-structure' ? 'bg-[#2C2140] text-[#E8C66A]' : 'text-[#A297BC] hover:text-[#F3EEFC]'}`}
                  title="Click map to pin structure"
                >
                  <Compass size={12} />
                  <span>Structure</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setCursorMode('pin-waypoint'); setSelectedItem(null); }}
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium whitespace-nowrap ${cursorMode === 'pin-waypoint' ? 'bg-[#2C2140] text-[#69E5EA]' : 'text-[#A297BC] hover:text-[#F3EEFC]'}`}
                  title="Click map to save waypoint"
                >
                  <MapPin size={12} />
                  <span>Waypoint</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setCursorMode('tp-player'); setSelectedItem(null); }}
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium whitespace-nowrap ${cursorMode === 'tp-player' ? 'bg-[#2C2140] text-[#9BE6B0]' : 'text-[#A297BC] hover:text-[#F3EEFC]'}`}
                  title="Click map to teleport player"
                >
                  <Navigation size={12} />
                  <span>TP</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Performance, Scan & Auto-Install Settings */}
      {settingsOpen && canAdmin && (
        <section className="nc-surface rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] font-medium text-[#B8AED0]">Entity Sample Radius ({draftRadius} blocks)</label>
              <input
                type="range"
                min={24}
                max={160}
                step={8}
                value={draftRadius}
                onChange={(e) => setDraftRadius(Number(e.target.value))}
                className="w-full accent-[#A78BFA]"
              />
            </div>
            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] font-medium text-[#B8AED0]">Max Entities Cap ({draftMaxEntities})</label>
              <input
                type="range"
                min={20}
                max={200}
                step={10}
                value={draftMaxEntities}
                onChange={(e) => setDraftMaxEntities(Number(e.target.value))}
                className="w-full accent-[#A78BFA]"
              />
            </div>
            <div className="md:col-span-6 flex flex-wrap items-center gap-2 md:justify-end">
              <button
                type="button"
                disabled={scanBusy}
                onClick={() => void handleScanWorld('active-world')}
                className="nether-btn nether-btn--quiet h-8 px-3 text-xs"
                title="Scan active world folder offline (requires server stopped)"
              >
                <Database size={12} />
                <span>Scan Offline DB</span>
              </button>
              <button
                type="button"
                onClick={() => void sim.updateLiveMapSettings({ enabled: !liveMap.settings.enabled })}
                className="nether-btn nether-btn--quiet h-8 px-3 text-xs"
              >
                {liveMap.settings.enabled ? <Pause size={12} /> : <Play size={12} />}
                <span>{liveMap.settings.enabled ? 'Pause Stream' : 'Resume Stream'}</span>
              </button>
              <button
                type="button"
                onClick={() => void sim.updateLiveMapSettings({ seedPreviewEnabled: !liveMap.settings.seedPreviewEnabled })}
                className="nether-btn nether-btn--quiet h-8 px-3 text-xs"
              >
                {liveMap.settings.seedPreviewEnabled ? <EyeOff size={12} /> : <Eye size={12} />}
                <span>{liveMap.settings.seedPreviewEnabled ? 'Hide Seed Preview' : 'Show Seed Preview'}</span>
              </button>
              <button
                type="button"
                onClick={() => void sim.clearMapExplored(dimension)}
                className="nether-btn nether-btn--quiet h-8 px-3 text-xs text-[#FF8F92]"
              >
                <Trash2 size={12} />
                <span>Clear Chunks</span>
              </button>
              <button
                type="button"
                onClick={() => void sim.updateLiveMapSettings({ sampleRadius: draftRadius, maxEntities: draftMaxEntities })}
                className="nether-btn nether-btn--primary h-8 px-3 text-xs"
              >
                Save Limits
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t border-white/[0.06] pt-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#F3EEFC]">
                <input
                  type="checkbox"
                  checked={liveMap.settings.inGameGuiEnabled}
                  onChange={(e) => void sim.updateLiveMapSettings({ inGameGuiEnabled: e.target.checked })}
                  className="h-4 w-4 rounded accent-[#A78BFA]"
                />
                <span>In-game Bedrock GUI (<span className="font-mono text-[#69E5EA]">!map</span> / <span className="font-mono text-[#69E5EA]">!gui</span>)</span>
              </label>
              <div className="flex items-center gap-2">
                <label htmlFor="map-gui-trigger-select" className="text-xs text-[#A297BC]">
                  Sneak + Item Trigger
                </label>
                <select
                  id="map-gui-trigger-select"
                  aria-label="In-game GUI trigger item"
                  value={liveMap.settings.guiTriggerItem}
                  disabled={!liveMap.settings.inGameGuiEnabled}
                  onChange={(e) => void sim.updateLiveMapSettings({ guiTriggerItem: e.target.value as LiveMapGuiTriggerItem })}
                  className="h-8 rounded-lg bg-[#0B0912] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] disabled:opacity-50"
                >
                  <option value="compass">Compass (Boussole)</option>
                  <option value="recovery_compass">Recovery Compass</option>
                  <option value="clock">Clock (Horloge)</option>
                  <option value="none">Chat only (!map / !gui)</option>
                </select>
              </div>
              <label
                className={`inline-flex items-center gap-2 text-xs ${
                  !liveMap.settings.inGameGuiEnabled || liveMap.settings.guiTriggerItem === 'none'
                    ? 'cursor-not-allowed text-[#A297BC]/60'
                    : 'cursor-pointer text-[#F3EEFC]'
                }`}
                title="Automatically give the trigger item once on join if missing from inventory"
              >
                <input
                  type="checkbox"
                  aria-label="Give trigger item on join"
                  checked={liveMap.settings.guiGiveTriggerItemOnJoin}
                  disabled={!liveMap.settings.inGameGuiEnabled || liveMap.settings.guiTriggerItem === 'none'}
                  onChange={(e) => void sim.updateLiveMapSettings({ guiGiveTriggerItemOnJoin: e.target.checked })}
                  className="h-4 w-4 rounded accent-[#A78BFA] disabled:opacity-50"
                />
                <span>Give item on join</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#F3EEFC]">
                <input
                  type="checkbox"
                  checked={liveMap.settings.autoInstallOnNewWorlds}
                  onChange={(e) => void sim.updateLiveMapSettings({ autoInstallOnNewWorlds: e.target.checked })}
                  className="h-4 w-4 rounded accent-[#A78BFA]"
                />
                <span>Auto-install on new worlds</span>
              </label>
            </div>
            {packStatus.installed && (
              <button
                type="button"
                disabled={packBusy}
                onClick={() => void handleRemovePack()}
                className="text-xs text-[#FF8F92] hover:underline self-start lg:self-center whitespace-nowrap"
              >
                Remove pack from active world
              </button>
            )}
          </div>
          <p className="text-[11px] text-[#A297BC]">
            Companion pack v2.2.0 (Bedrock 1.20.40+ &amp; 1.21+) includes native Bedrock forms (<span className="font-mono text-[#F3EEFC]">@minecraft/server-ui</span>) via <span className="font-mono text-[#F3EEFC]">!map</span> / <span className="font-mono text-[#F3EEFC]">!gui</span> or optional Sneak + Trigger Item (enable <span className="text-[#F3EEFC]">Give item on join</span> to auto-grant on spawn if missing), plus 4x4 terrain relief and death markers. Click <span className="text-[#F3EEFC]">Update Pack</span> after changing pack settings.
          </p>
        </section>
      )}

      {/* Main Split Workspace: Canvas + Inspector */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Interactive Canvas Viewport */}
        <section
          ref={containerRef}
          aria-label="Interactive live world map"
          className={`relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0E1520] xl:col-span-9 ${
            isFullscreen ? 'h-[calc(100vh-170px)] min-h-[480px]' : 'h-[560px] min-h-[440px] xl:h-[660px]'
          }`}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              dragStateRef.current.active = false;
              setHoverInfo(null);
            }}
            onWheel={handleWheel}
            className={`h-full w-full touch-none select-none ${
              cursorMode === 'inspect' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
            }`}
          />

          {/* Top-left Mode / Seed / Reality Status Badges */}
          <div className="pointer-events-none absolute left-3 top-3 right-14 flex flex-wrap items-center gap-2">
            {!sim.backendConnected && (
              <span className="rounded-lg bg-[#2B1F10]/90 px-2.5 py-1 text-[11px] font-medium text-[#FFB875] backdrop-blur-sm ring-1 ring-[#FFB875]/35">
                Demo Simulation (sample coordinates, not your server)
              </span>
            )}
            {sim.backendConnected && !liveMap.settings.enabled && (
              <span className="pointer-events-auto inline-flex items-center gap-2 rounded-lg bg-[#2B1F10]/92 px-2.5 py-1 text-[11px] font-medium text-[#FFB875] backdrop-blur-sm ring-1 ring-[#FFB875]/40">
                <span>Live Map stream is paused</span>
                {canAdmin && (
                  <button
                    type="button"
                    onClick={() => void sim.updateLiveMapSettings({ enabled: true })}
                    className="rounded bg-[#FFB875]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#F3EEFC] hover:bg-[#FFB875]/35"
                  >
                    Resume
                  </button>
                )}
              </span>
            )}
            {sim.backendConnected && liveMap.settings.enabled && !liveMap.bridgeConnected && (
              <span className="rounded-lg bg-[#0B0912]/86 px-2.5 py-1 text-[11px] text-[#B8AED0] backdrop-blur-sm ring-1 ring-white/[0.1]">
                {packStatus.installed && packStatus.active
                  ? 'Waiting for Bedrock live packets (start server / join world)…'
                  : 'Install companion pack on active world to stream live players & terrain'}
              </span>
            )}
            {layers.seedBiomes && liveMap.settings.seedPreviewEnabled && hasKnownSeed && (
              <span className="rounded-lg bg-[#0B0912]/80 px-2.5 py-1 font-mono text-[10px] text-[#B8AED0] backdrop-blur-sm ring-1 ring-white/[0.08]">
                Seed: {effectiveSeedText.slice(0, 18)}{dimension === 'overworld' && depthMode === 'cave' ? ' · Cave Y=-40' : ''}
              </span>
            )}
            {sim.backendConnected && !hasKnownSeed && (
              <span className="rounded-lg bg-[#0B0912]/80 px-2.5 py-1 text-[10px] text-[#A297BC] backdrop-blur-sm ring-1 ring-white/[0.08]">
                Seed unknown — showing explored world terrain only
              </span>
            )}
            {cursorMode !== 'inspect' && (
              <span className="rounded-lg bg-[#2C2140]/90 px-2.5 py-1 text-[11px] font-medium text-[#F3EEFC] ring-1 ring-[#A78BFA]/45">
                {cursorMode === 'pin-structure'
                  ? 'Click map to place structure marker'
                  : cursorMode === 'pin-waypoint'
                    ? 'Click map to save waypoint'
                    : 'Click map to teleport player'}
              </span>
            )}
          </div>

          {/* Bottom-left Cursor Telemetry (X/Y/Z, Nether 1:8, Chunk, Biome) & Scale Bar */}
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg bg-[#0B0912]/86 px-2.5 py-1 font-mono text-[11px] text-[#F3EEFC] backdrop-blur-sm ring-1 ring-white/[0.08] tabular-nums">
              {hoverInfo ? (
                <>
                  <span>
                    X {hoverInfo.x} · {hoverInfo.y === null ? 'Y —' : hoverInfo.yMeasured ? `Y ${hoverInfo.y}` : `~Y ${hoverInfo.y} (est.)`} · Z {hoverInfo.z}
                  </span>
                  {linkedHover && (
                    <>
                      <span className="text-[#A297BC]">|</span>
                      <span className="text-[#FFB875]">{linkedHover.label} {linkedHover.x}, {linkedHover.z}</span>
                    </>
                  )}
                  <span className="text-[#A297BC]">|</span>
                  <span className="text-[#A297BC]">C {Math.floor(hoverInfo.x / 16)}, {Math.floor(hoverInfo.z / 16)}</span>
                  <span className="text-[#A297BC]">|</span>
                  <span className={hoverInfo.isEstimate ? 'text-[#FFB875]' : hoverInfo.yMeasured ? 'text-[#9BE6B0]' : 'text-[#A297BC]'}>
                    {hoverInfo.biome}{hoverInfo.isEstimate ? ' (est.)' : ''}
                  </span>
                </>
              ) : (
                <span className="text-[#A297BC]">Drag to pan · Scroll to zoom · Click markers</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="h-1.5 rounded-sm border-b-2 border-l-2 border-r-2 border-[#F3EEFC]/75" style={{ width: `${scaleBarPx}px` }} />
              <span className="font-mono text-[10px] text-[#F3EEFC]/85 tabular-nums">{scaleBarBlocks}m</span>
            </div>
          </div>

          {/* Bottom-right Zoom Controls */}
          <div className="absolute bottom-3 right-3 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setCamera((p) => ({ ...p, scale: Math.min(8, p.scale * 1.25) }))}
              aria-label="Zoom in"
              className="grid h-8 w-8 place-items-center rounded-lg bg-[#0B0912]/85 text-[#F3EEFC] ring-1 ring-white/[0.1] hover:bg-[#241A35]"
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              onClick={() => setCamera((p) => ({ ...p, scale: Math.max(0.2, p.scale / 1.25) }))}
              aria-label="Zoom out"
              className="grid h-8 w-8 place-items-center rounded-lg bg-[#0B0912]/85 text-[#F3EEFC] ring-1 ring-white/[0.1] hover:bg-[#241A35]"
            >
              <Minus size={14} />
            </button>
          </div>
        </section>

        {/* Right Sidebar: Layers + Inspector */}
        <aside className="flex flex-col gap-4 xl:col-span-3">
          {/* Layer Toggles */}
          <section className="nc-surface rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F3EEFC]">
                <Layers size={14} className="text-[#A78BFA]" />
                <span>Map Layers</span>
              </div>
              <span className="font-mono text-[10px] text-[#A297BC] tabular-nums">
                {Math.round(camera.scale * 100)}%
              </span>
            </div>

            <div className="space-y-1">
              {([
                { key: 'players', label: 'Players', color: '#9BE6B0', count: counts.players },
                { key: 'playerTrails', label: 'Player Trails', color: '#6BD48F', count: counts.trails },
                { key: 'deaths', label: 'Death Points', color: '#FF5C6C', count: counts.deaths },
                { key: 'hostileMobs', label: 'Hostile Mobs', color: '#FF8F92', count: counts.hostile },
                { key: 'passiveMobs', label: 'Passive Mobs', color: '#9BE6B0', count: counts.passive },
                { key: 'entities', label: 'Items & Vehicles', color: '#69E5EA', count: counts.other },
                { key: 'structures', label: 'Pinned Structures', color: '#E8C66A', count: counts.structures },
                { key: 'seedStructures', label: 'Seed Structures (Est.)', color: '#C084FC', count: null },
                { key: 'waypoints', label: 'Waypoints', color: '#69E5EA', count: counts.waypoints },
                { key: 'exploredChunks', label: 'Explored Relief', color: '#A78BFA', count: counts.terrainTiles },
                { key: 'seedBiomes', label: '1.21 Biome Map', color: '#538248', count: null },
                { key: 'slimeChunks', label: 'Slime Chunks', color: '#82EB6E', count: null },
                { key: 'grid', label: 'Coords & Grid', color: '#A297BC', count: null },
              ] as const).map((item) => {
                const active = layers[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => toggleLayer(item.key)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                      active ? 'bg-[#1C1728] text-[#F3EEFC]' : 'text-[#A297BC]/70 hover:bg-white/[0.03]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-sm transition-opacity"
                        style={{ backgroundColor: item.color, opacity: active ? 1 : 0.25 }}
                      />
                      <span>{item.label}</span>
                    </span>
                    {item.count !== null && (
                      <span className="font-mono text-[10px] text-[#A297BC] tabular-nums">{item.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Dynamic Inspector / Pin Form */}
          <section className="nc-surface flex-1 rounded-2xl p-4 space-y-3">
            {pendingCoords && (cursorMode === 'pin-structure' || cursorMode === 'pin-waypoint') ? (
              <form onSubmit={(e) => void handleSavePin(e)} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[#F3EEFC]">
                    {cursorMode === 'pin-structure' ? 'Pin Structure Marker' : 'Save Waypoint'}
                  </h2>
                  <button type="button" onClick={() => setPendingCoords(null)} className="text-[#A297BC] hover:text-[#F3EEFC]">
                    <X size={13} />
                  </button>
                </div>
                <p className="font-mono text-[11px] text-[#69E5EA] tabular-nums">
                  X {pendingCoords.x} · Z {pendingCoords.z} ({DIMENSION_META[dimension].short})
                </p>
                <input
                  type="text"
                  value={pinLabel}
                  onChange={(e) => setPinLabel(e.target.value)}
                  placeholder={cursorMode === 'pin-structure' ? 'e.g. Plains Village' : 'e.g. Trading Hall'}
                  className="h-8 w-full rounded-lg bg-[#0B0912] px-2.5 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                  required
                />
                {cursorMode === 'pin-structure' && (
                  <select
                    value={pinType}
                    onChange={(e) => setPinType(e.target.value as LiveMapStructureType)}
                    className="h-8 w-full rounded-lg bg-[#0B0912] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                  >
                    {(Object.keys(STRUCTURE_META) as LiveMapStructureType[]).map((key) => (
                      <option key={key} value={key}>{STRUCTURE_META[key].label}</option>
                    ))}
                  </select>
                )}
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={pinY}
                    onChange={(e) => setPinY(e.target.value)}
                    placeholder="Y"
                    className="h-8 w-24 rounded-lg bg-[#0B0912] px-2 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                  />
                  {cursorMode === 'pin-waypoint' && (
                    <label className="flex items-center gap-1.5 text-[11px] text-[#B8AED0]">
                      <input type="checkbox" checked={pinJail} onChange={(e) => setPinJail(e.target.checked)} className="accent-[#FF8F92]" />
                      Jail / Hold
                    </label>
                  )}
                </div>
                <button type="submit" disabled={savingPin || !pinLabel.trim()} className="nether-btn nether-btn--primary h-8 w-full text-xs">
                  {savingPin ? 'Saving…' : 'Save Marker'}
                </button>
              </form>
            ) : pendingCoords && cursorMode === 'tp-player' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[#F3EEFC]">Teleport to Coordinates</h2>
                  <button type="button" onClick={() => setPendingCoords(null)} className="text-[#A297BC] hover:text-[#F3EEFC]">
                    <X size={13} />
                  </button>
                </div>
                <p className="font-mono text-[11px] text-[#9BE6B0] tabular-nums">
                  X {pendingCoords.x} · Y 72 · Z {pendingCoords.z}
                </p>
                <select
                  value={tpTargetPlayer || onlineRosterPlayers[0]?.name || ''}
                  onChange={(e) => setTpTargetPlayer(e.target.value)}
                  className="h-8 w-full rounded-lg bg-[#0B0912] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                >
                  {onlineRosterPlayers.length === 0 ? (
                    <option value="">No online players</option>
                  ) : (
                    onlineRosterPlayers.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)
                  )}
                </select>
                <button
                  type="button"
                  disabled={onlineRosterPlayers.length === 0 || sim.serverStatus !== 'running'}
                  onClick={() => void handleTeleportHere(pendingCoords.x, 72, pendingCoords.z)}
                  className="nether-btn nether-btn--primary h-8 w-full text-xs"
                >
                  <Navigation size={12} />
                  <span>Teleport Player</span>
                </button>
              </div>
            ) : selectedItem ? (
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#A78BFA]">
                      {selectedItem.kind === 'player'
                        ? 'Player'
                        : selectedItem.kind === 'entity'
                          ? ENTITY_CATEGORY_META[selectedItem.data.category].label
                          : selectedItem.kind === 'structure'
                            ? STRUCTURE_META[selectedItem.data.type].label
                            : selectedItem.kind === 'preview-structure'
                              ? `${STRUCTURE_META[selectedItem.data.type].label} · Seed Preview`
                              : selectedItem.kind === 'death'
                                ? 'Player Death Point'
                                : 'Waypoint'}
                    </div>
                    <h2 className="text-sm font-bold text-[#F3EEFC]">
                      {selectedItem.kind === 'player' || selectedItem.kind === 'waypoint'
                        ? selectedItem.data.name
                        : selectedItem.kind === 'death'
                          ? selectedItem.data.playerName
                          : selectedItem.data.label}
                    </h2>
                  </div>
                  <button type="button" onClick={() => setSelectedItem(null)} className="text-[#A297BC] hover:text-[#F3EEFC]">
                    <X size={14} />
                  </button>
                </div>

                <div className="font-mono text-xs text-[#B8AED0] tabular-nums space-y-1">
                  <div>
                    Coords: <span className="text-[#F3EEFC]">
                      {Math.round(selectedItem.data.x)}, {'y' in selectedItem.data && selectedItem.data.y !== null ? Math.round(selectedItem.data.y) : '—'}, {Math.round(selectedItem.data.z)}
                    </span>
                  </div>
                  <div>Dimension: <span className="text-[#F3EEFC]">{DIMENSION_META[selectedItem.data.dimension].label}</span></div>
                  {selectedItem.kind === 'player' && selectedItem.data.health !== null && selectedItem.data.maxHealth && (
                    <div>
                      Health: <span className="text-[#9BE6B0]">{selectedItem.data.health}/{selectedItem.data.maxHealth}</span>
                    </div>
                  )}
                  {selectedItem.kind === 'entity' && (
                    <div>Type: <span className="text-[#A297BC]">{selectedItem.data.typeId}</span></div>
                  )}
                  {selectedItem.kind === 'structure' && (
                    <div>Source: <span className="text-[#A297BC]">{selectedItem.data.source === 'bridge' ? `In-Game (${selectedItem.data.createdBy})` : `Manual (${selectedItem.data.createdBy})`}</span></div>
                  )}
                  {selectedItem.kind === 'death' && (
                    <div>Recorded: <span className="text-[#FF8F92]">{new Date(selectedItem.data.diedAt).toLocaleTimeString()}</span></div>
                  )}
                  {selectedItem.kind === 'preview-structure' && (
                    <div className="font-sans text-[11px] text-[#A297BC]">
                      Estimated from preview seed. Verify in-game or pin as a saved structure.
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void sim.copyText(
                      `${Math.round(selectedItem.data.x)} ${'y' in selectedItem.data && selectedItem.data.y !== null ? Math.round(selectedItem.data.y) : 72} ${Math.round(selectedItem.data.z)}`,
                      'Coordinates',
                    )}
                    className="nether-btn nether-btn--quiet h-8 w-full text-xs"
                  >
                    <Copy size={12} />
                    <span>Copy Coordinates</span>
                  </button>

                  {selectedItem.kind === 'preview-structure' && canOperate && (
                    <button
                      type="button"
                      onClick={() => {
                        void sim.addMapStructure({
                          type: selectedItem.data.type,
                          label: STRUCTURE_META[selectedItem.data.type].label,
                          x: selectedItem.data.x,
                          z: selectedItem.data.z,
                          dimension: selectedItem.data.dimension,
                        });
                        setSelectedItem(null);
                      }}
                      className="nether-btn nether-btn--primary h-8 w-full text-xs"
                    >
                      <Compass size={12} />
                      <span>Save as Verified Pin</span>
                    </button>
                  )}

                  {selectedItem.kind === 'player' && (
                    <button
                      type="button"
                      onClick={() => sim.focusPlayer(selectedItem.data.name)}
                      className="nether-btn nether-btn--primary h-8 w-full text-xs"
                    >
                      <UserCheck size={12} />
                      <span>Open in Player Manager</span>
                    </button>
                  )}

                  {canOperate && selectedItem.kind !== 'player' && onlineRosterPlayers.length > 0 && (
                    <div className="flex items-center gap-1.5 pt-1">
                      <select
                        value={tpTargetPlayer || onlineRosterPlayers[0]?.name || ''}
                        onChange={(e) => setTpTargetPlayer(e.target.value)}
                        className="h-8 flex-1 rounded-lg bg-[#0B0912] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]"
                      >
                        {onlineRosterPlayers.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
                      </select>
                      <button
                        type="button"
                        disabled={sim.serverStatus !== 'running'}
                        onClick={() => void handleTeleportHere(
                          selectedItem.data.x,
                          'y' in selectedItem.data && selectedItem.data.y !== null ? selectedItem.data.y : 72,
                          selectedItem.data.z,
                        )}
                        className="nether-btn nether-btn--quiet h-8 px-2.5 text-[11px] text-[#9BE6B0]"
                      >
                        TP Here
                      </button>
                    </div>
                  )}

                  {canAdmin && selectedItem.kind === 'structure' && (
                    <button
                      type="button"
                      onClick={() => {
                        void sim.deleteMapStructure(selectedItem.data.id);
                        setSelectedItem(null);
                      }}
                      className="nether-btn nether-btn--quiet h-8 w-full text-xs text-[#FF8F92]"
                    >
                      <Trash2 size={12} />
                      <span>Remove Structure</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Active World Pack + Chat Commands + LevelDB Summary */}
                {canAdmin && (
                  <div className="rounded-xl bg-[#0B0912]/70 p-3 ring-1 ring-white/[0.06] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#F3EEFC]">Bridge Pack</span>
                      <span className={`inline-flex items-center gap-1 font-mono text-[10px] ${packStatus.active ? 'text-[#9BE6B0]' : 'text-[#FFB875]'}`}>
                        {packStatus.active && <CheckCircle2 size={10} />}
                        {packStatus.active ? `Active v${packStatus.version ?? '2.2.0'}` : packStatus.installed ? 'Inactive' : 'Not installed'}
                      </span>
                    </div>
                    <p className="text-[10px] leading-relaxed text-[#A297BC]">
                      In-game GUI: <span className="font-mono text-[#69E5EA]">!map</span> / <span className="font-mono text-[#69E5EA]">!gui</span>
                      {liveMap.settings.inGameGuiEnabled && liveMap.settings.guiTriggerItem !== 'none'
                        ? ` ou Sneak + ${liveMap.settings.guiTriggerItem === 'recovery_compass' ? 'Recovery Compass' : liveMap.settings.guiTriggerItem === 'clock' ? 'Clock' : 'Boussole'}`
                        : ''}
                      {' · '}
                      Chat: <span className="font-mono text-[#F3EEFC]">!base</span>, <span className="font-mono text-[#F3EEFC]">!pin</span>, <span className="font-mono text-[#F3EEFC]">!delpin</span>
                    </p>
                    {liveMap.levelDbScan.scannedAt && (
                      <p className="text-[10px] text-[#69E5EA] tabular-nums">
                        1:1 Scan: {liveMap.levelDbScan.chunkCount} chunks ({liveMap.levelDbScan.sourceLabel})
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setGuiScreen('main');
                        setPackGuiModalOpen(true);
                      }}
                      className="nether-btn nether-btn--quiet h-7 w-full text-[11px]"
                    >
                      <Gamepad2 size={12} aria-hidden="true" />
                      <span>Preview In-Game GUI</span>
                    </button>
                  </div>
                )}

                {dimDeaths.length > 0 && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#FF8F92]">
                      <Skull size={12} />
                      <span>Recent Deaths</span>
                    </div>
                    {dimDeaths.slice(0, 3).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          focusCoords(d.x, d.z, d.dimension, Math.max(camera.scale, 1.4));
                          setSelectedItem({ kind: 'death', data: d });
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[11px] hover:bg-[#1C1728]"
                      >
                        <span className="truncate text-[#F3EEFC]">{d.playerName}</span>
                        <span className="font-mono text-[10px] text-[#A297BC] tabular-nums">{Math.round(d.x)}, {Math.round(d.z)}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2 text-xs font-semibold text-[#F3EEFC]">
                  <Users size={14} className="text-[#9BE6B0]" />
                  <span>Online in {DIMENSION_META[dimension].short}</span>
                </div>
                {dimPlayers.length === 0 ? (
                  <p className="text-xs leading-relaxed text-[#A297BC]">
                    No players currently tracked in this dimension.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {dimPlayers.map((p) => (
                      <button
                        key={p.name}
                        type="button"
                        onClick={() => {
                          focusCoords(p.x, p.z, p.dimension, Math.max(camera.scale, 1.5));
                          setSelectedItem({ kind: 'player', data: p });
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[#1C1728]"
                      >
                        <span className="truncate font-semibold text-[#F3EEFC]">{p.name}</span>
                        <span className="font-mono text-[10px] text-[#A297BC] tabular-nums">
                          {Math.round(p.x)}, {Math.round(p.z)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Interactive Bedrock In-Game Pack GUI Preview & Quick Pin Modal */}
      {packGuiModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="In-game Bedrock Pack GUI preview"
        >
          <div className="nc-surface w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#161221] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] pb-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-mono text-[#69E5EA]">
                  <Gamepad2 size={14} aria-hidden="true" />
                  <span>Bedrock UI · @minecraft/server-ui v1.3.0</span>
                </div>
                <h2 className="mt-1 text-base font-bold text-[#F3EEFC]">
                  {guiScreen === 'main'
                    ? 'Nebula Craft · Live Map'
                    : guiScreen === 'base'
                      ? 'Marquer ma Base'
                      : guiScreen === 'pin'
                        ? 'Ajouter un Pin / Repère'
                        : guiScreen === 'info'
                          ? 'Coords, Biome & Portail'
                          : guiScreen === 'delpin'
                            ? 'Supprimer un Pin'
                            : 'Aide Commandes Chat'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setPackGuiModalOpen(false)}
                aria-label="Close Pack GUI preview"
                className="rounded-lg p-1 text-[#A297BC] hover:bg-white/[0.06] hover:text-[#F3EEFC]"
              >
                <X size={16} />
              </button>
            </div>

            {(() => {
              const refPlayer = dimPlayers[0] ?? liveMap.players[0];
              const refX = Math.round(refPlayer?.x ?? camera.x);
              const refY = Math.round(refPlayer?.y ?? liveMap.worldSpawn?.y ?? 72);
              const refZ = Math.round(refPlayer?.z ?? camera.z);
              const refDim = refPlayer?.dimension ?? dimension;
              const refTile = liveMap.terrainTiles.find(
                (t) => t.dimension === refDim && t.cx === Math.floor(refX / 16) && t.cz === Math.floor(refZ / 16),
              );
              const refBiome = refTile
                ? refTile.biome
                : hasKnownSeed
                  ? `${createBiomeAtlasSampler(effectiveSeedText).sample(refX, refZ, refDim, depthMode).name} (est.)`
                  : 'Unexplored';
              const refLinked = getLinkedCoords(refX, refZ, refDim);

              if (guiScreen === 'main') {
                return (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-[#0B0912] p-3 font-mono text-xs text-[#B8AED0] ring-1 ring-white/[0.06] space-y-1 tabular-nums">
                      <div>Position : <span className="text-[#F3EEFC]">X {refX} · Y {refY} · Z {refZ}</span></div>
                      <div>Monde : <span className="text-[#69E5EA]">{DIMENSION_META[refDim].short}</span> · Biome : <span className="text-[#9BE6B0]">{refBiome}</span></div>
                      <div className="pt-1 text-[10px] text-[#A297BC]">
                        Ouverture en jeu : <span className="text-[#F3EEFC]">!map</span> / <span className="text-[#F3EEFC]">!gui</span>
                        {liveMap.settings.inGameGuiEnabled && liveMap.settings.guiTriggerItem !== 'none'
                          ? ` ou Sneak + ${liveMap.settings.guiTriggerItem === 'recovery_compass' ? 'Recovery Compass' : liveMap.settings.guiTriggerItem === 'clock' ? 'Horloge' : 'Boussole'}`
                          : ''}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      <button type="button" onClick={() => setGuiScreen('base')} className="nether-btn nether-btn--quiet h-9 justify-start px-3 text-xs">
                        <Compass size={14} className="text-[#9BE6B0]" />
                        <span>Marquer ma Base</span>
                      </button>
                      <button type="button" onClick={() => setGuiScreen('pin')} className="nether-btn nether-btn--quiet h-9 justify-start px-3 text-xs">
                        <MapPin size={14} className="text-[#E8C66A]" />
                        <span>Ajouter un Pin / Repère</span>
                      </button>
                      <button type="button" onClick={() => setGuiScreen('info')} className="nether-btn nether-btn--quiet h-9 justify-start px-3 text-xs">
                        <LocateFixed size={14} className="text-[#69E5EA]" />
                        <span>Coords, Biome &amp; Portail 1:8</span>
                      </button>
                      <button type="button" onClick={() => setGuiScreen('delpin')} className="nether-btn nether-btn--quiet h-9 justify-start px-3 text-xs text-[#FF8F92]">
                        <Trash2 size={14} />
                        <span>Supprimer un Pin</span>
                      </button>
                      <button type="button" onClick={() => setGuiScreen('help')} className="nether-btn nether-btn--quiet h-9 justify-start px-3 text-xs">
                        <Search size={14} className="text-[#A78BFA]" />
                        <span>Aide Commandes Chat</span>
                      </button>
                    </div>
                  </div>
                );
              }

              if (guiScreen === 'base') {
                return (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!canOperate) return;
                      const ok = await sim.addMapStructure({
                        type: 'base',
                        label: guiBaseName.trim() || 'Base Principale',
                        x: refX,
                        y: guiIncludeY ? refY : null,
                        z: refZ,
                        dimension: refDim,
                      });
                      if (ok) {
                        setPackGuiModalOpen(false);
                      }
                    }}
                    className="space-y-3"
                  >
                    <p className="font-mono text-[11px] text-[#9BE6B0] tabular-nums">
                      Position cible : X {refX} · Y {refY} · Z {refZ} ({DIMENSION_META[refDim].short})
                    </p>
                    <div className="space-y-1">
                      <label className="text-xs text-[#B8AED0]">Nom de la base</label>
                      <input
                        type="text"
                        value={guiBaseName}
                        onChange={(e) => setGuiBaseName(e.target.value)}
                        className="h-9 w-full rounded-lg bg-[#0B0912] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                        required
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-[#F3EEFC]">
                      <input type="checkbox" checked={guiIncludeY} onChange={(e) => setGuiIncludeY(e.target.checked)} className="accent-[#9BE6B0]" />
                      <span>Inclure l&apos;altitude Y ({refY})</span>
                    </label>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button type="button" onClick={() => setGuiScreen('main')} className="nether-btn nether-btn--quiet h-8 px-3 text-xs">
                        Retour
                      </button>
                      {canOperate && (
                        <button type="submit" className="nether-btn nether-btn--primary h-8 px-3 text-xs">
                          Envoyer sur la Carte
                        </button>
                      )}
                    </div>
                  </form>
                );
              }

              if (guiScreen === 'pin') {
                return (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!canOperate) return;
                      const ok = await sim.addMapStructure({
                        type: guiPinType,
                        label: guiPinName.trim() || STRUCTURE_META[guiPinType].label,
                        x: refX,
                        y: guiIncludeY ? refY : null,
                        z: refZ,
                        dimension: refDim,
                      });
                      if (ok) {
                        setGuiPinName('');
                        setPackGuiModalOpen(false);
                      }
                    }}
                    className="space-y-3"
                  >
                    <div className="space-y-1">
                      <label className="text-xs text-[#B8AED0]">Type de structure / repère</label>
                      <select
                        value={guiPinType}
                        onChange={(e) => setGuiPinType(e.target.value as LiveMapStructureType)}
                        className="h-9 w-full rounded-lg bg-[#0B0912] px-2.5 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                      >
                        {(Object.keys(STRUCTURE_META) as LiveMapStructureType[]).map((key) => (
                          <option key={key} value={key}>{STRUCTURE_META[key].label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-[#B8AED0]">Nom du repère</label>
                      <input
                        type="text"
                        value={guiPinName}
                        onChange={(e) => setGuiPinName(e.target.value)}
                        placeholder="Ex: Village Nord"
                        className="h-9 w-full rounded-lg bg-[#0B0912] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-[#F3EEFC]">
                      <input type="checkbox" checked={guiIncludeY} onChange={(e) => setGuiIncludeY(e.target.checked)} className="accent-[#A78BFA]" />
                      <span>Inclure l&apos;altitude Y ({refY})</span>
                    </label>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button type="button" onClick={() => setGuiScreen('main')} className="nether-btn nether-btn--quiet h-8 px-3 text-xs">
                        Retour
                      </button>
                      {canOperate && (
                        <button type="submit" className="nether-btn nether-btn--primary h-8 px-3 text-xs">
                          Enregistrer Pin
                        </button>
                      )}
                    </div>
                  </form>
                );
              }

              if (guiScreen === 'info') {
                return (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-[#0B0912] p-3 font-mono text-xs text-[#B8AED0] ring-1 ring-white/[0.06] space-y-1.5 tabular-nums">
                      <div>Position : <span className="text-[#F3EEFC]">X {refX} · Y {refY} · Z {refZ}</span></div>
                      <div>Dimension : <span className="text-[#69E5EA]">{DIMENSION_META[refDim].label}</span></div>
                      <div>Biome : <span className="text-[#9BE6B0]">{refBiome}</span></div>
                      <div>Chunk : <span className="text-[#F3EEFC]">C {Math.floor(refX / 16)}, {Math.floor(refZ / 16)}</span></div>
                      <div>
                        {refLinked
                          ? <>Portail {refLinked.label} (1:8) : <span className="text-[#FFB875]">X {refLinked.x} · Z {refLinked.z}</span></>
                          : <span className="text-[#A297BC]">Ratio Portail 1:8 non applicable dans L&apos;End</span>}
                      </div>
                    </div>
                    <button type="button" onClick={() => setGuiScreen('main')} className="nether-btn nether-btn--quiet h-8 w-full text-xs">
                      Retour au Menu
                    </button>
                  </div>
                );
              }

              if (guiScreen === 'delpin') {
                const match = liveMap.structures.find(
                  (s) => s.label.toLowerCase() === guiDeleteName.trim().toLowerCase(),
                );
                return (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!canAdmin || !match) return;
                      const ok = await sim.deleteMapStructure(match.id);
                      if (ok) {
                        setGuiDeleteName('');
                        setPackGuiModalOpen(false);
                      }
                    }}
                    className="space-y-3"
                  >
                    <div className="space-y-1">
                      <label className="text-xs text-[#B8AED0]">Nom exact du repère</label>
                      <input
                        type="text"
                        value={guiDeleteName}
                        onChange={(e) => setGuiDeleteName(e.target.value)}
                        placeholder={liveMap.structures[0]?.label ?? 'Ex: Base Principale'}
                        className="h-9 w-full rounded-lg bg-[#0B0912] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button type="button" onClick={() => setGuiScreen('main')} className="nether-btn nether-btn--quiet h-8 px-3 text-xs">
                        Retour
                      </button>
                      {canAdmin && (
                        <button type="submit" disabled={!match} className="nether-btn nether-btn--quiet h-8 px-3 text-xs text-[#FF8F92] disabled:opacity-40">
                          Supprimer Pin
                        </button>
                      )}
                    </div>
                  </form>
                );
              }

              return (
                <div className="space-y-3">
                  <div className="rounded-xl bg-[#0B0912] p-3 text-xs text-[#B8AED0] ring-1 ring-white/[0.06] space-y-1.5">
                    <div><span className="font-mono text-[#69E5EA]">!map</span> / <span className="font-mono text-[#69E5EA]">!gui</span> — Ouvrir ce menu GUI Bedrock</div>
                    <div><span className="font-mono text-[#F3EEFC]">!base &lt;nom&gt;</span> — Marquer sa base</div>
                    <div><span className="font-mono text-[#F3EEFC]">!pin [type] &lt;nom&gt;</span> — Ajouter un repère</div>
                    <div><span className="font-mono text-[#F3EEFC]">!delpin &lt;nom&gt;</span> — Supprimer un repère</div>
                    <div><span className="font-mono text-[#F3EEFC]">Sneak + Item</span> — Ouvrir le GUI rapidement</div>
                  </div>
                  <button type="button" onClick={() => setGuiScreen('main')} className="nether-btn nether-btn--quiet h-8 w-full text-xs">
                    Retour au Menu
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
