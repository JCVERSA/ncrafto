import { useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  CommandLineIcon,
  PlayIcon,
  RefreshIcon,
  StopIcon,
} from '@hugeicons/core-free-icons';
import { ChevronDown, Clock } from 'lucide-react';
import { motion } from 'motion/react';
import type { PanelSimulation } from '../state/usePanelSimulation.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps } from '../motion/motionPresets.ts';
import { BdsVersionBadge } from './BdsVersionBadge.tsx';
import { CopyableEndpoint } from './CopyableEndpoint.tsx';
import { LiveUptime } from './LiveUptime.tsx';
import { NebulaStatus, serverStatusPresentation } from './StatusPill.tsx';
import './ServerIdentityDeck.css';

export function ServerIdentityDeck({ sim }: { sim: PanelSimulation }) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [expanded, setExpanded] = useState(true);
  const statusInfo = serverStatusPresentation(sim.serverStatus);
  const onlinePlayers = sim.players.filter((p) => p.online).length;
  const isBusyTransition =
    sim.serverStatus === 'starting' || sim.serverStatus === 'stopping' || sim.pipelineBusy;

  const deckTone =
    sim.serverStatus === 'failed'
      ? 'danger'
      : sim.serverStatus === 'starting' || sim.serverStatus === 'stopping' || sim.pipelineBusy
        ? 'magma'
        : sim.serverStatus === 'stopped'
          ? 'idle'
          : 'portal';

  const notchLabel =
    sim.serverStatus === 'running'
      ? 'Online'
      : sim.serverStatus === 'starting'
        ? 'Starting'
        : sim.serverStatus === 'stopping'
          ? 'Stopping'
          : sim.serverStatus === 'failed'
            ? 'Fault'
            : 'Stopped';

  const postureGreeting =
    sim.serverStatus === 'running'
      ? onlinePlayers > 0
        ? `${onlinePlayers} player${onlinePlayers === 1 ? '' : 's'} exploring right now`
        : 'World awake · waiting for players'
      : sim.serverStatus === 'starting'
        ? 'Warming up chunks & RakNet listener…'
        : sim.serverStatus === 'stopping'
          ? 'Saving chunks cleanly before rest…'
          : sim.serverStatus === 'failed'
            ? 'Needs a quick check in Diagnostics'
            : 'World resting safely · ready to launch';

  return (
    <section
      aria-label="Active Bedrock server identity"
      data-tone={deckTone}
      data-expanded={expanded ? 'true' : 'false'}
      className="nc-identity-deck"
    >
      {/* Top-right concave notch & corner fillets */}
      <span className="nc-identity-deck__notch" aria-hidden="true">
        <span className="nc-identity-deck__notch-dot" />
        <span>{notchLabel}</span>
      </span>
      <span className="nc-identity-deck__corner nc-identity-deck__corner--c1" aria-hidden="true" />
      <span className="nc-identity-deck__corner nc-identity-deck__corner--c2" aria-hidden="true" />

      {/* Div 1: Notched Header + Collapsible Identity Body */}
      <div className="nc-identity-deck__main">
        <div className="nc-identity-deck__header-bar">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls="nc-identity-deck-body"
            onClick={() => setExpanded((prev) => !prev)}
            className="nc-identity-deck__toggle"
          >
            <ChevronDown size={15} className="nc-identity-deck__chevron" aria-hidden="true" />
            <span className="truncate">{sim.activeConfig.serverName}</span>
          </button>

          <BdsVersionBadge version={sim.activeConfig.version} showProtocol />

          <span className="hidden sm:inline text-xs text-[#8D83A6]" aria-hidden="true">·</span>
          <span className="hidden sm:inline text-xs text-[#B8AED0]">
            {postureGreeting}
          </span>
        </div>

        <div
          id="nc-identity-deck-body"
          aria-hidden={!expanded}
          inert={!expanded ? true : undefined}
          className="nc-identity-deck__collapse"
        >
          <div className="nc-identity-deck__collapse-inner">
            <div className="nc-identity-deck__divider flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
              {/* Left: Server Identity Block */}
              <div className="min-w-0 space-y-3">
                <div className="flex items-start gap-3.5 sm:gap-4">
                  <div
                    className={`relative grid h-12 w-12 sm:h-13 sm:w-13 shrink-0 place-items-center rounded-xl bg-[#120E1B] ring-1 p-2 transition-colors duration-200 ${
                      sim.serverStatus === 'running'
                        ? 'ring-[#9BE6B0]/20 shadow-[inset_0_1px_0_rgba(243,238,252,0.08)]'
                        : sim.serverStatus === 'failed'
                          ? 'ring-[#FF8F92]/25 shadow-[inset_0_1px_0_rgba(243,238,252,0.08)]'
                          : sim.serverStatus === 'starting' || sim.serverStatus === 'stopping'
                            ? 'ring-[#FFB875]/25 shadow-[inset_0_1px_0_rgba(243,238,252,0.08)]'
                            : 'ring-white/[0.08] shadow-[inset_0_1px_0_rgba(243,238,252,0.06)]'
                    }`}
                  >
                    <img
                      src="/assets/minecraft/grass-block.webp"
                      alt=""
                      className="h-8 w-8 object-contain [image-rendering:pixelated]"
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="nc-page-title truncate">{sim.activeConfig.serverName}</h2>
                        <NebulaStatus
                          label={statusInfo.label}
                          tone={statusInfo.tone}
                          pulse={false}
                          surface="badge"
                          size="sm"
                          beaconVariant="chamfer"
                        />
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#B8AED0]">
                        <span>
                          World{' '}
                          <strong className="font-semibold text-[#F3EEFC]">
                            {sim.activeWorld?.name ?? sim.activeConfig.levelName}
                          </strong>
                        </span>
                        <span aria-hidden="true" className="text-[#8D83A6]">·</span>
                        <span className="font-mono tabular-nums">
                          Uptime{' '}
                          <LiveUptime
                            uptimeSeconds={sim.uptimeSeconds}
                            getUptimeSeconds={sim.getUptimeSeconds}
                            subscribeUptime={sim.subscribeUptime}
                            running={sim.serverStatus === 'running'}
                          />
                        </span>
                        <span aria-hidden="true" className="text-[#8D83A6]">·</span>
                        <span className="font-mono tabular-nums">
                          {sim.serverStatus === 'running' ? onlinePlayers : 0}/{sim.activeConfig.maxPlayers} players
                        </span>
                      </p>
                    </div>

                    {sim.tunnel.address && (
                      <CopyableEndpoint
                        label={`Relay (${sim.tunnel.provider}):`}
                        value={sim.tunnel.address}
                        ariaLabel="Copy server relay address"
                        onCopy={(val) => sim.copyText(val, 'Relay address')}
                        className="rounded-[11px] bg-[#100C18]/90 py-1 pl-2.5 pr-1 ring-1 ring-white/[0.06]"
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Coherent Lifecycle Control Cluster */}
              <div className="nc-identity-deck__actions flex flex-wrap items-center gap-2.5 lg:justify-end shrink-0">
                {sim.serverStatus === 'running' ? (
                  <>
                    <motion.button
                      type="button"
                      disabled={!sim.capabilities.canOperate || isBusyTransition}
                      {...getInteractiveButtonProps(
                        reducedMotion,
                        !sim.capabilities.canOperate || isBusyTransition,
                        isTouch,
                      )}
                      onClick={sim.restartServer}
                      className="nether-btn nether-btn--quiet"
                    >
                      <HugeiconsIcon icon={RefreshIcon} size={15} />
                      Restart
                    </motion.button>
                    <motion.button
                      type="button"
                      disabled={!sim.capabilities.canOperate || isBusyTransition}
                      {...getInteractiveButtonProps(
                        reducedMotion,
                        !sim.capabilities.canOperate || isBusyTransition,
                        isTouch,
                      )}
                      onClick={sim.stopServer}
                      className="nether-btn nether-btn--danger"
                    >
                      <HugeiconsIcon icon={StopIcon} size={15} />
                      Stop Server
                    </motion.button>
                  </>
                ) : (
                  <motion.button
                    type="button"
                    disabled={!sim.capabilities.canOperate || isBusyTransition}
                    {...getInteractiveButtonProps(
                      reducedMotion,
                      !sim.capabilities.canOperate || isBusyTransition,
                      isTouch,
                    )}
                    onClick={() => sim.startServer()}
                    className="nether-btn nether-btn--moss"
                  >
                    <HugeiconsIcon icon={PlayIcon} size={15} />
                    {sim.serverStatus === 'starting' ? 'Starting…' : 'Start Server'}
                  </motion.button>
                )}
                <motion.button
                  type="button"
                  {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
                  onClick={() => sim.setActiveTab('console')}
                  className="nether-btn nether-btn--primary"
                >
                  <HugeiconsIcon icon={CommandLineIcon} size={15} />
                  Open Console
                </motion.button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Div 2: Joined Operational Posture Footer Strip */}
      <div className="nc-identity-deck__footer grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-2">
            <Clock size={13} className="text-[#69E5EA] shrink-0" aria-hidden="true" />
            <span>Scheduled restart:</span>
            <span className="font-mono text-[#F3EEFC]">
              {sim.restartSettings.enabled
                ? `${sim.restartSettings.time} (${sim.restartSettings.timeZone})`
                : 'Disabled'}
            </span>
          </span>
          <span className="hidden md:inline text-[#8D83A6]" aria-hidden="true">·</span>
          <span className="hidden md:inline font-mono text-[11px] text-[#8D83A6]">
            worlds/{sim.activeConfig.levelName}
          </span>
        </div>

        <span className="text-[#8D83A6]">
          {sim.capabilities.canOperate
            ? 'Interactive simulation · changes apply live'
            : 'Viewer mode · read-only exploration'}
        </span>
      </div>
    </section>
  );
}
