import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  Flame,
  Hand,
  RotateCcw,
  ShieldAlert,
  Star,
  Sun,
  Sunset,
  Moon,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { FrontierEngine } from './game/FrontierEngine';
import type { ActiveWeapon, GameHudState, TimeOfDayPreset } from './game/types';

const INITIAL_HUD: GameHudState = {
  started: false,
  loading: true,
  loadingText: 'Initializing Rapier3D physics…',
  pointerLocked: false,
  health: 100,
  maxHealth: 100,
  stamina: 100,
  deadEye: 100,
  deadEyeActive: false,
  ammo: 15,
  maxAmmo: 15,
  reloading: false,
  dynamiteCount: 8,
  money: 45,
  honor: 15,
  wantedLevel: 0,
  bounty: 0,
  witnessActive: false,
  witnessProgress: 0,
  witnessLabel: '',
  ridingHorse: false,
  nearHorse: false,
  activeWeapon: 'revolver',
  playerX: 0,
  playerZ: 18,
  playerYaw: Math.PI,
  regionName: 'Red Mesa Downtown',
  speed: 0,
  npcAliveCount: 16,
  npcTotalCount: 16,
  timePreset: 'sunset',
  soundMuted: false,
  isAiming: false,
  targetNpc: null,
  speechBubbles: [],
  notifications: [],
  minimapBlips: [],
  hitMarker: 0,
  damageFlash: 0,
  playerDead: false,
  playerRagdolled: false,
};

const WEAPONS: { id: ActiveWeapon; label: string; key: string }[] = [
  { id: 'revolver', label: 'Glock 19', key: '1' },
  { id: 'shotgun', label: 'M870', key: '2' },
  { id: 'repeater', label: 'M4A1', key: '3' },
  { id: 'lasso', label: 'Grapple', key: '4' },
  { id: 'dynamite', label: 'Frag', key: '5' },
  { id: 'fists', label: 'Fists', key: '6' },
];

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<FrontierEngine | null>(null);
  const [hud, setHud] = useState<GameHudState>(INITIAL_HUD);
  const [dockOpen, setDockOpen] = useState(true);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new FrontierEngine(el, (state) => {
      setHud(state);
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const honorPct = Math.max(0, Math.min(100, (hud.honor + 100) / 2));
  const mapRange = 145;
  const mapRadius = 56;

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0d1117] text-[#e6edf3]">
      {/* Dedicated WebGL Canvas Container */}
      <div ref={mountRef} className="w-full h-full cursor-crosshair" />

      {/* Slow-Mo focus tint overlay */}
      {hud.deadEyeActive && (
        <div className="pointer-events-none absolute inset-0 dead-eye-vignette z-10" />
      )}

      {/* Damage flash overlay */}
      {hud.damageFlash > 0.02 && (
        <div
          className="pointer-events-none absolute inset-0 damage-vignette z-10"
          style={{ opacity: hud.damageFlash }}
        />
      )}

      {/* World-Space Projected Speech Bubbles */}
      {hud.started && (
        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
          {hud.speechBubbles.map((b) => {
            const borderColor =
              b.tone === 'hostile'
                ? 'border-[#ef4444]'
                : b.tone === 'witness'
                  ? 'border-[#f59e0b]'
                  : b.tone === 'friendly'
                    ? 'border-[#22c55e]'
                    : b.tone === 'panic'
                      ? 'border-[#f97316]'
                      : 'border-[#334155]';
            return (
              <div
                key={b.id}
                className={`absolute -translate-x-1/2 -translate-y-full px-3 py-1.5 rounded-md bg-[#0f1318]/94 border ${borderColor} text-[#f1f5f9] shadow-lg max-w-[230px] text-center`}
                style={{ left: b.x, top: b.y - 12, opacity: b.opacity }}
              >
                <div className="text-[12.5px] leading-snug font-medium">
                  “{b.text}”
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Center Reticle & Hit Marker */}
      {hud.started && !hud.playerDead && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex items-center justify-center">
          <div
            className={`w-2 h-2 rounded-full border transition-transform duration-100 ${
              hud.isAiming
                ? 'scale-125 border-[#38bdf8] bg-[#38bdf8]/40'
                : 'border-[#f8fafc]/90 bg-transparent'
            }`}
          />
          {hud.hitMarker > 0.05 && (
            <Crosshair
              className="absolute w-7 h-7 text-[#ef4444]"
              style={{ opacity: hud.hitMarker }}
            />
          )}
        </div>
      )}

      {/* Top-Left Minimal Region & Stats Readout */}
      {hud.started && (
        <div className="pointer-events-none absolute top-4 left-5 z-20">
          <div className="font-western-display text-lg font-bold tracking-tight text-[#f8fafc] drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]">
            {hud.regionName}
          </div>
          <div className="flex items-center gap-2 text-[13px] text-[#cbd5e1] tabular-nums drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
            <span>${hud.money}</span>
            <span aria-hidden="true" className="text-[#64748b]">·</span>
            <span>
              {hud.reloading
                ? 'Reloading…'
                : hud.activeWeapon === 'shotgun'
                  ? `M870 ${hud.ammo}/${hud.maxAmmo}`
                  : hud.activeWeapon === 'repeater'
                    ? `M4A1 ${hud.ammo}/${hud.maxAmmo}`
                    : `Glock 19 ${hud.ammo}/${hud.maxAmmo}`}
            </span>
            <span aria-hidden="true" className="text-[#64748b]">·</span>
            <span>Frag {hud.dynamiteCount}</span>
            <span aria-hidden="true" className="text-[#64748b]">·</span>
            <span>
              Citizens {hud.npcAliveCount}/{hud.npcTotalCount}
            </span>
          </div>
        </div>
      )}

      {/* Top-Right Wanted / Bounty & Witness Bar */}
      {hud.started && (
        <div className="pointer-events-none absolute top-4 right-5 z-20 flex flex-col items-end gap-2">
          {hud.wantedLevel > 0 && (
            <div className="bg-[#181214]/94 border border-[#dc2626] px-3.5 py-2 rounded-md text-right">
              <div className="flex items-center justify-end gap-1.5 text-[#fecaca] text-xs font-bold tracking-wider">
                <span>WANTED</span>
                <span className="tabular-nums text-[#fbbf24]">${hud.bounty}</span>
              </div>
              <div className="flex items-center justify-end gap-0.5 mt-1">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Star
                    key={i}
                    className={`w-4 h-4 ${
                      i <= hud.wantedLevel
                        ? 'text-[#ef4444] fill-[#ef4444]'
                        : 'text-[#475569]'
                    }`}
                  />
                ))}
              </div>
            </div>
          )}

          {hud.witnessActive && (
            <div className="bg-[#171a20]/95 border border-[#f59e0b] px-3.5 py-2 rounded-md w-[215px]">
              <div className="flex items-center gap-1.5 text-[#fde68a] text-xs font-semibold tracking-wider uppercase">
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{hud.witnessLabel}</span>
              </div>
              <div className="w-full h-1.5 bg-[#334155] rounded-full overflow-hidden mt-1.5">
                <div
                  className="h-full bg-[#f59e0b]"
                  style={{ width: `${Math.round(hud.witnessProgress * 100)}%` }}
                />
              </div>
              <div className="text-[11px] text-[#cbd5e1] mt-1">
                Tackle [F], Grapple [Q], or Intimidate [T]
              </div>
            </div>
          )}

          {/* Recent Notifications */}
          <div className="flex flex-col items-end gap-1.5 mt-1">
            {hud.notifications.map((n) => (
              <div
                key={n.id}
                className={`px-3 py-1 rounded-md text-xs font-medium bg-[#0f1318]/92 border ${
                  n.kind === 'honor_up'
                    ? 'border-[#22c55e] text-[#dcfce7]'
                    : n.kind === 'honor_down' || n.kind === 'bounty'
                      ? 'border-[#ef4444] text-[#fee2e2]'
                      : n.kind === 'witness'
                        ? 'border-[#f59e0b] text-[#fef3c7]'
                        : 'border-[#334155] text-[#e2e8f0]'
                }`}
              >
                {n.text}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bottom-Left Tactical Minimap + Vitals & Reputation Bar */}
      {hud.started && (
        <div className="pointer-events-none absolute bottom-5 left-5 z-20 flex items-end gap-3.5">
          <div className="relative w-[132px] h-[132px] rounded-full bg-[#0f1318]/92 border-2 border-[#334155] shadow-[0_6px_18px_rgba(0,0,0,0.65)] overflow-hidden">
            {/* Inner map ring & cardinal ticks */}
            <div className="absolute inset-2 rounded-full border border-[#334155]/75" />
            <div className="absolute top-1 left-1/2 -translate-x-1/2 text-[10px] font-bold text-[#94a3b8]">
              N
            </div>
            {/* Minimap blips */}
            {hud.minimapBlips.map((b, idx) => {
              const dx = b.x - hud.playerX;
              const dz = b.z - hud.playerZ;
              const cos = Math.cos(hud.playerYaw);
              const sin = Math.sin(hud.playerYaw);
              const rx = dx * cos - dz * sin;
              const ry = dx * sin + dz * cos;
              const scaledX = (rx / mapRange) * mapRadius;
              const scaledY = (ry / mapRange) * mapRadius;
              const mag = Math.hypot(scaledX, scaledY);
              const clamp = mag > mapRadius - 6 ? (mapRadius - 6) / mag : 1;
              const px = 66 + scaledX * clamp;
              const py = 66 + scaledY * clamp;

              if (b.kind === 'town' || b.kind === 'camp') {
                return (
                  <div
                    key={idx}
                    className={`absolute w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 border ${
                      b.kind === 'town'
                        ? 'bg-[#38bdf8]/25 border-[#38bdf8]/80 rotate-45'
                        : 'bg-[#f97316]/45 border-[#fb923c]'
                    }`}
                    style={{ left: px, top: py }}
                  />
                );
              }
              const color =
                b.kind === 'horse'
                  ? 'bg-[#f97316] w-2.5 h-2.5 ring-1 ring-[#0f1318]'
                  : b.kind === 'witness'
                    ? 'bg-[#f59e0b] w-2.5 h-2.5'
                    : b.kind === 'law'
                      ? 'bg-[#3b82f6] w-2 h-2'
                      : b.kind === 'outlaw'
                        ? 'bg-[#ef4444] w-2 h-2'
                        : b.kind === 'dead'
                          ? 'bg-[#475569] w-1.5 h-1.5 opacity-60'
                          : 'bg-[#cbd5e1] w-1.5 h-1.5';
              return (
                <div
                  key={idx}
                  className={`absolute rounded-full -translate-x-1/2 -translate-y-1/2 ${color}`}
                  style={{ left: px, top: py }}
                />
              );
            })}
            {/* Center player chevron */}
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-0 h-0 border-l-[5px] border-r-[5px] border-b-[10px] border-l-transparent border-r-transparent border-b-[#f8fafc]" />
          </div>

          {/* Health, Stamina, Focus & Reputation */}
          <div className="flex flex-col gap-1.5 w-[144px] pb-1">
            <div>
              <div className="flex justify-between text-[11px] font-semibold tracking-wider text-[#e2e8f0] tabular-nums">
                <span>HEALTH</span>
                <span>{hud.health}</span>
              </div>
              <div className="w-full h-2 bg-[#0f1318] border border-[#334155] rounded-sm overflow-hidden">
                <div className="h-full bg-[#ef4444]" style={{ width: `${(hud.health / hud.maxHealth) * 100}%` }} />
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px] font-semibold tracking-wider text-[#e2e8f0] tabular-nums">
                <span>STAMINA</span>
                <span>{hud.stamina}</span>
              </div>
              <div className="w-full h-1.5 bg-[#0f1318] border border-[#334155] rounded-sm overflow-hidden">
                <div className="h-full bg-[#eab308]" style={{ width: `${hud.stamina}%` }} />
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px] font-semibold tracking-wider text-[#e2e8f0] tabular-nums">
                <span>SLOW-MO [X]</span>
                <span>{hud.deadEye}</span>
              </div>
              <div className="w-full h-1.5 bg-[#0f1318] border border-[#334155] rounded-sm overflow-hidden">
                <div className="h-full bg-[#38bdf8]" style={{ width: `${hud.deadEye}%` }} />
              </div>
            </div>
            <div className="pt-0.5">
              <div className="flex justify-between text-[10px] font-medium tracking-wider text-[#94a3b8]">
                <span>Wanted</span>
                <span>Clean</span>
              </div>
              <div className="relative w-full h-1.5 bg-gradient-to-r from-[#dc2626] via-[#475569] to-[#38bdf8] rounded-sm">
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[#f8fafc] border border-[#0f1318]"
                  style={{ left: `${honorPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Active Target NPC Interaction Bar */}
      {hud.started && hud.targetNpc && !hud.playerDead && (
        <div className="absolute bottom-[92px] left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 text-sm text-[#f8fafc] drop-shadow-[0_2px_3px_rgba(0,0,0,0.9)]">
            <span className="font-western-display tracking-tight font-bold">
              {hud.targetNpc.name}
            </span>
            <span className="text-xs text-[#94a3b8] capitalize">
              {hud.targetNpc.role}
            </span>
            <span aria-hidden="true" className="text-[#475569]">·</span>
            <span className="text-xs text-[#cbd5e1] capitalize">
              {hud.targetNpc.state}
            </span>
          </div>
          <div className="flex items-center gap-1.5 bg-[#0f1318]/95 border border-[#334155] px-2.5 py-1.5 rounded-md">
            <button
              onClick={() => engineRef.current?.triggerAction('greet')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#1e3a2f] hover:bg-[#264c3d] text-[#dcfce7] transition-colors whitespace-nowrap"
            >
              [G] Greet
            </button>
            <button
              onClick={() => engineRef.current?.triggerAction('antagonize')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#3b2f1e] hover:bg-[#4e3e27] text-[#fef3c7] transition-colors whitespace-nowrap"
            >
              [T] Antagonize
            </button>
            <button
              onClick={() => engineRef.current?.triggerAction('shove')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#431d1d] hover:bg-[#5c2727] text-[#fee2e2] transition-colors whitespace-nowrap"
            >
              [F] Shove
            </button>
            <button
              onClick={() => engineRef.current?.triggerAction('rob')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#1e3347] hover:bg-[#274461] text-[#dbeafe] transition-colors whitespace-nowrap"
            >
              [R] Rob
            </button>
            <button
              onClick={() => engineRef.current?.triggerAction('lasso')}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-[#272f3a] hover:bg-[#333e4d] text-[#f1f5f9] transition-colors whitespace-nowrap"
            >
              [Q] Grapple
            </button>
          </div>
        </div>
      )}

      {/* ATV Mount Prompt */}
      {hud.started && hud.nearHorse && !hud.targetNpc && (
        <div className="pointer-events-none absolute bottom-[96px] left-1/2 -translate-x-1/2 z-20 bg-[#0f1318]/94 border border-[#334155] px-4 py-1.5 rounded-md text-sm text-[#f1f5f9]">
          Press <span className="font-bold text-[#fb923c]">[E]</span> to Ride ATV
        </div>
      )}

      {/* Collapsible Unified Bottom Control Dock */}
      {hud.started && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center">
          <button
            onClick={() => setDockOpen((v) => !v)}
            className="flex items-center gap-1 px-3 py-0.5 text-[11px] font-semibold tracking-wider bg-[#0f1318]/95 border border-b-0 border-[#334155] rounded-t-md text-[#94a3b8] hover:text-white transition-colors"
          >
            {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            <span>{dockOpen ? 'Hide Dock' : 'Controls'}</span>
          </button>

          {dockOpen && (
            <div className="flex items-center gap-2 bg-[#0f1318]/95 border border-[#334155] px-3 py-2 rounded-md shadow-[0_8px_24px_rgba(0,0,0,0.65)] max-w-[94vw] overflow-x-auto">
              {/* Weapons */}
              <div className="flex items-center gap-1 pr-2 border-r border-[#1e293b]">
                {WEAPONS.map((w) => (
                  <button
                    key={w.id}
                    onClick={() => engineRef.current?.setWeapon(w.id)}
                    className={`px-2.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap flex items-center gap-1 ${
                      hud.activeWeapon === w.id
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-[#1a222c] text-[#cbd5e1] hover:bg-[#24303e]'
                    }`}
                  >
                    {w.id === 'dynamite' && <Flame className="w-3 h-3" />}
                    {w.id === 'fists' && <Hand className="w-3 h-3" />}
                    <span>
                      [{w.key}] {w.label}
                    </span>
                  </button>
                ))}
              </div>

              {/* Slow-Mo, Ragdoll & ATV */}
              <div className="flex items-center gap-1 pr-2 border-r border-[#1e293b]">
                <button
                  onClick={() => engineRef.current?.toggleDeadEye()}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded whitespace-nowrap transition-colors ${
                    hud.deadEyeActive
                      ? 'bg-[#0284c7] text-white'
                      : 'bg-[#1a222c] text-[#7dd3fc] hover:bg-[#24303e]'
                  }`}
                >
                  Slow-Mo [X]
                </button>
                <button
                  onClick={() => engineRef.current?.togglePlayerRagdoll()}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded whitespace-nowrap transition-colors ${
                    hud.playerRagdolled
                      ? 'bg-[#dc2626] text-white'
                      : 'bg-[#1a222c] text-[#e2e8f0] hover:bg-[#24303e]'
                  }`}
                >
                  {hud.playerRagdolled ? 'Stand Up [B]' : 'Ragdoll [B]'}
                </button>
                <button
                  onClick={() => engineRef.current?.whistleHorse()}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded bg-[#1a222c] text-[#fdba74] hover:bg-[#24303e] whitespace-nowrap transition-colors"
                >
                  Call ATV [H]
                </button>
                {hud.ridingHorse && (
                  <button
                    onClick={() => engineRef.current?.toggleMountHorse()}
                    className="px-2.5 py-1.5 text-xs font-semibold rounded bg-[#ea580c] text-white hover:bg-[#f97316] whitespace-nowrap"
                  >
                    Exit [E]
                  </button>
                )}
              </div>

              {/* Time of day lighting */}
              <div className="flex items-center gap-1 pr-2 border-r border-[#1e293b]">
                {(['noon', 'sunset', 'night'] as TimeOfDayPreset[]).map((p) => (
                  <button
                    key={p}
                    onClick={() => engineRef.current?.setTimePreset(p)}
                    aria-label={p}
                    title={p[0].toUpperCase() + p.slice(1)}
                    className={`p-1.5 rounded transition-colors ${
                      hud.timePreset === p
                        ? 'bg-[#334155] text-white'
                        : 'bg-[#1a222c] text-[#94a3b8] hover:bg-[#24303e]'
                    }`}
                  >
                    {p === 'noon' ? (
                      <Sun className="w-3.5 h-3.5" />
                    ) : p === 'sunset' ? (
                      <Sunset className="w-3.5 h-3.5" />
                    ) : (
                      <Moon className="w-3.5 h-3.5" />
                    )}
                  </button>
                ))}
              </div>

              {/* Audio & Reset */}
              <div className="flex items-center gap-1">
                <button
                  onClick={() => engineRef.current?.toggleMute()}
                  title="Toggle sound"
                  className="p-1.5 rounded bg-[#1a222c] text-[#cbd5e1] hover:bg-[#24303e] transition-colors"
                >
                  {hud.soundMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
                <button
                  onClick={() => engineRef.current?.resetWorld()}
                  title="Reset city"
                  className="px-2 py-1.5 rounded bg-[#1a222c] text-[#cbd5e1] hover:bg-[#24303e] transition-colors flex items-center gap-1 text-xs font-semibold whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Subtle unlocked mouse-lock hint */}
      {hud.started && !hud.pointerLocked && !hud.playerDead && (
        <div className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-md bg-[#0f1318]/88 border border-[#334155] text-[11px] font-semibold tracking-wider uppercase text-[#e2e8f0] drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]">
          Click screen to lock mouse · Esc to unlock
        </div>
      )}

      {/* Quiet bottom-right control hint */}
      {hud.started && (
        <div className="pointer-events-none hidden lg:flex flex-col items-end gap-0.5 absolute bottom-5 right-5 z-20 text-[11px] text-[#cbd5e1]/85 tracking-wide drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
          <span>WASD Move · Mouse Look (Esc Unlock)</span>
          <span>Click Fire · Right-Click Aim · V Frag</span>
          <span>E Ride ATV · B Ragdoll · Shift Sprint</span>
        </div>
      )}

      {/* Player Down Overlay */}
      {hud.playerDead && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#180a0a]/60">
          <div className="flex items-center gap-2 font-western-display text-4xl font-bold tracking-widest text-[#fee2e2]">
            <ShieldAlert className="w-9 h-9 text-[#ef4444]" />
            <span>WASTED</span>
          </div>
          <div className="text-base text-[#fecaca] mt-2">
            Respawning in Red Mesa Downtown…
          </div>
        </div>
      )}

      {/* Start Overlay directly over live animated 3D Red Mesa City */}
      {!hud.started && (
        <div className="absolute inset-0 z-40 start-scrim flex flex-col items-center justify-center text-center px-6">
          <h1 className="font-western-display text-5xl md:text-6xl font-bold tracking-tight text-[#f8fafc] drop-shadow-[0_4px_18px_rgba(0,0,0,0.8)]">
            Red Mesa City
          </h1>
          <p className="text-base md:text-lg text-[#cbd5e1] max-w-xl mt-3 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
            A modern 3D urban physics sandbox powered by Rapier3D. Test Glock 19, M870, M4A1, frag grenades, grapple cable, and ATV stunts against reactive citizens, police, and gangsters.
          </p>

          <div className="mt-7 flex items-center gap-3">
            <button
              disabled={hud.loading}
              onClick={() => engineRef.current?.start()}
              className="px-9 py-3 rounded-md font-western-display text-lg font-bold tracking-wide bg-[#2563eb] hover:bg-[#3b82f6] disabled:opacity-60 text-white border border-[#60a5fa]/60 shadow-[0_8px_24px_rgba(0,0,0,0.55)] transition-colors cursor-pointer"
            >
              {hud.loading ? hud.loadingText || 'Loading…' : 'Enter Red Mesa'}
            </button>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-[#cbd5e1]/90 tracking-wide">
            <span>WASD Move</span>
            <span aria-hidden="true">·</span>
            <span>G Greet</span>
            <span aria-hidden="true">·</span>
            <span>T Antagonize</span>
            <span aria-hidden="true">·</span>
            <span>F Shove</span>
            <span aria-hidden="true">·</span>
            <span>Q Grapple</span>
            <span aria-hidden="true">·</span>
            <span>V Frag</span>
            <span aria-hidden="true">·</span>
            <span>X Slow-Mo</span>
            <span aria-hidden="true">·</span>
            <span>E ATV</span>
          </div>
        </div>
      )}
    </div>
  );
}
