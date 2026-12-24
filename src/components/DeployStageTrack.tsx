import { useEffect, useMemo, useState } from 'react';
import {
  Activity01Icon,
  Archive02Icon,
  CheckListIcon,
  Clock01Icon,
  Download04Icon,
  Layers01Icon,
  Rocket01Icon,
  Settings02Icon,
  Shield01Icon,
} from '@hugeicons/core-free-icons';
import { Check } from 'lucide-react';
import { DEPLOY_PIPELINE_STEPS } from '../state/panelSimulationCore.ts';
import type { PipelineStep } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { BranchedMenu, type BranchedMenuIcon, type BranchedMenuItem } from './BranchedMenu.tsx';

interface DeployStageTrackProps {
  pipelineStep: PipelineStep;
  pipelineBusy: boolean;
  variant?: 'vertical' | 'grid';
}

interface PipelinePhaseDef {
  label: string;
  stepIds: string[];
}

const PIPELINE_PHASES: PipelinePhaseDef[] = [
  { label: 'Stage & Verify', stepIds: ['preflight', 'downloading', 'extracting'] },
  { label: 'Swap & Configure', stepIds: ['stopping', 'updating_files', 'writing_config'] },
  { label: 'Boot & Health', stepIds: ['accepting_eula', 'starting', 'running'] },
];

const STEP_ICONS: Record<string, BranchedMenuIcon> = {
  preflight: Shield01Icon,
  downloading: Download04Icon,
  extracting: Archive02Icon,
  stopping: Clock01Icon,
  updating_files: Layers01Icon,
  writing_config: Settings02Icon,
  accepting_eula: CheckListIcon,
  starting: Rocket01Icon,
  running: Activity01Icon,
};

function findPhaseIndex(stepId: string): number {
  return PIPELINE_PHASES.findIndex((phase) => phase.stepIds.includes(stepId));
}

export function DeployStageTrack({
  pipelineStep,
  pipelineBusy,
  variant = 'vertical',
}: DeployStageTrackProps) {
  const { reducedMotion } = useNebulaMotion();
  const activeStepIdx = DEPLOY_PIPELINE_STEPS.findIndex((s) => s.id === pipelineStep);
  const pipelinePct =
    pipelineStep === 'running'
      ? 100
      : activeStepIdx >= 0 && pipelineBusy
        ? Math.round(((activeStepIdx + 1) / DEPLOY_PIPELINE_STEPS.length) * 100)
        : 0;

  const [openPhases, setOpenPhases] = useState<number[]>(() => {
    const idx = findPhaseIndex(pipelineStep);
    return [idx >= 0 ? idx : 0];
  });
  const [selectedStageId, setSelectedStageId] = useState<string>(() =>
    activeStepIdx >= 0 ? pipelineStep : DEPLOY_PIPELINE_STEPS[0].id,
  );

  // Follow the live deploying step automatically and unfold its phase branch.
  useEffect(() => {
    if (variant !== 'vertical') return;
    if (pipelineBusy && activeStepIdx >= 0) {
      setSelectedStageId(pipelineStep);
      const phaseIdx = findPhaseIndex(pipelineStep);
      if (phaseIdx >= 0) {
        setOpenPhases((prev) => (prev.includes(phaseIdx) ? prev : [...prev, phaseIdx]));
      }
    } else if (pipelineStep === 'running') {
      setSelectedStageId('running');
      setOpenPhases((prev) => (prev.includes(2) ? prev : [...prev, 2]));
    }
  }, [activeStepIdx, pipelineBusy, pipelineStep, variant]);

  const branchItems = useMemo<BranchedMenuItem[]>(() => {
    return PIPELINE_PHASES.map((phase) => {
      const steps = phase.stepIds
        .map((id) => {
          const index = DEPLOY_PIPELINE_STEPS.findIndex((s) => s.id === id);
          if (index < 0) return null;
          return { step: DEPLOY_PIPELINE_STEPS[index], index };
        })
        .filter((entry): entry is { step: (typeof DEPLOY_PIPELINE_STEPS)[number]; index: number } => entry !== null);

      const doneCount = steps.filter(
        ({ index }) => activeStepIdx > index || pipelineStep === 'running',
      ).length;

      return {
        label: phase.label,
        meta: `${doneCount}/${steps.length}`,
        children: steps.map(({ step, index }) => {
          const isDone = activeStepIdx > index || pipelineStep === 'running';
          const isCurrent = pipelineBusy && activeStepIdx === index;
          return {
            value: step.id,
            label: step.label,
            icon: STEP_ICONS[step.id],
            done: isDone,
            detail: step.detail,
            meta: isCurrent ? 'Run' : isDone ? 'OK' : undefined,
          };
        }),
      };
    });
  }, [activeStepIdx, pipelineBusy, pipelineStep]);

  const inspectedStep =
    DEPLOY_PIPELINE_STEPS.find((step) => step.id === selectedStageId) ?? DEPLOY_PIPELINE_STEPS[0];

  const accentColor = pipelineBusy
    ? '#FFB875'
    : pipelineStep === 'running'
      ? '#9BE6B0'
      : '#A78BFA';

  const handleTogglePhase = (index: number, isOpen: boolean) => {
    setOpenPhases((prev) => {
      if (isOpen) return prev.includes(index) ? prev : [...prev, index];
      return prev.filter((item) => item !== index);
    });
  };

  return (
    <div className="space-y-3">
      <div className="h-1.5 w-full overflow-hidden rounded-[3px] bg-[#0B0912] ring-1 ring-white/[0.04]">
        <div
          className={`h-full w-full origin-left rounded-[2px] transition-transform duration-200 ease-out ${
            pipelineBusy ? 'bg-[#FFB875]' : pipelineStep === 'running' ? 'bg-[#9BE6B0]' : 'bg-[#7C3AED]'
          }`}
          style={{ transform: `scaleX(${(pipelinePct / 100).toFixed(4)})` }}
        />
      </div>

      {variant === 'grid' ? (
        <ol className="grid grid-cols-1 gap-y-2.5 gap-x-4 sm:grid-cols-3 text-xs">
          {DEPLOY_PIPELINE_STEPS.map((step, index) => {
            const isDone = activeStepIdx > index || pipelineStep === 'running';
            const isCurrent = pipelineBusy && activeStepIdx === index;

            return (
              <li key={step.id} className="flex items-start gap-2.5 py-0.5">
                <span
                  className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-[5px] font-mono text-[10px] font-bold tabular-nums transition-colors duration-200 ${
                    isCurrent
                      ? 'bg-[#FFB875]/18 text-[#FFB875] ring-1 ring-[#FFB875]/40'
                      : isDone
                        ? 'bg-[#9BE6B0]/14 text-[#9BE6B0]'
                        : 'bg-[#1C1728] text-[#A297BC]'
                  }`}
                >
                  {isDone ? <Check size={11} aria-hidden="true" /> : String(index + 1).padStart(2, '0')}
                </span>
                <div className="min-w-0">
                  <div
                    className={`font-medium truncate transition-colors duration-200 ${
                      isCurrent ? 'text-[#FFB875]' : isDone ? 'text-[#F3EEFC]' : 'text-[#A297BC]'
                    }`}
                  >
                    {step.label}
                  </div>
                  <div className="font-mono text-[10px] text-[#A297BC]">
                    {isCurrent ? 'Active' : isDone ? 'Done' : 'Idle'}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="space-y-2.5">
          <BranchedMenu
            ariaLabel="Deployment pipeline stages"
            items={branchItems}
            openIndices={openPhases}
            activeValue={selectedStageId}
            onToggle={handleTogglePhase}
            onSelect={(value) => setSelectedStageId(value)}
            color="#F3EEFC"
            accentColor={accentColor}
            lineColor="#362E4A"
            width="100%"
            rowHeight={34}
            indent={34}
            trunk={11}
            radius={9}
            lineWidth={1.5}
            fontSize={12.5}
            drawDuration={reducedMotion ? 0 : 400}
            foldDuration={reducedMotion ? 0 : 300}
          />

          <p className="border-t border-white/[0.045] pt-2.5 text-[11px] leading-relaxed text-[#A297BC]">
            <span className="font-medium text-[#D6CBEB]">{inspectedStep.label}:</span>{' '}
            {inspectedStep.detail}
          </p>
        </div>
      )}
    </div>
  );
}
